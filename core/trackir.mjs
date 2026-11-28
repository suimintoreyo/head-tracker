// opentrack の proto-ft と同じ共有メモリに、ゲームへ渡す姿勢を書く。
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { windowsTrackIR } from "./trackir-win.mjs";

export const TRACKIR_WINDOWS_ONLY = "Windows だけで使えます";
export const FT_HEAP_SIZE = 108;
export const FT = {
  dataID: 0, camWidth: 4, camHeight: 8,
  yaw: 12, pitch: 16, roll: 20, x: 24, y: 28, z: 32,
  rawYaw: 36, rawPitch: 40, rawRoll: 44, rawX: 48, rawY: 52, rawZ: 56,
  x1: 60, y1: 64, x2: 68, y2: 72, x3: 76, y3: 80, x4: 84, y4: 88,
  gameID: 92, table: 96, gameID2: 104,
};

const AXES = ["x", "y", "z", "yaw", "pitch", "roll"];
const ZERO = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
const RAD = Math.PI / 180;
const NO_KEY = Buffer.alloc(8);
const PATH_KEYS = ["Software\\NaturalPoint\\NATURALPOINT\\NPClient Location", "Software\\Freetrack\\FreetrackClient"];
const VENDOR = fileURLToPath(new URL("./vendor/trackir/", import.meta.url));

const encodePath = (value) => value && { type: value.type, data: value.data.toString("base64") };
function decodePath(value) {
  if (value === null) return null;
  if (Number.isInteger(value?.type) && value.type >= 0 && value.type <= 0xffffffff && typeof value.data === "string") {
    const data = Buffer.from(value.data, "base64");
    if (data.toString("base64") === value.data) return { type: value.type, data };
  }
  throw new Error("TrackIR の復元用ファイルの値を確認できません");
}

export function readTrackIRGames(csv) {
  const games = new Map();
  for (const line of csv.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const fields = line.split(";");
    if (fields.length !== 8) continue;
    const [, name, , version, , , id, encoded] = fields;
    if (!/^\d+$/.test(id) || games.has(id)) continue;
    let key = NO_KEY;
    if (version !== "V160" && /^[a-f\d]{22}$/i.test(encoded)) {
      const bytes = Buffer.from(encoded, "hex");
      // 先頭 2 バイトと末尾 1 バイトを飛ばし、4 バイトごとに逆順にする。
      key = Buffer.concat([bytes.subarray(2, 6).reverse(), bytes.subarray(6, 10).reverse()]);
    }
    games.set(id, { name, key });
  }
  return games;
}

function writePose(heap, { x, y, z, yaw, pitch, roll }) {
  // ゲームへ渡す Pitch が 90 度付近で跳ねるのを防ぐ（Falcon BMS 向け）。
  const gamePitch = Math.abs(pitch - 90) < 0.15 ? 89.86 : pitch;
  heap.writeFloat(FT.yaw, -yaw * RAD);
  heap.writeFloat(FT.pitch, -gamePitch * RAD);
  heap.writeFloat(FT.roll, roll * RAD);
  heap.writeFloat(FT.x, x * 10);
  heap.writeFloat(FT.y, y * 10);
  heap.writeFloat(FT.z, z * 10);
  // 受け取る姿勢は 1 組。元の値の欄は proto-ft の RawPitch の符号に合わせる。
  heap.writeFloat(FT.rawYaw, -yaw * RAD);
  heap.writeFloat(FT.rawPitch, pitch * RAD);
  heap.writeFloat(FT.rawRoll, roll * RAD);
  heap.writeFloat(FT.rawX, x * 10);
  heap.writeFloat(FT.rawY, y * 10);
  heap.writeFloat(FT.rawZ, z * 10);
}

export function createTrackIR({
  platform = process.platform, directory = VENDOR, recoveryFile, openApi = windowsTrackIR,
  loadGames = () => readFileSync(path.join(directory, "facetracknoir supported games.csv"), "utf8"),
  now = () => performance.now(), onError = console.error,
  startDummy = () => {
    // TrackIR.exe が動いているかを見てから DLL を読むゲームがある。
    const child = spawn(path.join(directory, "TrackIR.exe"), [], { windowsHide: true, stdio: "ignore" });
    child.on("error", () => onError("TrackIR の読み込みを知らせるプログラムを動かせません"));
    child.unref();
    return () => { if (child.pid) child.kill(); };
  },
} = {}) {
  let api, heap, games, owner, stopDummy, gameID, backup, game = "";
  const sentAt = [];
  const clientPath = { type: 1, data: Buffer.from(directory.replaceAll("\\", "/").replace(/\/?$/, "/") + "\0", "utf16le") };
  const fail = (error) => ({ ok: false, error, game });

  function updateGame() {
    const id = heap.readInt(FT.gameID);
    if (id === gameID) return;
    const entry = games.get(String(id));
    const key = entry?.key ?? NO_KEY;
    heap.writeInt(FT.table, key.readInt32LE(0));
    heap.writeInt(FT.table + 4, key.readInt32LE(4));
    heap.writeInt(FT.gameID2, id); // 表を書き終えてから、ゲームに知らせる。
    gameID = id;
    game = entry?.name ?? "";
  }

  function readBackup() {
    if (!recoveryFile) return;
    let saved;
    try { saved = JSON.parse(readFileSync(recoveryFile, "utf8")); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    if (saved?.format !== 1 || !Array.isArray(saved.values) || saved.values.length !== PATH_KEYS.length ||
        saved.client?.type !== 1) throw new Error("TrackIR の復元用ファイルを確認できません");
    return { client: decodePath(saved.client), values: saved.values.map(decodePath) };
  }

  function savePaths() {
    const values = PATH_KEYS.map((key) => api.readPath(key));
    if (recoveryFile) {
      const temp = recoveryFile + "." + randomUUID() + ".tmp";
      mkdirSync(path.dirname(recoveryFile), { recursive: true });
      try {
        writeFileSync(temp, JSON.stringify({ format: 1, client: encodePath(clientPath), values: values.map(encodePath) }),
          { flag: "wx", mode: 0o600 });
        renameSync(temp, recoveryFile);
      } finally { rmSync(temp, { force: true }); }
    }
    backup = { client: clientPath, values };
  }

  function restorePaths() {
    backup ??= readBackup();
    if (!backup) return true;
    api ??= openApi();
    let restored = true;
    for (const [index, key] of PATH_KEYS.entries()) {
      try {
        const current = api.readPath(key);
        // 動いている間に別のソフトが値を変えた場合は、その値を残す。
        if (current?.type === backup.client.type && current.data.equals(backup.client.data)) api.writePath(key, backup.values[index]);
      } catch (error) { restored = false; onError(error); }
    }
    if (restored) {
      if (recoveryFile) rmSync(recoveryFile, { force: true });
      backup = undefined;
    }
    return restored;
  }

  function recover() {
    if (platform !== "win32" || heap) return;
    try { restorePaths(); }
    catch (error) { onError(error); }
  }

  function dispose() {
    try { stopDummy?.(); } catch (error) { onError(error); }
    stopDummy = null;
    if (heap) {
      try { heap.withLock(() => writePose(heap, ZERO), 16); }
      catch (error) { onError(error); }
      try { heap.close(); } catch (error) { onError(error); }
      heap = null;
    }
    recover();
    owner = gameID = undefined;
    game = "";
  }

  function start() {
    if (!restorePaths()) throw new Error("TrackIR の以前の設定を元に戻せません");
    api ??= openApi();
    games ??= readTrackIRGames(loadGames());
    heap = api.openHeap("FT_SharedMem", "FT_Mutext", FT_HEAP_SIZE);
    if (!heap.withLock(() => {
      writePose(heap, ZERO);
      heap.writeInt(FT.camWidth, 100);
      heap.writeInt(FT.camHeight, 250);
      for (let offset = FT.x1; offset <= FT.y4; offset += 4) heap.writeInt(offset, 0);
      updateGame(); // ゲームが先に書いた GameID も読み取る。
      heap.writeInt(FT.dataID, 1);
    }, 16)) throw new Error("TrackIR の共有メモリが使われています");
    // 強制終了しても戻せるように、登録情報を書き換える前にファイルを確定する。
    savePaths();
    for (const key of PATH_KEYS) api.writePath(key, clientPath);
    stopDummy = startDummy();
  }

  return {
    recover,
    send(sender, pose) {
      if (platform !== "win32") return fail(TRACKIR_WINDOWS_ONLY);
      if (!pose || !AXES.every((key) => Number.isFinite(pose[key]) &&
          Number.isFinite(Math.fround(pose[key] * (key.length === 1 ? 10 : RAD))))) return fail("頭の向きと位置を確認してください");
      if (owner !== undefined && owner !== sender) return { ok: false, error: "別の拡張機能が TrackIR を使っています", game: "" };
      const at = now();
      while (sentAt.length && sentAt[0] <= at - 1000) sentAt.shift();
      if (sentAt.length >= 120) return fail("TrackIR に送る回数が多すぎます");
      sentAt.push(at);
      try {
        if (!heap) start();
        owner = sender;
        if (!heap.withLock(() => {
          writePose(heap, pose);
          updateGame();
          heap.writeInt(FT.dataID, (heap.readInt(FT.dataID) + 1) | 0);
        })) return fail("TrackIR の共有メモリが使われています");
        return { ok: true, error: "", game };
      } catch (error) {
        dispose();
        onError(error);
        return fail("TrackIR に渡す準備ができません");
      }
    },
    stop(sender) { if (sender === owner) dispose(); },
    close() { dispose(); sentAt.length = 0; },
  };
}
