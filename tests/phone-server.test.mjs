import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { get } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { WebSocket } from "ws";
import { cleanName, lanAddresses, startPhoneServer, validPose } from "../app/phone-server.mjs";

const directory = mkdtempSync(join(tmpdir(), "head-tracker-phone-"));
const poses = [];
let changes = 0, server, key, base;

before(async () => {
  server = await startPhoneServer({ directory, port: 0, host: "127.0.0.1", addresses: ["127.0.0.1"], pcName: "TEST-PC",
    onPose: (pose) => poses.push(pose), onChange: () => changes++ });
  key = readFileSync(join(directory, "phone-key.txt"), "utf8").trim();
  base = `127.0.0.1:${server.port}`;
});
after(async () => {
  await server.close();
  rmSync(directory, { recursive: true, force: true });
});

function open(query = `key=${key}`, origin = `https://${base}`) {
  const ws = new WebSocket(`wss://${base}/ws?${query}`, { rejectUnauthorized: false, origin });
  const messages = [];
  ws.closed = new Promise((resolve) => ws.once("close", (code) => resolve(code)));
  ws.on("message", (data) => messages.push(JSON.parse(data.toString())));
  ws.next = async (type) => {
    for (let i = 0; i < 100; i++) {
      const found = messages.find((message) => message.type === type);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`${type} が届きません`);
  };
  return ws;
}

const closed = (ws) => ws.closed;
const failed = (ws) => new Promise((resolve) => ws.once("error", resolve));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fetchPath(path) {
  return new Promise((resolve, reject) => {
    get(`https://${base}${path}`, { rejectUnauthorized: false }, (response) => {
      response.resume();
      response.on("end", () => resolve(response));
    }).on("error", reject);
  });
}

test("アドレスは家庭の LAN を先にし、仮のアドレスは最後にする", () => {
  const list = lanAddresses({
    a: [{ family: "IPv4", address: "169.254.3.4", internal: false }],
    b: [{ family: "IPv4", address: "100.64.0.2", internal: false }],
    c: [{ family: "IPv4", address: "192.168.1.23", internal: false }, { family: "IPv6", address: "fe80::1", internal: false }],
    lo: [{ family: "IPv4", address: "127.0.0.1", internal: true }],
  });
  assert.deepEqual(list, ["192.168.1.23", "100.64.0.2", "169.254.3.4"]);
});

test("姿勢と名前を確かめる", () => {
  assert.deepEqual(validPose({ face: false, x: 1 }), { face: false });
  assert.equal(validPose({ face: true, x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }), null);
  assert.equal(validPose({ face: true, x: 0, y: 0, z: 0, yaw: Infinity, pitch: 0, roll: 0 }), null);
  assert.deepEqual(validPose({ face: true, x: 1, y: 2, z: 3, yaw: 4, pitch: 5, roll: 6, extra: 7 }),
    { face: true, x: 1, y: 2, z: 3, yaw: 4, pitch: 5, roll: 6 });
  assert.equal(cleanName("Pixel 8\u0000\n"), "Pixel 8");
  assert.equal(cleanName(""), "スマホ");
  assert.equal(cleanName(42), "スマホ");
});

test("QR と接続先には合言葉が入る", () => {
  assert.equal(server.urls[0], `https://${base}/?key=${key}`);
  assert.match(server.qr, /^data:image\/png;base64,/);
});

test("決めたファイルだけを出す", async () => {
  assert.equal((await fetchPath("/")).statusCode, 200);
  assert.equal((await fetchPath("/ui/phone.mjs")).statusCode, 200);
  const page = await fetchPath("/?key=x");
  assert.match(page.headers["content-security-policy"], /default-src 'none'/);
  assert.equal((await fetchPath("/app/main.mjs")).statusCode, 404);
  assert.equal((await fetchPath("/../package.json")).statusCode, 404);
});

test("合言葉や出どころが違う接続は断る", async () => {
  for (const ws of [open("key=wrong"), open(""), open(`key=${key}`, "https://evil.example")]) {
    const error = await failed(ws);
    assert.match(String(error.message), /403/);
  }
  assert.equal(server.client(), null);
});

test("名乗ったスマホの姿勢だけを受け取り、2 台目は断る", async () => {
  poses.length = 0;
  const phone = open();
  assert.equal((await phone.next("welcome")).pc, "TEST-PC");
  phone.send(JSON.stringify({ type: "pose", pose: { face: true, x: 1, y: 1, z: 1, yaw: 1, pitch: 1, roll: 1 } }));
  await wait(50);
  assert.equal(poses.length, 0, "名乗る前の姿勢は使わない");

  phone.send(JSON.stringify({ type: "hello", name: "Pixel 8" }));
  await wait(50);
  assert.deepEqual(server.client(), { name: "Pixel 8" });
  phone.send(JSON.stringify({ type: "pose", pose: { face: true, x: 1, y: 2, z: 3, yaw: 4, pitch: 5, roll: 6 } }));
  phone.send(JSON.stringify({ type: "pose", pose: { face: true, x: "1" } }));
  phone.send("not json");
  await wait(50);
  assert.deepEqual(poses, [{ face: true, x: 1, y: 2, z: 3, yaw: 4, pitch: 5, roll: 6 }]);

  const second = open();
  assert.equal((await second.next("busy")).type, "busy");
  assert.equal(await closed(second), 4001);
  assert.deepEqual(server.client(), { name: "Pixel 8" });

  // 顔が見えたまま切れたら、顔が見えないことにする。
  const before = changes;
  phone.close();
  await closed(phone);
  await wait(50);
  assert.deepEqual(poses.at(-1), { face: false });
  assert.equal(server.client(), null);
  assert.ok(changes > before);

  const again = open();
  await again.next("welcome");
  again.close();
  await closed(again);
});

test("1 秒に受け取る姿勢の数に上限がある", async () => {
  poses.length = 0;
  const phone = open();
  await phone.next("welcome");
  phone.send(JSON.stringify({ type: "hello", name: "Pixel 8" }));
  for (let i = 0; i < 200; i++) {
    phone.send(JSON.stringify({ type: "pose", pose: { face: true, x: i, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 } }));
  }
  await wait(100);
  assert.equal(poses.filter((pose) => pose.face).length, 120);
  phone.close();
  await closed(phone);
});

test("合言葉と証明書は使い回し、ポートが使用中なら次を使う", async () => {
  const second = await startPhoneServer({ directory, port: server.port, host: "127.0.0.1", addresses: ["127.0.0.1"] });
  try {
    assert.notEqual(second.port, server.port);
    assert.equal(second.urls[0], `https://127.0.0.1:${second.port}/?key=${key}`);
  } finally {
    await second.close();
  }
});
