import { createHeadPoseEstimator } from './pose.mjs';

const WASM_PATH = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_PATH = new URL('../vendor/face_landmarker.task', import.meta.url).href;
const FRAME_TIMEOUT = 5000;

function waitFor(promise, signal, ms, message, dispose) {
  return new Promise((resolve, reject) => {
    let pending = true;

    function finish(callback, value) {
      if (!pending) return false;
      pending = false;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      callback(value);
      return true;
    }

    const abort = () => finish(reject, signal.reason);
    const timer = setTimeout(() => finish(reject, new DOMException(message, 'TimeoutError')), ms);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    promise.then((value) => {
      if (!finish(resolve, value)) dispose?.(value);
    }, (error) => finish(reject, error));
  });
}

function stopStream(stream) {
  for (const track of stream.getTracks()) track.stop();
}

function closeModel(model) {
  try {
    model?.close();
  } catch (error) {
    console.warn('顔認識の終了時にエラーが発生しました', error);
  }
}

function cameraError(error) {
  switch (error.name) {
    case 'NotAllowedError': return 'カメラへのアクセスが許可されていません';
    case 'NotFoundError':
    case 'OverconstrainedError': return '選択したカメラが見つかりません';
    case 'NotReadableError': return 'カメラを開けません。ほかのアプリで使用中か確認してください';
    case 'TimeoutError': return error.message;
    default: return 'カメラを開始できませんでした';
  }
}

export function createCameraTracking({ video, onPose, onState }) {
  let active;

  function release(session) {
    active = undefined;
    session.controller.abort();
    if (session.reader) void session.reader.cancel().catch(() => {});
    if (session.frameRequest !== undefined) video.cancelVideoFrameCallback(session.frameRequest);
    clearInterval(session.framePoll);
    clearInterval(session.watchdog);
    if (session.stream) {
      stopStream(session.stream);
      video.srcObject = null;
    }
    closeModel(session.model);
    if (session.face) onPose({ face: false });
  }

  function stop() {
    if (!active) return;
    release(active);
    onState({ text: '停止中', level: '' });
  }

  function fail(session, message, error) {
    if (session !== active) return;
    if (error) console.error(message, error);
    release(session);
    onState({ text: message, level: 'error' });
  }

  function reportTracking(session) {
    const face = session.face;
    onState({
      text: face ? '顔を読み取っています' : '顔を探しています',
      level: face ? 'ok' : 'warn',
      ...(session.measuredFps === undefined ? {} : { fps: session.measuredFps }),
    });
  }

  async function setModel(session, delegate) {
    const model = await waitFor(session.makeModel(delegate), session.controller.signal, 20000,
      '顔認識の準備がタイムアウトしました', closeModel);
    if (session !== active) {
      closeModel(model);
      return;
    }
    session.model = model;
    session.delegate = delegate;
  }

  async function recoverWithCpu(session, error) {
    if (session.delegate !== 'GPU') {
      fail(session, '顔認識が停止しました', error);
      return;
    }
    console.warn('顔認識を GPU から CPU に切り替えます', error);
    closeModel(session.model);
    session.model = undefined;
    if (session.face) onPose({ face: false });
    session.face = false;
    session.measuredFps = undefined;
    session.rateFrames = 0;
    onState({ text: '顔認識を CPU に切り替えています…', level: 'warn' });
    try {
      await setModel(session, 'CPU');
      if (session === active) session.rateStart = performance.now();
    } catch (cpuError) {
      fail(session, '顔認識が停止しました', cpuError);
    }
  }

  function processFrame(session, image, width, height) {
    const now = performance.now();
    session.lastFrame = now;
    if (!session.model) return;

    let pose;
    try {
      const timestamp = Math.max(now, session.timestamp + 1);
      session.timestamp = timestamp;
      const result = session.model.detectForVideo(image, timestamp);
      pose = session.estimatePose(result.faceLandmarks[0], width, height);
    } catch (error) {
      void recoverWithCpu(session, error);
      return;
    }

    const face = Boolean(pose);
    const changed = face !== session.face;
    session.face = face;
    if (pose || changed) onPose(pose ?? { face: false });
    if (session !== active) return;
    session.rateFrames++;
    if (now - session.rateStart >= 1000) {
      session.measuredFps = Math.round(session.rateFrames * 1000 / (now - session.rateStart));
      session.rateStart = now;
      session.rateFrames = 0;
      reportTracking(session);
    } else if (changed) {
      reportTracking(session);
    }
  }

  function startPlaybackFrames(session) {
    let videoTime = -1;
    let lastCallbackAt = -Infinity;
    function readVideoFrame() {
      if (session !== active || video.readyState < 2 || video.currentTime === videoTime) return;
      videoTime = video.currentTime;
      processFrame(session, video, video.videoWidth, video.videoHeight);
    }
    if (typeof video.requestVideoFrameCallback === 'function') {
      function frameCallback(now) {
        session.frameRequest = undefined;
        lastCallbackAt = now;
        readVideoFrame();
        if (session === active) session.frameRequest = video.requestVideoFrameCallback(frameCallback);
      }
      session.frameRequest = video.requestVideoFrameCallback(frameCallback);
    }
    // 描画コールバックが休止しても、映像時刻が進んだコマは読み取る。
    const interval = 1000 / session.fps;
    session.framePoll = setInterval(() => {
      if (performance.now() - lastCallbackAt > 3 * interval) readVideoFrame();
    }, interval);
  }

  async function readCameraFrames(session, reader) {
    try {
      // バッファは最新の 1 コマ。推論が終わるたびに次を取り、古いコマをためない。
      while (session === active) {
        const { value: frame, done } = await reader.read();
        if (done) break;
        try {
          if (session === active) processFrame(session, frame, frame.displayWidth, frame.displayHeight);
        } finally {
          frame.close();
        }
      }
    } catch (error) {
      if (session === active) console.warn('カメラ映像をプレビューから読み取ります', error);
    } finally {
      reader.releaseLock();
      session.reader = undefined;
    }
    if (session === active) startPlaybackFrames(session);
  }

  function startFrames(session, track) {
    // Chromium のトラックから直接読むと、プレビューやウィンドウの可視状態に依存しない。
    if (typeof MediaStreamTrackProcessor === 'function') {
      try {
        const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
        session.reader = reader;
        void readCameraFrames(session, reader);
        return;
      } catch (error) {
        console.warn('カメラ映像をプレビューから読み取ります', error);
      }
    }
    startPlaybackFrames(session);
  }

  // facingMode：スマホでは 'user'（前カメラ）。deviceId を選んだときは使わない。
  async function start(deviceId = '', fps = 60, { facingMode } = {}) {
    if (active) release(active);
    const session = {
      controller: new AbortController(),
      fps: fps === 30 ? 30 : 60,
      estimatePose: createHeadPoseEstimator(),
      face: null,
      timestamp: -Infinity,
      rateFrames: 0,
    };
    active = session;
    const signal = session.controller.signal;
    onState({ text: 'カメラを開いています…', level: '' });

    let track;
    try {
      const stream = await waitFor(navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: 640 }, height: { ideal: 480 },
          frameRate: { ideal: session.fps, max: session.fps },
          ...(deviceId ? { deviceId: { exact: deviceId } } : facingMode ? { facingMode } : {}),
        },
      }), signal, 15000, 'カメラの起動がタイムアウトしました', stopStream);
      if (session !== active) {
        stopStream(stream);
        return false;
      }
      session.stream = stream;
      track = stream.getVideoTracks()[0];
      if (track?.readyState !== 'live') throw new Error('有効なカメラ映像がありません');
      track.addEventListener('ended', () => fail(session, 'カメラとの接続が切れました'), { once: true, signal });
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await waitFor(video.play(), signal, 10000, 'カメラ映像の再生がタイムアウトしました');
    } catch (error) {
      fail(session, cameraError(error), error);
      return false;
    }
    if (session !== active) return false;

    onState({ text: '顔認識を準備しています…', level: '' });
    try {
      const { FaceLandmarker, FilesetResolver } = await waitFor(import('../vendor/mediapipe/vision_bundle.mjs'),
        signal, 10000, '顔認識ライブラリの読み込みがタイムアウトしました');
      const fileset = await waitFor(FilesetResolver.forVisionTasks(WASM_PATH),
        signal, 10000, '顔認識の読み込みがタイムアウトしました');
      if (session !== active) return false;
      session.makeModel = (delegate) => FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate },
        runningMode: 'VIDEO', numFaces: 1,
      });
      try {
        await setModel(session, 'GPU');
      } catch (error) {
        if (session !== active) return false;
        console.warn('顔認識を CPU で準備します', error);
        await setModel(session, 'CPU');
      }
    } catch (error) {
      fail(session, '顔認識を準備できませんでした', error);
      return false;
    }
    if (session !== active) return false;

    session.rateStart = session.lastFrame = performance.now();
    session.watchdog = setInterval(() => {
      if (performance.now() - session.lastFrame > FRAME_TIMEOUT) {
        fail(session, 'カメラ映像が止まりました。再開してください');
      }
    }, 1000);
    startFrames(session, track);
    reportTracking(session);
    return true;
  }

  return { start, stop };
}
