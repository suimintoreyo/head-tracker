import { readFile } from "node:fs/promises";

export const scheme = "app";
export const origin = "app://head-tracker";
export const entry = `${origin}/ui/index.html`;

const assets = new Set([
  "ui/index.html", "ui/style.css", "ui/renderer.mjs", "ui/camera.mjs", "ui/pose.mjs",
  "core/headtrack-angles.js", "vendor/face_landmarker.task", "vendor/mediapipe/vision_bundle.mjs",
  "vendor/mediapipe/wasm/vision_wasm_internal.js", "vendor/mediapipe/wasm/vision_wasm_internal.wasm",
  "vendor/mediapipe/wasm/vision_wasm_nosimd_internal.js", "vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm",
]);
const contentTypes = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", wasm: "application/wasm", task: "application/octet-stream",
};
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'", "img-src 'self' data:",
  "worker-src 'self'", "connect-src 'self'", "media-src 'self' blob:", "font-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");

function assetPath(url) {
  if (!url.startsWith(origin + "/")) return;
  const relative = url.slice(origin.length + 1);
  if (assets.has(relative)) return relative;
}

export function serveApp(ses) {
  ses.protocol.handle(scheme, async ({ url, method }) => {
    const file = method === "GET" && assetPath(url);
    if (!file) return new Response(null, { status: 404 });
    try {
      const bytes = await readFile(new URL(`../${file}`, import.meta.url));
      return new Response(bytes, { headers: {
        "Content-Type": contentTypes[file.split(".").at(-1)],
        "Content-Security-Policy": policy,
        "Permissions-Policy": "camera=(self), microphone=(), display-capture=()",
        "X-Content-Type-Options": "nosniff",
        "X-DNS-Prefetch-Control": "off",
      } });
    } catch (error) {
      if (error.code !== "ENOENT") console.error("アプリのファイルを読み込めません", error);
      return new Response(null, { status: 404 });
    }
  });
  ses.webRequest.onBeforeRequest(({ url, resourceType }, reply) => {
    const allow = resourceType === "mainFrame" ? url === entry : Boolean(assetPath(url));
    reply({ cancel: !allow });
  });
}
