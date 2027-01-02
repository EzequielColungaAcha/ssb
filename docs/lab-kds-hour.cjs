// Hora de cocina en paralelo: base y candidato, puertos distintos, mismo tráfico.
// CDP filtra solo el host de cocina y se contrasta con los bytes del servidor.
const { chromium } = require("playwright-core");
const http = require("http");
const crypto = require("crypto");

const WINDOW_MS = Number(process.env.SSB_KDS_WINDOW_MS || 3600000);
const BASELINE_APP = process.env.SSB_BASE_URL || "http://127.0.0.1:18768/ssb/";
const CANDIDATE_APP = process.env.SSB_URL || "http://127.0.0.1:18767/ssb/";

function acceptKey(key) {
  return crypto
    .createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");
}

function encodeFrame(text) {
  const body = Buffer.from(text);
  if (body.length < 126) {
    const frame = Buffer.alloc(2 + body.length);
    frame[0] = 0x81;
    frame[1] = body.length;
    body.copy(frame, 2);
    return frame;
  }
  const frame = Buffer.alloc(4 + body.length);
  frame[0] = 0x81;
  frame[1] = 126;
  frame.writeUInt16BE(body.length, 2);
  body.copy(frame, 4);
  return frame;
}

function startKds(port) {
  const sockets = new Set();
  const stats = { httpBytes: 0, wsBytes: 0, requests: 0, closes: 0, upgrades: 0, rejected: 0 };
  let rejectUntil = 0;
  const server = http.createServer((req, res) => {
    stats.requests += 1;
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const send = (status, body, type) => {
      const payload = Buffer.from(body);
      stats.httpBytes += payload.length;
      res.writeHead(status, { "Content-Type": type });
      res.end(payload);
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "GET" && req.url.startsWith("/api/orders")) {
      send(200, JSON.stringify({ orders: [] }), "application/json");
      return;
    }
    if (req.method === "POST" && req.url === "/api/orders") {
      send(200, JSON.stringify({ id: "hour-order" }), "application/json");
      return;
    }
    send(200, "{}", "application/json");
  });
  server.on("upgrade", (req, socket) => {
    const key = req.headers["sec-websocket-key"];
    stats.upgrades += 1;
    if (!key || Date.now() < rejectUntil) {
      stats.rejected += 1;
      socket.destroy();
      return;
    }
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
        acceptKey(key) +
        "\r\n\r\n",
    );
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => sockets.delete(socket));
  });
  const traffic = setInterval(() => {
    const payload = JSON.stringify({
      type: "new_order",
      order: {
        id: "live-" + Date.now(),
        sale_number: "1",
        items: [],
        total: 1000,
        status: "pending",
        created_at: new Date().toISOString(),
      },
    });
    const body = Buffer.from(payload);
    const frame = encodeFrame(payload);
    for (const socket of sockets) {
      socket.write(frame);
      stats.wsBytes += frame.length;
    }
  }, 15000);
  const drop = setInterval(() => {
    for (const socket of sockets) socket.end();
    sockets.clear();
    rejectUntil = Date.now() + 45000;
    stats.closes += 1;
  }, 120000);
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () =>
      resolve({
        server,
        stats,
        stop() {
          clearInterval(traffic);
          clearInterval(drop);
          server.close();
        },
      }),
    );
  });
}

async function openBusiness(page, url) {
  await page.goto(url);
  await page.evaluate(async () => {
    if (navigator.serviceWorker) await navigator.serviceWorker.ready;
  });
  await page.waitForTimeout(500);
  if (await page.getByPlaceholder("Nombre del negocio").count()) {
    await page.getByPlaceholder("Nombre del negocio").fill("Demo");
    await page.getByPlaceholder("SSB").fill("ABC");
    await page.locator("button[type=submit]").click();
    await page.waitForTimeout(500);
  }
}

async function pointKds(page, kdsUrl) {
  await page.evaluate(async (kdsUrl) => {
    const name = (await indexedDB.databases()).find((x) => x.name.startsWith("POS_DB")).name;
    const db = await new Promise((resolve, reject) => {
      const q = indexedDB.open(name);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
    const tx = db.transaction("app_settings", "readwrite");
    const settings = await new Promise((resolve, reject) => {
      const q = tx.objectStore("app_settings").get("default");
      q.onsuccess = () => resolve(q.result || {});
      q.onerror = () => reject(q.error);
    });
    tx.objectStore("app_settings").put({
      ...settings,
      id: "default",
      kds_mode: "server",
      kds_enabled: true,
      kds_url: kdsUrl,
      pos_layout_locked: true,
      updated_at: new Date().toISOString(),
    });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, kdsUrl);
}

async function measure(label, appUrl, kdsPort) {
  const kds = await startKds(kdsPort);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await openBusiness(page, appUrl);
    await pointKds(page, "http://127.0.0.1:" + kdsPort);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    const requests = new Map();
    let httpBytes = 0;
    let wsBytes = 0;
    let hits = 0;
    let upgrades = 0;
    cdp.on("Network.requestWillBeSent", (event) => {
      requests.set(event.requestId, event.request.url);
      if ((event.request.url || "").includes("127.0.0.1:" + kdsPort)) upgrades += event.request.url.startsWith("ws") ? 1 : 0;
    });
    cdp.on("Network.loadingFinished", (event) => {
      const url = requests.get(event.requestId) || "";
      if (!url.includes("127.0.0.1:" + kdsPort)) return;
      httpBytes += event.encodedDataLength || 0;
      hits += 1;
    });
    cdp.on("Network.webSocketFrameReceived", (event) => {
      wsBytes += event.response && event.response.payloadData
        ? Buffer.byteLength(event.response.payloadData)
        : 0;
    });
    await page.reload();
    await page.waitForTimeout(WINDOW_MS);
    return {
      label,
      windowMs: WINDOW_MS,
      cdpKdsBytes: httpBytes + wsBytes,
      cdpHttpBytes: httpBytes,
      cdpWsBytes: wsBytes,
      cdpKdsHits: hits,
      cdpWsRequests: upgrades,
      serverHttpBytes: kds.stats.httpBytes,
      serverWsBytes: kds.stats.wsBytes,
      serverRequests: kds.stats.requests,
      serverCloses: kds.stats.closes,
      serverUpgrades: kds.stats.upgrades,
      serverRejected: kds.stats.rejected,
    };
  } finally {
    await browser.close();
    kds.stop();
  }
}

(async () => {
  const [baseline, candidate] = await Promise.all([
    measure("baseline", BASELINE_APP, 18772),
    measure("candidate", CANDIDATE_APP, 18773),
  ]);
  console.log(JSON.stringify({ baseline, candidate }));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
