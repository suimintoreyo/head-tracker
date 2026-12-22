import { app, BrowserWindow, Menu, protocol, session } from "electron";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTrackIR } from "../core/trackir.mjs";
import { axes, fail, ok, runHeadtrack } from "./headtrack-runtime.mjs";
import { entry, origin, scheme, serveApp } from "./protocol.mjs";
import { startPhoneServer } from "./phone-server.mjs";
import { cameraOptions, manifest, openSettings, settingsPatch, sourceOption } from "./settings.mjs";

const win32 = process.platform === "win32";
const idle = { level: "", text: "停止中", values: {} };
const preload = fileURLToPath(new URL("./preload.cjs", import.meta.url));
const channel = "head-tracker:";
const blocked = () => fail("この画面では使えません");
let window, store, trackIR, runtime, phone, phoneRun = 0;
let phoneState = null;
let status = idle, statusSignature = JSON.stringify(idle);

app.setName("Head Tracker");
protocol.registerSchemesAsPrivileged([{ scheme, privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }]);

function state() {
  return { on: Boolean(runtime), ...store.get(), status, platform: process.platform, manifest, phone: phoneState };
}

function announce() {
  if (window && !window.isDestroyed() && window.webContents.getURL() === entry) {
    window.webContents.send(channel + "state-changed", state());
  }
}

function setStatus(next) {
  const signature = JSON.stringify(next);
  if (signature === statusSignature) return;
  status = next;
  statusSignature = signature;
  if (runtime) announce();
}

function stopPhone() {
  phoneRun++;
  const server = phone;
  phone = undefined;
  phoneState = null;
  void server?.close().catch((error) => console.error("スマホとつなぐサーバーを止められません", error));
}

function phoneSnapshot(server) {
  return { urls: server.urls, qr: server.qr, port: server.port, client: server.client() };
}

// 「スマホ」で開始したとき：スマホとつなぐサーバーを動かし、届いた姿勢を追跡処理へ渡す。
async function startPhone() {
  const run = ++phoneRun;
  phoneState = { starting: true };
  announce();
  try {
    const server = await startPhoneServer({
      directory: app.getPath("userData"),
      onPose: (pose) => { if (phone === server) runtime?.pose(pose); },
      onChange: () => {
        if (phone !== server) return;
        phoneState = phoneSnapshot(server);
        announce();
      },
    });
    if (run !== phoneRun) { await server.close(); return; }
    phone = server;
    phoneState = phoneSnapshot(server);
  } catch (error) {
    if (run !== phoneRun) return;
    console.error("スマホとつなぐサーバーを開始できません", error);
    phoneState = { error: error.code === "EADDRINUSE" ? "スマホ用の通信ポートがほかのアプリで使われています" :
      "スマホとつなぐ準備ができませんでした" };
  }
  announce();
}

function stopTracking() {
  const active = runtime;
  runtime = undefined;
  active?.close();
  stopPhone();
  setStatus(idle);
}

function runtimeError(error) {
  console.error("追跡処理が停止しました", error);
  stopTracking();
  setStatus({ level: "err", text: "追跡処理が停止しました", values: {} });
  announce();
}

const handlers = {
  state,
  setEnabled(on) {
    if (typeof on !== "boolean") return fail("追跡の設定を確認してください");
    if (on === Boolean(runtime)) return ok();
    if (on) {
      try { runtime = runHeadtrack({ settings: store.get().settings, trackIR, onStatus: setStatus, onError: runtimeError }); }
      catch (error) { runtimeError(error); return fail("追跡の準備ができませんでした"); }
      if (store.get().source === "phone") void startPhone();
    } else stopTracking();
    announce();
    return ok();
  },
  setSettings(patch) {
    const checked = settingsPatch(patch);
    if (!checked) return fail("設定の値を確認してください");
    const settings = { ...store.get().settings, ...checked };
    if (!store.save({ settings })) return fail("設定を保存できません");
    runtime?.update(settings);
    announce();
    return ok();
  },
  setCamera(options) {
    const checked = cameraOptions(options);
    if (!checked) return fail("カメラの設定を確認してください");
    if (runtime) return fail("カメラを変更する前に追跡を停止してください");
    if (!store.save(checked)) return fail("カメラの設定を保存できません");
    announce();
    return ok();
  },
  setSource(source) {
    const checked = sourceOption(source);
    if (!checked) return fail("顔を読むカメラを確認してください");
    if (runtime) return fail("切り替える前に追跡を停止してください");
    if (!store.save({ source: checked })) return fail("設定を保存できません");
    announce();
    return ok();
  },
  center() { return runtime?.center() ?? fail("追跡を開始してください"); },
};

function openWindow() {
  const ses = session.fromPartition("persist:head-tracker", { cache: false });
  const w = new BrowserWindow({ width: 840, height: 780, minWidth: 390, minHeight: 450, show: false,
    autoHideMenuBar: true, backgroundColor: "#1c1c1e", webPreferences: {
      session: ses, preload, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webviewTag: false, backgroundThrottling: false, devTools: false,
    } });
  window = w;
  const wc = w.webContents;
  let cameraListEnabled = false;
  const fromUi = (event) => event.sender === wc && event.senderFrame?.parent === null && event.senderFrame.url === entry;
  const fromCameraUi = (contents, details) => contents === wc && details.isMainFrame &&
    details.requestingUrl === entry && wc.getURL() === entry;
  // デバイス名の取得とカメラ映像の取得は別々に許可する。
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => permission === "media" &&
    (runtime || cameraListEnabled) &&
    (requestingOrigin === origin || requestingOrigin === origin + "/") && details.mediaType === "video" &&
    fromCameraUi(contents, details));
  ses.setPermissionRequestHandler((contents, permission, reply, details) => reply(Boolean(runtime) && permission === "media" &&
    details.mediaTypes?.length === 1 && details.mediaTypes[0] === "video" && fromCameraUi(contents, details)));
  ses.setDevicePermissionHandler(() => false);
  ses.on("will-download", (event) => event.preventDefault());
  serveApp(ses);
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  for (const event of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) {
    wc.on(event, (request) => request.preventDefault());
  }
  const actions = {
    ...handlers,
    enableCameraList() {
      cameraListEnabled = true;
      return ok();
    },
  };
  for (const [name, method] of Object.entries(actions)) {
    wc.ipc.handle(channel + name, (event, ...args) => {
      if (!fromUi(event)) return blocked();
      try { return method(...args); }
      catch (error) { console.error(error); return fail("操作を完了できませんでした"); }
    });
  }
  wc.ipc.on(channel + "pose", (event, pose) => {
    if (!runtime || !fromUi(event)) return;
    if (pose?.face === false || (pose?.face === true && axes.every((axis) => Number.isFinite(pose[axis]) &&
        Math.abs(pose[axis]) <= 1e5))) runtime.pose(pose);
  });
  function resetCamera() {
    cameraListEnabled = false;
    stopTracking();
  }
  wc.on("did-start-navigation", (navigation) => {
    if (navigation.isMainFrame && !navigation.isSameDocument) resetCamera();
  });
  wc.on("render-process-gone", resetCamera);
  w.on("unresponsive", () => { if (runtime) runtimeError(new Error("画面から応答がありません")); });
  w.on("close", stopTracking);
  if (win32) w.on("session-end", stopTracking);
  w.on("closed", () => { window = undefined; });
  w.once("ready-to-show", () => w.show());
  w.loadURL(entry).catch((error) => { console.error("画面を読み込めません", error); app.quit(); });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  app.once("before-quit", stopTracking);
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(() => {
    const userData = app.getPath("userData");
    store = openSettings(userData);
    if (win32) {
      app.setAppUserModelId("io.github.suimintoreyo.headtracker");
      trackIR = createTrackIR({ directory: app.isPackaged ? join(process.resourcesPath, "trackir") :
        fileURLToPath(new URL("../vendor/trackir/", import.meta.url)), recoveryFile: join(userData, "trackir-restore.json") });
      trackIR.recover();
    }
    Menu.setApplicationMenu(null);
    openWindow();
  }).catch((error) => { console.error(error); app.quit(); });
}
