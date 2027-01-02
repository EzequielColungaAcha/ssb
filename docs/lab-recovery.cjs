// Migración real 11 → 12, venta posterior y lectura de número, stock, caja y cola.
const { chromium } = require("playwright-core");

const BASE = process.env.SSB_URL || "http://127.0.0.1:18767/ssb/";
const RECOVERY = process.env.SSB_RECOVERY || "http://127.0.0.1:18767/recovery/";
const DB_NAME = "POS_DB_lab_v11";
const FOREIGN = "POS_DB_foreign_lab";

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      timezoneId: "America/Argentina/Buenos_Aires",
    });
    const page = await context.newPage();
    page.on("pageerror", console.error);
    await page.goto(RECOVERY);
    await page.evaluate(
      async ({ dbName, foreign }) => {
        const stores = [
          "products",
          "sales",
          "sale_items",
          "cash_drawer",
          "cash_movements",
          "logo_config",
          "materia_prima",
          "product_materia_prima",
          "app_settings",
          "combos",
          "kds_orders",
          "price_history",
        ];
        await new Promise((resolve, reject) => {
          const request = indexedDB.open("POS_REGISTRY", 1);
          request.onupgradeneeded = () => {
            const registry = request.result;
            if (!registry.objectStoreNames.contains("businesses")) {
              registry.createObjectStore("businesses", { keyPath: "id" });
            }
            if (!registry.objectStoreNames.contains("meta")) {
              registry.createObjectStore("meta", { keyPath: "id" });
            }
          };
          request.onsuccess = () => {
            const registry = request.result;
            const tx = registry.transaction(["businesses", "meta"], "readwrite");
            const now = new Date().toISOString();
            tx.objectStore("businesses").put({
              id: "lab_v11",
              name: "Lab Once",
              acronym: "L11",
              dbName,
              created_at: now,
            });
            tx.objectStore("meta").put({ id: "active", business_id: "lab_v11" });
            tx.oncomplete = () => {
              registry.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
          request.onerror = () => reject(request.error);
        });

        await new Promise((resolve, reject) => {
          const request = indexedDB.open(dbName, 11);
          request.onupgradeneeded = () => {
            const opened = request.result;
            for (const store of stores) {
              if (!opened.objectStoreNames.contains(store)) {
                opened.createObjectStore(store, { keyPath: "id" });
              }
            }
            const sales = request.transaction.objectStore("sales");
            sales.createIndex("completed_at", "completed_at");
            sales.createIndex("sale_number", "sale_number", { unique: true });
            sales.createIndex("checkout_id", "checkout_id", { unique: true });
            const items = request.transaction.objectStore("sale_items");
            items.createIndex("sale_id", "sale_id");
            const drawer = request.transaction.objectStore("cash_drawer");
            drawer.createIndex("denomination", "denomination", { unique: true });
            const products = request.transaction.objectStore("products");
            products.createIndex("category", "category");
            products.createIndex("name", "name");
            const movements = request.transaction.objectStore("cash_movements");
            movements.createIndex("created_at", "created_at");
            movements.createIndex("sale_id", "sale_id");
            const materia = request.transaction.objectStore("materia_prima");
            materia.createIndex("name", "name");
            const links = request.transaction.objectStore("product_materia_prima");
            links.createIndex("product_id", "product_id");
            links.createIndex("materia_prima_id", "materia_prima_id");
            const combos = request.transaction.objectStore("combos");
            combos.createIndex("name", "name");
            combos.createIndex("active", "active");
            const kds = request.transaction.objectStore("kds_orders");
            kds.createIndex("status", "status");
            kds.createIndex("created_at", "created_at");
            kds.createIndex("sale_number", "sale_number");
            const history = request.transaction.objectStore("price_history");
            history.createIndex("entity_id", "entity_id");
            history.createIndex("entity_type", "entity_type");
          };
          request.onsuccess = () => {
            const opened = request.result;
            const tx = opened.transaction(
              ["products", "sales", "sale_items", "cash_drawer", "app_settings"],
              "readwrite",
            );
            const now = new Date().toISOString();
            tx.objectStore("products").put({
              id: "p0",
              name: "Prod 0",
              category: "bebidas",
              stock: 10,
              price: 100,
              production_cost: 10,
              uses_materia_prima: false,
              active: true,
              created_at: now,
              updated_at: now,
            });
            tx.objectStore("sales").put({
              id: "sale-1",
              sale_number: "1",
              total_amount: 100,
              payment_method: "unpaid",
              kds_sync: "pending",
              order_type: "pickup",
              checkout_id: "checkout-1",
              created_at: now,
              completed_at: now,
            });
            tx.objectStore("sale_items").put({
              id: "item-1",
              sale_id: "sale-1",
              product_id: "p0",
              product_name: "Prod 0",
              product_price: 100,
              production_cost: 10,
              quantity: 1,
              subtotal: 100,
              created_at: now,
            });
            tx.objectStore("cash_drawer").put({
              id: "bill-100",
              denomination: 100,
              quantity: 4,
              updated_at: now,
            });
            tx.objectStore("app_settings").put({
              id: "default",
              next_sale_number: 2,
              kds_mode: "off",
              pos_layout_locked: true,
              updated_at: now,
            });
            tx.oncomplete = () => {
              opened.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
          request.onerror = () => reject(request.error);
        });

        await new Promise((resolve, reject) => {
          const request = indexedDB.open(foreign, 11);
          request.onupgradeneeded = () => {
            request.result.createObjectStore("sales", { keyPath: "id" });
          };
          request.onsuccess = () => {
            request.result.close();
            resolve();
          };
          request.onerror = () => reject(request.error);
        });
      },
      { dbName: DB_NAME, foreign: FOREIGN },
    );

    await page.getByRole("button", { name: "Revisar bases locales" }).click();
    await page.waitForTimeout(500);
    const scan = await page.locator("#out").innerText();
    const versionsAfterScan = await page.evaluate(
      async ({ dbName, foreign }) => {
        const read = (name) =>
          new Promise((resolve, reject) => {
            const q = indexedDB.open(name);
            q.onsuccess = () => {
              const version = q.result.version;
              q.result.close();
              resolve(version);
            };
            q.onerror = () => reject(q.error);
          });
        return { business: await read(dbName), foreign: await read(foreign) };
      },
      { dbName: DB_NAME, foreign: FOREIGN },
    );

    await page.fill("#db-name", DB_NAME);
    await page.getByRole("button", { name: "Migrar base elegida a 12" }).click();
    await page.waitForTimeout(500);
    const migrated = await page.locator("#out").innerText();
    const foreignAfterMigrate = await page.evaluate(async (foreign) => {
      const db = await new Promise((resolve, reject) => {
        const q = indexedDB.open(foreign);
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      const version = db.version;
      db.close();
      return version;
    }, FOREIGN);

    await page.goto(BASE);
    await page.getByText("Prod 0", { exact: true }).first().waitFor({ timeout: 15000 });
    const expand = page.getByTitle("Expandir barra lateral");
    if (await expand.count()) await expand.click();
    await page.getByText("Prod 0", { exact: true }).first().click();
    await page.getByRole("button", { name: "Proceder al Pago" }).click();
    await page.getByRole("button", { name: "+$100" }).click();
    const checkoutScreen = await page.locator("body").innerText();
    await page.getByRole("button", { name: "Completar Venta" }).click();
    try {
      await page.getByRole("button", { name: "Proceder al Pago" }).waitFor({ timeout: 8000 });
    } catch (error) {
      console.error(checkoutScreen);
      console.error(await page.locator("body").innerText());
      throw error;
    }

    const after = await page.evaluate(async (dbName) => {
      const db = await new Promise((resolve, reject) => {
        const q = indexedDB.open(dbName);
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      const readAll = (store) =>
        new Promise((resolve, reject) => {
          const q = db.transaction(store).objectStore(store).getAll();
          q.onsuccess = () => resolve(q.result);
          q.onerror = () => reject(q.error);
        });
      const sales = await readAll("sales");
      const products = await readAll("products");
      const drawer = await readAll("cash_drawer");
      const settings = await new Promise((resolve, reject) => {
        const q = db.transaction("app_settings").objectStore("app_settings").get("default");
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      const version = db.version;
      const hasIndex = db
        .transaction("sales")
        .objectStore("sales")
        .indexNames.contains("kds_sync");
      db.close();
      return {
        version,
        hasIndex,
        sales: sales
          .map((sale) => ({
            number: sale.sale_number,
            sync: sale.kds_sync || null,
            total: sale.total_amount,
          }))
          .sort((a, b) => Number(a.number) - Number(b.number)),
        stock: products.find((product) => product.id === "p0")?.stock,
        cash: drawer.find((bill) => bill.denomination === 100)?.quantity,
        next: settings && settings.next_sale_number,
      };
    }, DB_NAME);

    const sw = await page.evaluate(async () => {
      const names = await caches.keys();
      const cache = await caches.open(names.find((name) => name.startsWith("ssb-pos-app-")));
      const shell = await cache.match("./index.html");
      const html = shell ? await shell.text() : "";
      return {
        caches: names,
        shellHasRoot: html.includes('id="root"'),
        shellHasApp: html.includes("Súper Smash Burger") || html.includes("/ssb/"),
      };
    });
    await page.goto(BASE.replace(/\/ssb\/$/, "/ssb/manifest.json"));
    await page.waitForTimeout(500);
    const swAfterOtherRoute = await page.evaluate(async () => {
      const names = await caches.keys();
      const cacheName = names.find((name) => name.startsWith("ssb-pos-app-"));
      if (!cacheName) return { cacheName: null };
      const cache = await caches.open(cacheName);
      const shell = await cache.match("./index.html");
      const html = shell ? await shell.text() : "";
      return {
        shellHasRoot: html.includes('id="root"'),
        shellLooksLikeRecovery: html.includes("Recuperación SSB"),
      };
    });

    console.log(
      JSON.stringify(
        {
          versionsAfterScan,
          foreignAfterMigrate,
          scan,
          migrated,
          after,
          sw,
          swAfterOtherRoute,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
