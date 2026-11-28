import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";

const vendor = new URL("../vendor/", import.meta.url);
const modelPath = new URL("face_landmarker.task", vendor);
const modelUrl = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const modelHash = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff";
const tasks = new URL("../node_modules/@mediapipe/tasks-vision/", import.meta.url);
const output = new URL("mediapipe/", vendor);
const version = "0.10.14";

const installed = JSON.parse(await readFile(new URL("package.json", tasks), "utf8"));
if (installed.version !== version) throw new Error(`MediaPipe Tasks Vision ${version} が必要です。npm ci を実行してください`);
await mkdir(new URL("wasm/", output), { recursive: true });

let downloaded = false;
const model = await readFile(modelPath).catch(async (error) => {
  if (error.code !== "ENOENT") throw error;
  const response = await fetch(modelUrl, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`顔のモデルをダウンロードできません（${response.status}）`);
  downloaded = true;
  return Buffer.from(await response.arrayBuffer());
});
if (createHash("sha256").update(model).digest("hex") !== modelHash) {
  throw new Error("face_landmarker.task の SHA-256 が Google の固定版と一致しません");
}
if (downloaded) await writeFile(modelPath, model);

const files = ["vision_bundle.mjs", "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm",
  "wasm/vision_wasm_nosimd_internal.js", "wasm/vision_wasm_nosimd_internal.wasm"];
await Promise.all(files.map((file) => copyFile(new URL(file, tasks), new URL(file, output))));
