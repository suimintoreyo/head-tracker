import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const project = new URL("../", import.meta.url);
const source = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2]) + "/")
  : new URL("../simply_face_tracking/", project);
const files = {
  "core/headtrack.js": "extensions/headtrack/main.js",
  "core/manifest.json": "extensions/headtrack/manifest.json",
  "core/trackir.mjs": "desktop/trackir.mjs",
  "core/trackir-win.mjs": "desktop/trackir-win.mjs",
  "core/headtrack-angles.js": "desktop/ui/headtrack-angles.js",
};
for (const file of [
  "LICENSE", "README.md", "NPClient.dll", "NPClient64.dll", "freetrackclient.dll",
  "freetrackclient64.dll", "TrackIR.exe", "facetracknoir supported games.csv",
]) files[`vendor/trackir/${file}`] = `desktop/vendor/trackir/${file}`;

const json = (value) => JSON.stringify(value, null, 2) + "\n";
const copies = await Promise.all(Object.entries(files).map(async ([target, original]) => {
  return [target, await readFile(new URL(original, source))];
}));
const manifest = JSON.parse(copies.find(([target]) => target === "core/manifest.json")[1]);
if (manifest.id !== "headtrack" || typeof manifest.version !== "string" || !manifest.defaults) {
  throw new Error("線画アバターのヘッドトラッキング拡張を確認してください");
}

await Promise.all(["core/", "vendor/trackir/"].map((dir) => mkdir(new URL(dir, project), { recursive: true })));
await Promise.all(copies.map(([target, bytes]) => writeFile(new URL(target, project), bytes)));
const sha256 = Object.fromEntries(copies.map(([target, bytes]) => [target, createHash("sha256").update(bytes).digest("hex")]));
await writeFile(new URL("core/VERSION.json", project), json({ version: manifest.version, sha256 }));
console.log(`ヘッドトラッキング ${manifest.version} を ${fileURLToPath(source)} から同期しました`);
