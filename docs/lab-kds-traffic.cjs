// Bytes de cocina con un KDS simulado activo. El apagado no acredita ahorro.
const { chromium } = require("playwright-core");
const http = require("http");

const BASE = process.env.SSB_URL || "http://127.0.0.1:18767/ssb/";
const WINDOW_MS = Number(process.env.SSB_KDS_WINDOW_MS || 15000);

function startKds() {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push({ method: req.method, url: req.url, at: Date.now() });
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.url === "/health") {
      res.writeHead(200);
      res.end("ok");
      return;
    }
    if (req.method === "GET" && req.url.startsWith("/api/orders")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("[]");
      return;
    }
    if (req.method === "POST" && req.url === "/api/orders") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "kds-traffic" }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
  return new Promise((resolve) => {
    server.listen(18771, "127.0.0.1", () => resolve({ server, hits }));
  });
}

(async () => {
  const kds = await startKds();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    let encoded = 0;
    cdp.on("Network.loadingFinished", (event) => {
      encoded += event.encodedDataLength || 0;
    });
    await page.goto(BASE);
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
    await page.evaluate(async () => {
      const name = (await indexedDB.databases()).find((x) =>
        x.name.startsWith("POS_DB"),
      ).name;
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
        kds_url: "http://127.0.0.1:18771",
        pos_layout_locked: false,
        updated_at: new Date().toISOString(),
      });
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    });
    encoded = 0;
    kds.hits.length = 0;
    await page.reload();
    await page.waitForTimeout(WINDOW_MS);
    console.log(
      JSON.stringify({
        label: process.env.SSB_LABEL || "build",
        windowMs: WINDOW_MS,
        encoded,
        hits: kds.hits.length,
        sample: kds.hits.slice(0, 8),
      }),
    );
  } finally {
    await browser.close();
    kds.server.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
