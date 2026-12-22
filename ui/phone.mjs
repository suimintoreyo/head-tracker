// スマホ用のページ。前カメラで顔を追い、頭の向きと位置の数値だけを PC のヘッドトラッカーへ送る。
import { createCameraTracking } from "./camera.mjs";

const $ = (id) => document.getElementById(id);
const key = new URLSearchParams(location.search).get("key") || "";
const linkStatus = $("link-status"), linkLabel = $("link-label");
const toggle = $("toggle"), fpsSelect = $("camera-fps"), message = $("message");
const face = $("face"), stats = $("stats"), statFace = $("stat-face"), statRate = $("stat-rate");

let ws, pcName = "", connected = false, busy = false, retry;
let running = false, starting = false, sentTimes = [], wakeLock;

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function render() {
  let level = "warn", text = "PC につないでいます…";
  if (!key) { level = "err"; text = "PC の画面の QR から開き直してください"; }
  else if (busy) { level = "err"; text = "ほかのスマホが PC につながっています"; }
  else if (connected && running) { level = "ok"; text = "PC に送っています"; }
  else if (connected) { level = ""; text = pcName ? `PC「${pcName}」につながっています` : "PC につながっています"; }
  linkStatus.dataset.level = level;
  setText(linkLabel, text);
  toggle.disabled = !key || starting;
  toggle.classList.toggle("primary", !running);
  toggle.classList.toggle("stop", running);
  setText(toggle, starting ? "準備中…" : running ? "停止" : "開始");
  fpsSelect.disabled = running || starting;
  $("fps-field").hidden = running;
  stats.hidden = !running;
  $("hint").hidden = running;
  $("privacy").hidden = !running;
}

function showMessage(text) {
  setText(message, text);
  message.hidden = !text;
}

function connect() {
  clearTimeout(retry);
  if (!key) return;
  const socket = new WebSocket(`wss://${location.host}/ws?key=${encodeURIComponent(key)}`);
  ws = socket;
  socket.addEventListener("message", async (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data.type === "busy") { busy = true; render(); return; }
    if (data.type !== "welcome") return;
    busy = false;
    connected = true;
    pcName = typeof data.pc === "string" ? data.pc : "";
    socket.send(JSON.stringify({ type: "hello", name: await deviceName() }));
    render();
  });
  socket.addEventListener("close", () => {
    if (ws !== socket) return;
    connected = false;
    render();
    // PC が止まっていても、動き出したら自動でつながるように試し続ける。
    retry = setTimeout(connect, busy ? 5000 : 2000);
  });
}

async function deviceName() {
  try {
    const { model } = await navigator.userAgentData.getHighEntropyValues(["model"]);
    if (model) return model;
  } catch {}
  return /Android/.test(navigator.userAgent) ? "Android" : "スマホ";
}

function sendPose(pose) {
  if (!running || ws?.readyState !== WebSocket.OPEN || !connected) return;
  ws.send(JSON.stringify({ type: "pose", pose }));
  const now = performance.now();
  sentTimes.push(now);
  while (sentTimes[0] <= now - 1000) sentTimes.shift();
}

const camera = createCameraTracking({
  video: $("camera-video"),
  onPose(pose) {
    face.classList.toggle("none", !pose.face);
    setText(statFace, pose.face ? "見えています" : "探しています");
    sendPose(pose);
  },
  onState(state) {
    if (state.level === "error") {
      stop();
      showMessage(state.text);
    }
  },
});

async function keepScreenOn() {
  if (!running || document.visibilityState !== "visible" || wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = undefined; });
  } catch {}
}

async function start() {
  if (running || starting) return;
  starting = true;
  showMessage("");
  render();
  let started = false;
  try { started = await camera.start("", Number(fpsSelect.value), { facingMode: "user" }); } catch {}
  starting = false;
  running = started;
  sentTimes = [];
  render();
  if (running) void keepScreenOn();
}

function stop() {
  running = false;
  camera.stop();
  face.classList.add("none");
  // PC 側で顔が見えないときと同じ扱いにする（視点をその場で止める）。
  if (ws?.readyState === WebSocket.OPEN && connected) ws.send(JSON.stringify({ type: "pose", pose: { face: false } }));
  void wakeLock?.release().catch(() => {});
  render();
}

toggle.addEventListener("click", () => (running ? stop() : start()));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void keepScreenOn();
});
setInterval(() => {
  const now = performance.now();
  while (sentTimes.length && sentTimes[0] <= now - 1000) sentTimes.shift();
  if (running) setText(statRate, `${sentTimes.length} Hz`);
}, 500);

render();
connect();
