// Instalación completa del build diario: CDP incluye el worker.
// Segunda visita, copia inmutable, copia grande y arranque sin red.
const { chromium } = require("playwright-core");

const BASE = process.env.SSB_URL || "http://127.0.0.1:18767/ssb/";

async function collect(page, action) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  const requests = new Map();
  let encoded = 0;
  const urls = [];
  cdp.on("Network.requestWillBeSent", (event) => {
    requests.set(event.requestId, event.request.url);
  });
  cdp.on("Network.loadingFinished", (event) => {
    encoded += event.encodedDataLength || 0;
    urls.push({
      url: requests.get(event.requestId) || "",
      bytes: event.encodedDataLength || 0,
    });
  });
  await action();
  await page.waitForTimeout(1500);
  await cdp.detach();
  return { encoded, urls };
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const first = await collect(page, async () => {
      await page.goto(BASE);
      await page.evaluate(async () => {
        if (navigator.serviceWorker) await navigator.serviceWorker.ready;
      });
    });
    const workerHits = first.urls.filter((row) => row.url.includes("sw.js") || row.url.includes("/assets/"));
    const second = await collect(page, async () => {
      await page.reload();
      await page.waitForTimeout(800);
    });

    const reuse = await page.evaluate(async () => {
      const keys = await caches.keys();
      const current = keys.find((name) => name.startsWith("ssb-pos-app-"));
      if (!current) return { copied: false };
      const cache = await caches.open(current);
      const requests = await cache.keys();
      const asset = requests.find((request) => request.url.includes("/assets/") && request.url.endsWith(".js"));
      if (!asset) return { copied: false };
      const old = await caches.open("ssb-pos-app-v0-lab");
      const response = await cache.match(asset);
      await old.put(asset, response.clone());
      await caches.delete(current);
      return { copied: true, asset: asset.url, current };
    });
    const reuseLoad = await collect(page, async () => {
      await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) await registration.unregister();
      });
      await page.goto(BASE);
      await page.evaluate(async () => {
        if (navigator.serviceWorker) await navigator.serviceWorker.ready;
      });
    });
    const reusedAsset = reuse.asset
      ? reuseLoad.urls.find((row) => row.url === reuse.asset)
      : null;
    const reusedFromCache = Boolean(reuse.asset) && !reusedAsset;

    if (await page.getByPlaceholder("Nombre del negocio").count()) {
      await page.getByPlaceholder("Nombre del negocio").fill("Demo");
      await page.getByPlaceholder("SSB").fill("ABC");
      await page.locator("button[type=submit]").click();
      await page.waitForTimeout(500);
    }
    const copy = await page.evaluate(async () => {
      const name = (await indexedDB.databases()).find((x) => x.name.startsWith("POS_DB")).name;
      const db = await new Promise((resolve, reject) => {
        const q = indexedDB.open(name);
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      const tx = db.transaction(["sales", "sale_items"], "readwrite");
      const now = Date.now();
      for (let i = 1; i <= 10000; i++) {
        const at = new Date(now - i * 1000).toISOString();
        tx.objectStore("sales").put({
          id: "sale-" + i,
          sale_number: String(i),
          total_amount: 100,
          payment_method: "online",
          completed_at: at,
          created_at: at,
        });
        tx.objectStore("sale_items").put({
          id: "line-" + i,
          sale_id: "sale-" + i,
          product_id: "p0",
          product_name: "Prod",
          product_price: 100,
          production_cost: 40,
          quantity: 1,
          subtotal: 100,
          created_at: at,
        });
      }
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
      return true;
    });
    const expand = page.getByTitle("Expandir barra lateral");
    if (await expand.count()) await expand.click();
    await page.getByText("Configuración", { exact: true }).click();
    const downloadPromise = page.waitForEvent("download", { timeout: 60000 });
    await page.getByRole("button", { name: "Exportar Datos" }).click();
    const download = await downloadPromise;
    const exportPath = await download.path();

    await context.setOffline(true);
    await page.goto(BASE);
    await page.waitForTimeout(1500);
    const offlineText = await page.locator("body").innerText();
    console.log(
      JSON.stringify({
        label: process.env.SSB_LABEL || "build",
        installEncoded: first.encoded,
        installResources: first.urls.length,
        workerAndAssets: workerHits.length,
        secondEncoded: second.encoded,
        reuse,
        reusedAssetBytes: reusedAsset ? reusedAsset.bytes : null,
        reusedFromCache,
        largeCopy: copy,
        exportPath: Boolean(exportPath),
        offlineHasPos:
          offlineText.includes("POS") ||
          offlineText.includes("Prod") ||
          offlineText.includes("carrito") ||
          offlineText.includes("Smash") ||
          offlineText.includes("Punto de Venta"),
        offlineSnippet: offlineText.slice(0, 180),
      }),
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
