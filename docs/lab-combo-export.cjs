// Apertura de combo y exportación web: cuenta get de products durante cada acción.
const { chromium } = require("playwright-core");

const BASE = process.env.SSB_URL || "http://127.0.0.1:18769/ssb/";

async function openBusiness(page) {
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
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await openBusiness(page);
    await page.evaluate(async () => {
      const name = (await indexedDB.databases()).find((x) => x.name.startsWith("POS_DB")).name;
      const db = await new Promise((resolve, reject) => {
        const q = indexedDB.open(name);
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      const tx = db.transaction(["products", "combos", "app_settings"], "readwrite");
      const now = new Date().toISOString();
      for (let i = 0; i < 3; i++) {
        tx.objectStore("products").put({
          id: "p" + i,
          name: "Prod " + i,
          category: "bebidas",
          stock: 20,
          price: 1000,
          production_cost: 400,
          uses_materia_prima: false,
          active: true,
          created_at: now,
          updated_at: now,
        });
      }
      tx.objectStore("combos").put({
        id: "combo-1",
        name: "Combo Lab",
        active: true,
        price_type: "calculated",
        slots: [0, 1, 2].map((i) => ({
          id: "slot-" + i,
          name: "Opción " + i,
          product_ids: ["p" + i],
          default_product_id: "p" + i,
          quantity: 1,
        })),
        created_at: now,
        updated_at: now,
      });
      tx.objectStore("app_settings").put({
        id: "default",
        next_sale_number: 1,
        kds_mode: "off",
        hide_combos: false,
        pos_layout_locked: true,
        updated_at: now,
      });
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    });
    await page.reload();
    await page.getByText("Lab", { exact: true }).first().waitFor({ timeout: 15000 });
    await page.evaluate(() => {
      window.__productGets = 0;
      const original = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (query) {
        if (this.name === "products") window.__productGets += 1;
        return original.call(this, query);
      };
    });
    const beforeCombo = await page.evaluate(() => window.__productGets);
    await page.getByText("Lab", { exact: true }).first().click();
    await page.getByText("Opción 0").first().waitFor({ timeout: 5000 });
    const afterCombo = await page.evaluate(() => window.__productGets);
    await page.locator("div.fixed.inset-0 button").first().click();
    await page.locator("div.fixed.inset-0").waitFor({ state: "hidden", timeout: 5000 });

    const expand = page.getByTitle("Expandir barra lateral");
    if (await expand.count()) await expand.click();
    await page.getByText("Productos", { exact: true }).click();
    await page.getByRole("button", { name: "Exportar Web" }).waitFor();
    const beforeExport = await page.evaluate(() => window.__productGets);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Exportar Web" }).click();
    await download;
    const afterExport = await page.evaluate(() => window.__productGets);
    console.log(
      JSON.stringify({
        comboGets: afterCombo - beforeCombo,
        exportGets: afterExport - beforeExport,
      }),
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
