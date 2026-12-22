import { createCameraTracking } from "./camera.mjs";

const host = window.headTracker;
const deviceSelect = document.querySelector("#camera-device");
const fpsSelect = document.querySelector("#camera-fps");
const findCamerasButton = document.querySelector("#find-cameras");
const cameraMessageBox = document.querySelector("#camera-message");
const toggleButton = document.querySelector("#toggle-tracking");
const centerButton = document.querySelector("#center-tracking");
const statusBox = document.querySelector("#tracking-status");
const statusLabel = document.querySelector("#tracking-label");
const statusRates = document.querySelector("#tracking-rates");
const controlErrorBox = document.querySelector("#control-error");
const anglePanel = document.querySelector("[data-head-angle-panel]");
const motionPanel = document.querySelector("#motion-settings");
const sourceButtons = [...document.querySelectorAll("[data-source]")];
const pcPanel = document.querySelector("#pc-camera");
const phonePanel = document.querySelector("#phone-panel");
const phoneIdle = document.querySelector("#phone-idle");
const phonePair = document.querySelector("#phone-pair");
const phoneQr = document.querySelector("#phone-qr");
const phoneAddress = document.querySelector("#phone-address");
const phoneMore = document.querySelector("#phone-more");
const phoneLinked = document.querySelector("#phone-linked");
const phoneName = document.querySelector("#phone-name");
const phoneShowQr = document.querySelector("#phone-show-qr");
const settingsControls = [];
const numberFormat = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 2 });

let snapshot;
let activity = "idle";
let cameraStatus;
let trackingError = "";
let controlError = "";
let cameraPatch;
let centering = false;
let devices = [];
let deviceLookup = 0;
let findingCameras = false;
let cameraMessage = "";
let updateAngles;
let settingsSaved = Promise.resolve();
let sourcePatch;
let showQr = false;

const camera = createCameraTracking({
  video: document.querySelector("#camera-video"),
  onPose: (pose) => {
    if (activity === "running" && snapshot?.on) host.pushPose(pose);
  },
  onState: (status) => {
    cameraStatus = status;
    if (activity === "running" && status.level === "error") {
      void stopTracking(status.text || "カメラが停止しました。");
      return;
    }
    if (activity === "starting" || activity === "running") render();
  },
});

async function callHost(action, fallback) {
  try {
    const result = await action();
    return result?.ok ? result : { ok: false, error: result?.error || fallback };
  } catch {
    return { ok: false, error: fallback };
  }
}

function updateText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function setStatus(level, text) {
  statusBox.dataset.level = level;
  const rates = text.match(/（入力 .+）$/)?.[0] || "";
  updateText(statusLabel, rates ? text.slice(0, -rates.length) : text);
  updateText(statusRates, rates);
  statusRates.hidden = !rates;
}

function source() {
  return sourcePatch ?? snapshot?.source ?? "pc";
}

function phoneStatus() {
  const phone = snapshot?.phone;
  if (phone?.error) return { level: "err", text: phone.error };
  if (!phone || phone.starting) return { level: "warn", text: "スマホとつなぐ準備をしています…" };
  if (!phone.client) return { level: "warn", text: "スマホを待っています" };
}

function trackingStatus() {
  if (activity === "starting") return { level: "warn", text: source() === "phone" ? "準備中…" : cameraStatus?.text || "カメラの準備中…" };
  if (activity === "stopping") return { level: "warn", text: "停止中…" };
  if (trackingError) return { level: "err", text: trackingError };
  if (snapshot?.status?.level === "err") return snapshot.status;
  if (activity === "running" && source() === "phone" && phoneStatus()) return phoneStatus();
  if (activity === "running") return snapshot?.status?.text ? snapshot.status : { level: "warn", text: "顔を待っています" };
  return { level: "", text: snapshot ? "停止中" : "読み込み中…" };
}

function angleSnapshot() {
  return { ...snapshot, on: activity === "running" && snapshot.on };
}

function render() {
  const busy = activity === "starting" || activity === "stopping";
  const canStop = activity === "running" || snapshot?.on;
  const locked = !snapshot || busy || Boolean(cameraPatch) || Boolean(sourcePatch) || findingCameras;
  toggleButton.disabled = locked;
  toggleButton.classList.toggle("primary", !canStop);
  toggleButton.classList.toggle("stop", Boolean(canStop));
  updateText(toggleButton, canStop ? "停止" : "開始");
  deviceSelect.disabled = fpsSelect.disabled = locked || Boolean(canStop);
  findCamerasButton.disabled = deviceSelect.disabled;
  renderSource(locked || Boolean(canStop), Boolean(canStop));
  updateText(findCamerasButton, findingCameras ? "検索中…" : "カメラを探す");
  updateText(cameraMessageBox, cameraMessage);
  cameraMessageBox.hidden = !cameraMessage;
  if (snapshot) {
    deviceSelect.value = cameraPatch?.deviceId ?? snapshot.deviceId ?? "";
    fpsSelect.value = String(cameraPatch?.fps ?? snapshot.fps ?? 60);
  }
  centerButton.disabled = activity !== "running" || centering || !Number.isFinite(snapshot?.status?.values?.headYaw);
  updateText(controlErrorBox, controlError);
  controlErrorBox.hidden = !controlError;
  const status = trackingStatus();
  setStatus(status.level || "", status.text);
  if (snapshot) {
    updateAngles?.(angleSnapshot());
    for (const control of settingsControls) syncSetting(control);
  }
}

function renderSource(disabled, on) {
  const current = source();
  for (const button of sourceButtons) {
    button.disabled = disabled;
    button.setAttribute("aria-pressed", String(button.dataset.source === current));
  }
  pcPanel.hidden = current !== "pc";
  phonePanel.hidden = current !== "phone";
  const phone = on && current === "phone" ? snapshot?.phone : null;
  const client = phone?.client;
  phoneIdle.hidden = on;
  phonePair.hidden = !(phone?.qr && (!client || showQr));
  phoneLinked.hidden = !client;
  if (phone?.qr && phoneQr.getAttribute("src") !== phone.qr) phoneQr.src = phone.qr;
  updateText(phoneAddress, phone?.urls?.[0] || "");
  const more = phone?.urls?.slice(1) || [];
  updateText(phoneMore, more.length ? `つながらないときは、こちらも試してください：${more.join("　")}` : "");
  phoneMore.hidden = !more.length;
  if (client) updateText(phoneName, `${client.name} とつながっています`);
  updateText(phoneShowQr, showQr ? "QR をしまう" : "QR をもう一度出す");
}

async function saveSource(next) {
  if (!snapshot || activity !== "idle" || snapshot.on || sourcePatch || next === source()) return;
  sourcePatch = next;
  controlError = trackingError = "";
  render();
  const result = await callHost(() => host.setSource(next), "設定を保存できませんでした。");
  sourcePatch = undefined;
  if (!result.ok) controlError = result.error;
  render();
}

function renderDevices() {
  const selected = cameraPatch?.deviceId ?? snapshot?.deviceId ?? "";
  const options = [new Option("システムの既定のカメラ", "")];
  devices.forEach((device, index) => options.push(new Option(device.label || `カメラ ${index + 1}`, device.deviceId)));
  if (selected && !devices.some((device) => device.deviceId === selected)) {
    options.push(new Option("保存済みのカメラ", selected));
  }
  deviceSelect.replaceChildren(...options);
  deviceSelect.value = selected;
}

async function refreshDevices() {
  const lookup = ++deviceLookup;
  try {
    const list = await navigator.mediaDevices?.enumerateDevices();
    if (lookup !== deviceLookup || !list) return;
    devices = list.filter((device) => device.kind === "videoinput" && device.deviceId);
    renderDevices();
    return devices;
  } catch {
    // Windows の許可が出るまでは、既定のカメラと保存済みのカメラを選べる。
  }
}

async function findCameras() {
  if (findCamerasButton.disabled) return;
  findingCameras = true;
  cameraMessage = "";
  render();

  const failure = "カメラの一覧を読み込めませんでした。";
  const enabled = await callHost(() => host.enableCameraList(), failure);
  const found = enabled.ok ? await refreshDevices() : undefined;
  if (!found) cameraMessage = enabled.error || failure;
  else if (!found.length) cameraMessage = "カメラが見つかりません。USB 接続や PC のカメラ設定を確認してください。";
  else cameraMessage = `${found.length} 台のカメラが見つかりました。`;
  findingCameras = false;
  render();
}

function onCameraDevicesChanged() {
  if (!findingCameras) void refreshDevices();
}

function saveSettings(patch) {
  settingsSaved = settingsSaved.then(() => callHost(() => host.setSettings(patch), "設定を保存できませんでした。"));
  return settingsSaved;
}

function syncSetting(control) {
  if (control.editing || control.pending) return;
  const value = snapshot.settings[control.key];
  if (control.input.type === "checkbox") {
    control.input.checked = value === true;
  } else {
    control.input.value = value;
    updateText(control.output, numberFormat.format(control.input.valueAsNumber));
  }
}

function makeSetting(field, errorBox) {
  const row = document.createElement("label");
  const input = document.createElement("input");
  const label = document.createElement("span");
  label.textContent = field.label;
  input.type = field.type;
  const control = { key: field.key, input, editing: false };
  if (field.type === "checkbox") {
    row.className = "swrow";
    row.append(input, label);
  } else {
    row.className = "setting-row";
    input.min = field.min;
    input.max = field.max;
    input.step = field.step;
    control.output = document.createElement("output");
    control.output.setAttribute("aria-hidden", "true");
    row.append(label, input, control.output);
    input.addEventListener("input", () => {
      control.editing = true;
      updateText(control.output, numberFormat.format(input.valueAsNumber));
    });
    input.addEventListener("blur", () => {
      control.editing = false;
      syncSetting(control);
    });
  }
  input.addEventListener("change", async () => {
    const value = input.type === "checkbox" ? input.checked : input.valueAsNumber;
    control.editing = false;
    if (value === (control.pending?.value ?? snapshot.settings[field.key])) return;
    const pending = { value };
    control.pending = pending;
    errorBox.hidden = true;
    const result = await saveSettings({ [field.key]: value });
    if (control.pending !== pending) return;
    control.pending = null;
    if (!result.ok) {
      updateText(errorBox, result.error);
      errorBox.hidden = false;
    }
    syncSetting(control);
  });
  settingsControls.push(control);
  return row;
}

function mountSettings(manifest) {
  for (const block of manifest.ui.blocks) {
    if (block.type !== "fields") continue;
    if (block.headtrackAngles) {
      updateAngles = window.mountHeadtrackAngles(anglePanel, block.items, angleSnapshot(), saveSettings);
      continue;
    }
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const content = document.createElement("div");
    const error = document.createElement("p");
    details.className = "card";
    details.open = !block.collapsed;
    summary.textContent = block.title;
    content.className = "settings-fields";
    error.className = "help warn";
    error.setAttribute("role", "status");
    error.hidden = true;
    for (const field of block.items) content.append(makeSetting(field, error));
    content.append(error);
    details.append(summary, content);
    motionPanel.append(details);
  }
}

function acceptState(next) {
  const first = !snapshot;
  const deviceChanged = snapshot?.deviceId !== next.deviceId;
  snapshot = next;
  if (first) mountSettings(snapshot.manifest);
  if (deviceChanged) renderDevices();
  if (activity === "running" && !snapshot.on) {
    activity = "idle";
    camera.stop();
  }
  render();
}

async function startTracking() {
  if (!snapshot || activity !== "idle" || snapshot.on || cameraPatch || findingCameras) return;
  activity = "starting";
  trackingError = controlError = "";
  cameraMessage = "";
  cameraStatus = null;
  const { deviceId, fps } = snapshot;
  const usePhone = source() === "phone";
  showQr = false;
  render();

  const enabled = await callHost(() => host.setEnabled(true), "ヘッドトラッキングを開始できませんでした。");
  if (!enabled.ok) {
    await stopTracking(enabled.error);
    return;
  }
  if (usePhone) {
    // スマホのときは PC のカメラを開かない。姿勢はスマホから PC 本体へ直接届く。
    activity = "running";
    render();
    return;
  }

  let started;
  try {
    started = await camera.start(deviceId, fps);
  } catch {
    started = false;
  }
  if (!started || !snapshot.on || cameraStatus?.level === "error") {
    const error = cameraStatus?.level === "error" ? cameraStatus.text :
      snapshot.on ? "カメラを開始できませんでした。" : snapshot.status?.text;
    await stopTracking(error);
    return;
  }

  activity = "running";
  render();
  void refreshDevices();
}

async function stopTracking(cameraError = "") {
  activity = "stopping";
  controlError = "";
  camera.stop();
  render();
  const stopped = await callHost(() => host.setEnabled(false), "ヘッドトラッキングを停止できませんでした。");
  trackingError = [cameraError, stopped.ok ? "" : stopped.error].filter(Boolean).join(" ");
  activity = "idle";
  render();
}

async function saveCamera() {
  if (!snapshot || activity !== "idle" || snapshot.on || cameraPatch) return;
  cameraPatch = { deviceId: deviceSelect.value, fps: Number(fpsSelect.value) };
  controlError = "";
  render();
  const result = await callHost(() => host.setCamera(cameraPatch), "カメラ設定を保存できませんでした。");
  cameraPatch = null;
  if (result.ok) trackingError = "";
  else controlError = result.error;
  render();
}

toggleButton.addEventListener("click", () => {
  if (toggleButton.disabled) return;
  if (activity === "running" || snapshot?.on) void stopTracking();
  else void startTracking();
});
deviceSelect.addEventListener("change", saveCamera);
fpsSelect.addEventListener("change", saveCamera);
findCamerasButton.addEventListener("click", findCameras);
for (const button of sourceButtons) button.addEventListener("click", () => void saveSource(button.dataset.source));
phoneShowQr.addEventListener("click", () => {
  showQr = !showQr;
  render();
});
centerButton.addEventListener("click", async () => {
  centering = true;
  controlError = "";
  render();
  const result = await callHost(() => host.center(), "正面合わせができませんでした。");
  centering = false;
  if (activity === "running" && !result.ok) controlError = result.error;
  render();
});
navigator.mediaDevices?.addEventListener("devicechange", onCameraDevicesChanged);

const unsubscribe = host.onState(acceptState);
window.addEventListener("pagehide", () => {
  activity = "idle";
  camera.stop();
  unsubscribe();
  navigator.mediaDevices?.removeEventListener("devicechange", onCameraDevicesChanged);
}, { once: true });

try {
  const initial = await host.state();
  if (!snapshot) acceptState(initial);
  if (snapshot.on && activity === "idle") void stopTracking();
} catch {
  if (!snapshot) {
    trackingError = "ヘッドトラッカーの設定を読み込めませんでした。";
    render();
  }
}
void refreshDevices();
