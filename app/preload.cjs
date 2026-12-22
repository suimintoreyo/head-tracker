const { contextBridge, ipcRenderer } = require("electron");

const channel = "head-tracker:";
const axes = ["x", "y", "z", "yaw", "pitch", "roll"];
const frameInterval = 1000 / 60;
let latest, timer, lastSent = -Infinity;

function sendPose() {
  timer = undefined;
  if (!latest) return;
  const wait = lastSent + frameInterval - performance.now();
  // 早めに起きたときも連投せず、待ち時間は最新の姿勢 1 件だけを持つ。
  if (wait > 0.5) {
    timer = setTimeout(sendPose, Math.ceil(wait));
    return;
  }
  lastSent = performance.now();
  ipcRenderer.send(channel + "pose", latest);
  latest = undefined;
}

contextBridge.exposeInMainWorld("headTracker", {
  state: () => ipcRenderer.invoke(channel + "state"),
  setEnabled: (on) => {
    clearTimeout(timer);
    timer = latest = undefined;
    lastSent = -Infinity;
    return ipcRenderer.invoke(channel + "setEnabled", on);
  },
  setSettings: (patch) => ipcRenderer.invoke(channel + "setSettings", patch),
  setCamera: (options) => ipcRenderer.invoke(channel + "setCamera", options),
  setSource: (source) => ipcRenderer.invoke(channel + "setSource", source),
  enableCameraList: () => ipcRenderer.invoke(channel + "enableCameraList"),
  center: () => ipcRenderer.invoke(channel + "center"),
  pushPose: (pose) => {
    if (pose?.face === false) latest = { face: false };
    else if (pose?.face === true && axes.every((axis) => Number.isFinite(pose[axis]) && Math.abs(pose[axis]) <= 1e5)) {
      latest = { face: true, ...Object.fromEntries(axes.map((axis) => [axis, pose[axis]])) };
    } else return;
    if (timer === undefined) sendPose();
  },
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on(channel + "state-changed", listener);
    return () => ipcRenderer.removeListener(channel + "state-changed", listener);
  },
});
