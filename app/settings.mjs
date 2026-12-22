import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const manifest = JSON.parse(readFileSync(new URL("../core/manifest.json", import.meta.url), "utf8"));
const fields = new Map(manifest.ui.blocks.filter(({ type }) => type === "fields")
  .flatMap(({ items }) => items.map((field) => [field.key, field])));
const record = (value) => Boolean(value) && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;

function validSetting([key, value]) {
  const field = fields.get(key);
  if (field?.type === "checkbox") return typeof value === "boolean";
  return field?.type === "range" && Number.isFinite(value) && value >= field.min && value <= field.max;
}

export function settingsPatch(patch) {
  return record(patch) && Object.entries(patch).every(validSetting) ? patch : null;
}

export function cameraOptions(options) {
  if (!record(options)) return null;
  const { deviceId, fps } = options;
  if (typeof deviceId !== "string" || deviceId.length > 256 || /[\u0000-\u001f\u007f]/.test(deviceId)) return null;
  return fps === 30 || fps === 60 ? { deviceId, fps } : null;
}

// 顔を読むカメラ：PC のカメラ（pc）か、スマホ（phone）か。
export function sourceOption(source) {
  return source === "pc" || source === "phone" ? source : null;
}

export function openSettings(directory) {
  const file = join(directory, "settings.json");
  let saved;
  try { saved = JSON.parse(readFileSync(file, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") console.error("設定を読み込めません", error); }
  const valid = record(saved?.settings) ? Object.fromEntries(Object.entries(saved.settings).filter(validSetting)) : {};
  let current = {
    settings: { ...manifest.defaults, ...valid },
    ...(cameraOptions(saved) ?? { deviceId: "", fps: 60 }),
    source: sourceOption(saved?.source) ?? "pc",
  };

  return {
    get: () => current,
    save(patch) {
      const next = { ...current, ...patch };
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        mkdirSync(directory, { recursive: true });
        writeFileSync(temporary, JSON.stringify(next, null, 2) + "\n", { flag: "wx", mode: 0o600 });
        renameSync(temporary, file);
        current = next;
        return true;
      } catch (error) {
        console.error("設定を保存できません", error);
        return false;
      } finally {
        try { rmSync(temporary, { force: true }); } catch {}
      }
    },
  };
}
