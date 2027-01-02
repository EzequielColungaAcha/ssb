// Dos pestañas, primer envío demorado, sin reintento manual.
const { chromium } = require("playwright-core");
const http = require("http");

const BASE = process.env.SSB_URL || "http://127.0.0.1:18769/ssb/";

function startKds(delayMs) {
  const orders = [];
  let posts = 0;
  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "GET" && req.url.startsWith("/api/orders")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ orders: [] }));
      return;
    }
    if (req.method === "POST" && req.url === "/api/orders") {
      posts += 1;
      const current = posts;
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const finish = () => {
          const id = "drain-" + current;
          orders.push({ id, body });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ id }));
        };
        if (current === 1) setTimeout(finish, delayMs);
        else finish();
      });
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
  return new Promise((resolve) => {
    server.listen(18775, "127.0.0.1", () =>
      resolve({
        server,
        orders,
        posts: () => posts,
      }),
    );
  });
}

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

async function seed(page) {
  await page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((x) => x.name.startsWith("POS_DB")).name;
    const db = await new Promise((resolve, reject) => {
      const q = indexedDB.open(name);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
    const tx = db.transaction(["products", "app_settings"], "readwrite");
    const now = new Date().toISOString();
    for (let i = 0; i < 2; i++) {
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
    tx.objectStore("app_settings").put({
      id: "default",
      next_sale_number: 1,
      kds_mode: "server",
      kds_url: "http://127.0.0.1:18775",
      pos_layout_locked: true,
      updated_at: now,
    });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
}

async function readSales(page) {
  return page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((x) => x.name.startsWith("POS_DB")).name;
    const db = await new Promise((resolve, reject) => {
      const q = indexedDB.open(name);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
    const sales = await new Promise((resolve, reject) => {
      const q = db.transaction("sales").objectStore("sales").getAll();
      q.onsuccess = () => resolve(q.result || []);
      q.onerror = () => reject(q.error);
    });
    db.close();
    return sales.map((sale) => ({
      number: sale.sale_number,
      sync: sale.kds_sync,
      order: sale.kds_order_id,
    }));
  });
}

async function sendUnpaid(page, product) {
  await page.getByText(product, { exact: true }).first().click();
  await page.getByRole("button", { name: "Proceder al Pago" }).click();
  await page.getByRole("button", { name: "Enviar Sin Pago" }).click();
}

(async () => {
  const kds = await startKds(2500);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    await openBusiness(page);
    await seed(page);
    await page.reload();
    await page.getByText("Prod 0", { exact: true }).first().waitFor();
    const other = await context.newPage();
    await other.goto(BASE);
    await other.getByText("Prod 0", { exact: true }).first().waitFor();

    await Promise.all([sendUnpaid(page, "Prod 0"), sendUnpaid(other, "Prod 1")]);
    const deadline = Date.now() + 20000;
    let sales = [];
    while (Date.now() < deadline) {
      sales = await readSales(page);
      if (sales.length === 2 && sales.every((sale) => sale.sync === "synced")) break;
      await page.waitForTimeout(250);
    }
    const twoSales = {
      posts: kds.posts(),
      orders: kds.orders.length,
      sales,
    };

    const beforeSame = kds.posts();
    await sendUnpaid(page, "Prod 0");
    await other.reload();
    await other.getByText("Prod 0", { exact: true }).first().waitFor();
    const sameDeadline = Date.now() + 15000;
    let sameSales = [];
    while (Date.now() < sameDeadline) {
      sameSales = await readSales(page);
      if (sameSales.length === 3 && sameSales.every((sale) => sale.sync === "synced")) break;
      await page.waitForTimeout(250);
    }
    console.log(
      JSON.stringify({
        twoSales,
        sameSale: {
          extraPosts: kds.posts() - beforeSame,
          sales: sameSales,
        },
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
