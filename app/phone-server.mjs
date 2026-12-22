// スマホ（トラッカー）とつなぐサーバー。「スマホ」で追跡しているあいだだけ動かす。
//
// スマホのブラウザは HTTPS でないとカメラを使わせないので、自己署名の証明書で
// スマホ用のページ（ui/phone.html）を出し、頭の向きと位置の数値だけを WebSocket で受け取る。
// 同じ Wi-Fi のほかの人が勝手に送れないよう、QR に入れた合言葉（key）がない接続は断る。
// つなげるスマホは 1 台だけ。映像は受け取らない。
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:https";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import QRCode from "qrcode";
import selfsigned from "selfsigned";
import { WebSocketServer } from "ws";

export const PHONE_PORT = 8772;
const PORT_TRIES = 10;
const AXES = ["x", "y", "z", "yaw", "pitch", "roll"];
const MAX_MESSAGE = 1024;
const MAX_POSES_PER_SECOND = 120;
const HEARTBEAT = 4000;
const root = new URL("../", import.meta.url);

// スマホに配るファイル。ここにないものは出さない。
const assets = new Map([
  ["/", "ui/phone.html"],
  ["/ui/phone.mjs", "ui/phone.mjs"], ["/ui/phone.css", "ui/phone.css"], ["/ui/style.css", "ui/style.css"],
  ["/ui/camera.mjs", "ui/camera.mjs"], ["/ui/pose.mjs", "ui/pose.mjs"],
  ["/vendor/face_landmarker.task", "vendor/face_landmarker.task"],
  ["/vendor/mediapipe/vision_bundle.mjs", "vendor/mediapipe/vision_bundle.mjs"],
  ...["vision_wasm_internal.js", "vision_wasm_internal.wasm", "vision_wasm_nosimd_internal.js", "vision_wasm_nosimd_internal.wasm"]
    .map((file) => [`/vendor/mediapipe/wasm/${file}`, `vendor/mediapipe/wasm/${file}`]),
]);
const contentTypes = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", wasm: "application/wasm", task: "application/octet-stream",
};
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'", "img-src 'self' data:",
  "worker-src 'self' blob:", "connect-src 'self'", "media-src 'self' blob:",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");

// QR に出すアドレスの並び。ふつうの家庭や職場の LAN を先にし、届かない 169.254.x.x は最後にする。
export function lanAddresses(interfaces = networkInterfaces()) {
  const rank = (ip) => ip.startsWith("169.254.") ? 2 : /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ? 0 : 1;
  return Object.values(interfaces).flat()
    .filter((entry) => entry && (entry.family === "IPv4" || entry.family === 4) && !entry.internal)
    .map((entry) => entry.address)
    .sort((a, b) => rank(a) - rank(b));
}

export function validPose(pose) {
  if (pose?.face === false) return { face: false };
  if (pose?.face !== true || !AXES.every((axis) => Number.isFinite(pose[axis]) && Math.abs(pose[axis]) <= 1e5)) return null;
  return { face: true, ...Object.fromEntries(AXES.map((axis) => [axis, pose[axis]])) };
}

// スマホが名乗る名前（機種名）。表示にだけ使う。
export function cleanName(name) {
  if (typeof name !== "string") return "スマホ";
  const text = name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40);
  return text || "スマホ";
}

function sameKey(given, key) {
  if (typeof given !== "string" || given.length !== key.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(key));
}

// 合言葉と証明書は初回に作って保存する。毎回変わると、スマホでの確認をやり直すことになる。
function loadKey(directory) {
  const file = join(directory, "phone-key.txt");
  try {
    const saved = readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{24}$/.test(saved)) return saved;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const key = randomBytes(12).toString("hex");
  mkdirSync(directory, { recursive: true });
  writeFileSync(file, key + "\n", { mode: 0o600 });
  return key;
}

async function loadCertificate(directory, addresses) {
  const keyFile = join(directory, "phone-cert-key.pem"), certFile = join(directory, "phone-cert.pem");
  try {
    return { key: readFileSync(keyFile), cert: readFileSync(certFile) };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const altNames = [{ type: 2, value: "localhost" }, ...["127.0.0.1", ...addresses].map((ip) => ({ type: 7, ip }))];
  const pems = await selfsigned.generate([{ name: "commonName", value: "Head Tracker" }], {
    days: 3650, keySize: 2048, algorithm: "sha256", extensions: [{ name: "subjectAltName", altNames }],
  });
  mkdirSync(directory, { recursive: true });
  writeFileSync(keyFile, pems.private, { mode: 0o600 });
  writeFileSync(certFile, pems.cert);
  return { key: pems.private, cert: pems.cert };
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const failed = (error) => { server.off("listening", done); reject(error); };
    const done = () => { server.off("error", failed); resolve(); };
    server.once("error", failed).once("listening", done).listen(port, host);
  });
}

// onPose(pose)：スマホから届いた姿勢。onChange()：つながりが変わったとき。
export async function startPhoneServer({ directory, port = PHONE_PORT, host = "0.0.0.0", tries = PORT_TRIES,
  addresses = lanAddresses(), pcName = hostname(), onPose, onChange }) {
  const key = loadKey(directory);
  const tls = await loadCertificate(directory, addresses);
  const server = createServer(tls, async (request, response) => {
    const { pathname } = new URL(request.url, "https://localhost");
    const file = request.method === "GET" && assets.get(pathname);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    try {
      const bytes = await readFile(new URL(file, root));
      response.writeHead(200, {
        "Content-Type": contentTypes[file.split(".").at(-1)],
        "Content-Security-Policy": policy,
        "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      }).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  let phone = null;

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url, "https://localhost");
    const origin = request.headers.origin;
    const sameOrigin = typeof origin === "string" && origin === `https://${request.headers.host}`;
    if (url.pathname !== "/ws" || !sameKey(url.searchParams.get("key"), key) || !sameOrigin) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (ws) => accept(ws));
  });

  function accept(ws) {
    if (phone) {
      // 前のスマホが動いているあいだは、2 台目をつながない。
      ws.send(JSON.stringify({ type: "busy" }));
      ws.close(4001, "busy");
      return;
    }
    const client = { ws, name: "スマホ", ready: false, alive: true, times: [], face: false };
    phone = client;
    ws.send(JSON.stringify({ type: "welcome", pc: cleanName(pcName) }));
    ws.on("pong", () => { client.alive = true; });
    ws.on("message", (data, binary) => {
      if (binary) return;
      let message;
      try { message = JSON.parse(data.toString()); } catch { return; }
      if (message?.type === "hello") {
        client.name = cleanName(message.name);
        client.ready = true;
        onChange?.();
        return;
      }
      if (message?.type !== "pose" || !client.ready) return;
      const pose = validPose(message.pose);
      if (!pose) return;
      const now = performance.now();
      while (client.times.length && client.times[0] <= now - 1000) client.times.shift();
      if (client.times.length >= MAX_POSES_PER_SECOND) return;
      client.times.push(now);
      client.face = pose.face;
      onPose?.(pose);
    });
    ws.on("close", () => {
      if (phone !== client) return;
      phone = null;
      if (client.face) onPose?.({ face: false });
      onChange?.();
    });
    ws.on("error", () => {});
  }

  // 電波が切れたスマホは close が届かないことがあるので、応答がなければ切る。
  const heartbeat = setInterval(() => {
    if (!phone) return;
    if (!phone.alive) { phone.ws.terminate(); return; }
    phone.alive = false;
    try { phone.ws.ping(); } catch {}
  }, HEARTBEAT);

  let bound;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      await listen(server, port ? port + attempt : 0, host);
      bound = server.address().port;
      break;
    } catch (error) {
      if (error.code !== "EADDRINUSE" || attempt === tries - 1) {
        clearInterval(heartbeat);
        throw error;
      }
    }
  }

  const urls = addresses.map((address) => `https://${address}:${bound}/?key=${key}`);
  const qr = urls.length ? await QRCode.toDataURL(urls[0], { margin: 1, width: 360 }) : "";

  return {
    port: bound,
    urls,
    qr,
    client: () => phone?.ready ? { name: phone.name } : null,
    close() {
      clearInterval(heartbeat);
      for (const ws of sockets.clients) ws.terminate();
      sockets.close();
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
