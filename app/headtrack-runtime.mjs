import { readFileSync } from "node:fs";
import { Script, createContext } from "node:vm";
import { manifest } from "./settings.mjs";

const source = new URL("../core/headtrack.js", import.meta.url);
const script = new Script(readFileSync(source, "utf8"), { filename: "core/headtrack.js" });
export const axes = ["x", "y", "z", "yaw", "pitch", "roll"];
export const ok = () => ({ ok: true, error: "" });
export const fail = (error) => ({ ok: false, error });
const inactive = () => fail("追跡を開始してください");

export function runHeadtrack({ settings, trackIR, onStatus, onError }) {
  const timers = [];
  const owner = Symbol("headtrack");
  let started = false, closed = false, receivePose, receiveSettings, receiveCommand;
  function close() {
    if (closed) return;
    closed = true;
    for (const timer of timers) clearInterval(timer);
    if (started) trackIR?.close();
  }
  function input(fn) {
    if (closed) return;
    try { return fn(); }
    catch (error) { close(); onError(error); }
  }
  const lfx = Object.freeze({
    manifest: { defaults: { ...manifest.defaults } }, settings: { ...settings },
    onPose: (callback) => { receivePose = callback; },
    onSettings: (callback) => { receiveSettings = callback; },
    onCommand: (callback) => { receiveCommand = callback; },
    status: (value) => {
      if (!closed) {
        const { level, text, values } = value;
        const label = !trackIR && level === "ok" ? text.replace("送っています", "プレビュー中").replace("送信", "出力") : text;
        onStatus(started ? { level, text: label, values: { ...values } } :
          { level: "warn", text: "顔を検出すると追跡が始まります", values: {} });
      }
    },
    trackirSend(pose) {
      if (closed || !started) return inactive();
      return trackIR ? trackIR.send(owner, pose) : ok();
    },
  });
  const context = createContext({ lfx, performance: { now: () => performance.now() },
    setInterval(callback, interval) { timers.push(setInterval(() => input(callback), interval)); },
  }, { codeGeneration: { strings: false, wasm: false } });
  try { script.runInContext(context, { timeout: 1000 }); }
  catch (error) { close(); throw error; }

  return {
    pose(pose) {
      if (!started && !pose.face) return;
      started = true;
      input(() => receivePose(pose));
    },
    update(next) { input(() => receiveSettings({ ...next })); },
    center() {
      const result = input(() => receiveCommand("center"));
      return result?.ok ? ok() : fail(result?.error ?? "正面を設定できません");
    },
    close,
  };
}
