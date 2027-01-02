// Pruebas de navegador de la revisión 1: reposo de caja, F1, F3, ajustes, cocina y recuperación.
const { chromium } = require("playwright-core");
const http = require("http");

const BASE = process.env.SSB_URL || "http://127.0.0.1:18769/ssb/";
const RECOVERY = process.env.SSB_RECOVERY || "http://127.0.0.1:18769/recovery/";

function startKds() {
  const orders = [];
  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "POST" && req.url === "/api/orders") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const id = "kds-" + (orders.length + 1);
        orders.push({ id, body });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id }));
      });
      return;
    }
    if (req.method === "PUT" && req.url.startsWith("/api/orders/")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
      return;
    }
    if (req.method === "GET" && req.url.startsWith("/api/orders")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("[]");
      return;
    }
    if (req.url === "/health") {
      res.writeHead(200);
      res.end("ok");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(18771, "127.0.0.1", () => resolve({ server, orders }));
  });
}

async function expandSidebar(page) {
  const expand = page.getByTitle("Expandir barra lateral");
  if (await expand.count()) await expand.click();
}

async function openBusiness(page) {
  await page.goto(BASE);
  await page.evaluate(async () => {
    if (navigator.serviceWorker) await navigator.serviceWorker.ready;
  });
  await page.waitForTimeout(500);
  const nameField = page.getByPlaceholder("Nombre del negocio");
  if (await nameField.count()) {
    await nameField.fill("Demo");
    await page.getByPlaceholder("SSB").fill("ABC");
    await page.locator("button[type=submit]").click();
    await page.waitForTimeout(500);
  }
}

async function withDb(page, fn) {
  return page.evaluate(fn);
}

async function seedPos(page, products) {
  await page.evaluate(async (products) => {
    const name = (await indexedDB.databases()).find((x) =>
      x.name.startsWith("POS_DB"),
    ).name;
    const db = await new Promise((resolve, reject) => {
      const q = indexedDB.open(name);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
    const tx = db.transaction(
      ["products", "app_settings", "cash_drawer"],
      "readwrite",
    );
    const now = new Date().toISOString();
    for (const product of products) {
      tx.objectStore("products").put({
        ...product,
        category: "bebidas",
        stock: 20,
        production_cost: 10,
        uses_materia_prima: false,
        active: true,
        created_at: now,
        updated_at: now,
      });
    }
    tx.objectStore("app_settings").put({
      id: "default",
      next_sale_number: 1,
      kds_mode: "off",
      pos_layout_locked: true,
      updated_at: now,
    });
    const drawer = tx.objectStore("cash_drawer");
    const existing = await new Promise((resolve, reject) => {
      const q = drawer.getAll();
      q.onsuccess = () => resolve(q.result || []);
      q.onerror = () => reject(q.error);
    });
    const wanted = new Map([
      [20, 3],
      [50, 1],
      [100, 2],
      [200, 1],
      [1000, 5],
    ]);
    for (const row of existing) {
      drawer.put({
        ...row,
        quantity: wanted.has(row.denomination) ? wanted.get(row.denomination) : 0,
        updated_at: now,
      });
      wanted.delete(row.denomination);
    }
    for (const [denomination, quantity] of wanted) {
      drawer.put({
        id: "bill-" + denomination,
        denomination,
        quantity,
        updated_at: now,
      });
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, products);
}

function latestSale(sales) {
  return [...sales].sort(
    (a, b) => Number(a.sale_number) - Number(b.sale_number),
  )[sales.length - 1];
}

function cashTotal(drawer) {
  return drawer.reduce(
    (sum, bill) => sum + bill.denomination * bill.quantity,
    0,
  );
}

async function readSales(page) {
  return page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((x) =>
      x.name.startsWith("POS_DB"),
    ).name;
    const db = await new Promise((resolve, reject) => {
      const q = indexedDB.open(name);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
    const sales = await new Promise((resolve, reject) => {
      const q = db.transaction("sales").objectStore("sales").getAll();
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
    const drawer = await new Promise((resolve, reject) => {
      const q = db.transaction("cash_drawer").objectStore("cash_drawer").getAll();
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
    db.close();
    return { sales, drawer };
  });
}

(async () => {
  const kds = await startKds();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const report = {};
  global.report = report;
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      timezoneId: "America/Argentina/Buenos_Aires",
    });
    const page = await context.newPage();
    page.on("pageerror", console.error);
    await openBusiness(page);
    await seedPos(page, [
      { id: "p0", name: "Prod 0", price: 100 },
      { id: "p1", name: "Prod 1", price: 100 },
      { id: "p40", name: "Prod 40", price: 40 },
    ]);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.reload();
    await page.getByText("Prod 0", { exact: true }).first().waitFor();
    await expandSidebar(page);

    await page.getByText("Prod 0", { exact: true }).first().click();
    await page.getByRole("button", { name: "Proceder al Pago" }).click();
    await page.getByRole("button", { name: "+$100" }).click();
    const idleExact = [];
    for (let i = 0; i < 4; i++) {
      idleExact.push(await page.evaluate(() => window.posCommits || 0));
      await page.waitForTimeout(300);
    }
    report.idleExact = idleExact;
    report.idleExactStable =
      idleExact[3] - idleExact[1] <= 2 && idleExact[1] === idleExact[2];
    console.log("idleExact", idleExact, report.idleExactStable);

    await page.getByRole("button", { name: "Completar Venta" }).click();
    await page.getByRole("button", { name: "Proceder al Pago" }).waitFor();

    await page.getByText("Prod 0", { exact: true }).first().click();
    await page.getByRole("button", { name: "Proceder al Pago" }).click();
    await page.getByRole("button", { name: "+$200" }).click();
    const idleChange = [];
    for (let i = 0; i < 4; i++) {
      idleChange.push(await page.evaluate(() => window.posCommits || 0));
      await page.waitForTimeout(300);
    }
    report.idleChange = idleChange;
    report.idleChangeStable =
      idleChange[3] - idleChange[1] <= 2 && idleChange[1] === idleChange[2];
    console.log("idleChange", idleChange, report.idleChangeStable);
    await page.getByRole("button", { name: "Completar Venta" }).click();
    await page.getByRole("button", { name: "Proceder al Pago" }).waitFor();

    const beforeF1 = await readSales(page);
    const cashBefore = cashTotal(beforeF1.drawer);
    await page.getByText("Prod 0", { exact: true }).first().click();
    await page.getByRole("button", { name: "Proceder al Pago" }).click();
    await page.getByRole("button", { name: "+$200" }).click();
    await page.getByText("Prod 1", { exact: true }).first().click();
    const complete = page.getByRole("button", { name: "Completar Venta" });
    report.f1DisabledAfterCartChange = await complete.isDisabled();
    report.f1Screen = await page.locator("body").innerText();
    if (!(await complete.isDisabled())) {
      await complete.click();
      await page.getByRole("button", { name: "Proceder al Pago" }).waitFor();
    }
    const afterF1 = await readSales(page);
    const last = latestSale(afterF1.sales);
    const cashAfter = cashTotal(afterF1.drawer);
    report.f1 = {
      sales: afterF1.sales.length,
      last,
      cashBefore,
      cashAfter,
      reconciled:
        last.total_amount === 200 &&
        last.cash_received === 200 &&
        last.change_given === 0 &&
        !last.bills_change?.["100"] &&
        cashAfter === cashBefore + 200,
    };

    await page.getByText("Prod 40", { exact: true }).first().click();
    await page.getByRole("button", { name: "Proceder al Pago" }).click();
    await page.getByRole("button", { name: "+$100" }).click();
    report.f3Enabled = !(await page
      .getByRole("button", { name: "Completar Venta" })
      .isDisabled());
    report.f3ChangeText = await page.getByText("Entregar cambio:").locator("..").innerText();
    await page.getByRole("button", { name: "Completar Venta" }).click();
    await page.getByRole("button", { name: "Proceder al Pago" }).waitFor();
    const afterF3 = await readSales(page);
    report.f3Sale = latestSale(afterF3.sales);
    report.f3Reconciled =
      report.f3Sale.total_amount === 40 &&
      report.f3Sale.cash_received === 100 &&
      report.f3Sale.change_given === 60 &&
      report.f3Sale.bills_change?.["20"] === 3;

    const beforeUnpaid = await readSales(page);
    const cashBeforeSettle = cashTotal(beforeUnpaid.drawer);
    await page.getByText("Prod 0", { exact: true }).first().click();
    await page.getByRole("button", { name: "Proceder al Pago" }).click();
    await page.getByRole("button", { name: "Enviar Sin Pago" }).click();
    await page.getByRole("button", { name: "Proceder al Pago" }).waitFor();
    await expandSidebar(page);
    await page.getByText("Historial de Ventas", { exact: true }).click();
    await page.getByText("#5", { exact: true }).click();
    await page.getByRole("button", { name: "$100", exact: true }).click();
    report.historyBeforeMark = await page.locator("body").innerText();
    await page.getByRole("button", { name: "Confirmar Pago" }).click();
    await page.getByText("¡Pago registrado correctamente!").waitFor();
    const afterSettle = await readSales(page);
    const settled = latestSale(afterSettle.sales);
    report.historySettle = {
      payment: settled.payment_method,
      cashReceived: settled.cash_received,
      cashBefore: cashBeforeSettle,
      cashAfter: cashTotal(afterSettle.drawer),
    };
    await page.getByText("Caja", { exact: true }).click();
    await page.waitForTimeout(600);
    report.cashViewAfterSettle = await page.locator("main").innerText();
    await page.getByText("Punto de Venta", { exact: true }).click();

    await expandSidebar(page);
    await page.getByText("Configuración", { exact: true }).click();
    await page.locator("#delivery-charge").fill("250");
    await page.getByRole("button", { name: "Servidor" }).click();
    await page.locator("#kds-url").fill("http://127.0.0.1:18771");
    await page.getByText("Punto de Venta", { exact: true }).click();
    await page.waitForTimeout(800);
    await page.getByText("Prod 0", { exact: true }).first().click();
    await page.getByRole("button", { name: "Delivery" }).click();
    report.feeAfterImmediateExit = await page.locator("body").innerText();
    report.feeAppliedImmediately = report.feeAfterImmediateExit.includes("$250");

    await page.getByText("Configuración", { exact: true }).click();
    await page.locator("#delivery-charge").fill("275");
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(600);
    report.feeAfterPause = await page.evaluate(async () => {
      const name = (await indexedDB.databases()).find((x) =>
        x.name.startsWith("POS_DB"),
      ).name;
      const db = await new Promise((resolve, reject) => {
        const q = indexedDB.open(name);
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      const settings = await new Promise((resolve, reject) => {
        const q = db.transaction("app_settings").objectStore("app_settings").get("default");
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      db.close();
      return settings.delivery_charge;
    });

    const page2 = await context.newPage();
    await page2.goto(BASE);
    await page2.waitForTimeout(800);
    await expandSidebar(page2);
    await page2.getByText("Configuración", { exact: true }).click();
    await page2.locator("#delivery-charge").fill("300");
    await page2.waitForTimeout(800);
    await page.getByText("Punto de Venta", { exact: true }).click();
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(400);
    await page.getByText("Prod 0", { exact: true }).first().click();
    await page.getByRole("button", { name: "Delivery" }).click();
    report.crossTabScreen = await page.locator("body").innerText();
    report.crossTabFeeVisible = report.crossTabScreen.includes("$300");
    report.crossTabFee = await page.evaluate(async () => {
      const name = (await indexedDB.databases()).find((x) =>
        x.name.startsWith("POS_DB"),
      ).name;
      const db = await new Promise((resolve, reject) => {
        const q = indexedDB.open(name);
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      const settings = await new Promise((resolve, reject) => {
        const q = db.transaction("app_settings").objectStore("app_settings").get("default");
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      db.close();
      return settings;
    });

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
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      tx.objectStore("app_settings").put({
        ...settings,
        kds_mode: "server",
        kds_url: "http://127.0.0.1:18771",
      });
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    });
    await page.reload();
    await page.getByText("Prod 0", { exact: true }).first().waitFor();
    await expandSidebar(page);
    const other = await context.newPage();
    await other.goto(BASE);
    await other.getByText("Prod 0", { exact: true }).first().waitFor();
    await page.getByText("Prod 0", { exact: true }).first().click();
    await page.getByRole("button", { name: "Proceder al Pago" }).click();
    await other.getByText("Prod 1", { exact: true }).first().click();
    await other.getByRole("button", { name: "Proceder al Pago" }).click();
    await Promise.all([
      page.getByRole("button", { name: "Enviar Sin Pago" }).click(),
      other.getByRole("button", { name: "Enviar Sin Pago" }).click(),
    ]);
    const kdsDeadline = Date.now() + 8000;
    while (Date.now() < kdsDeadline && kds.orders.length < 2) {
      await page.waitForTimeout(200);
    }
    report.kdsOrders = kds.orders.length;
    report.kdsSales = (await readSales(page)).sales
      .filter((sale) => sale.kds_sync)
      .map((sale) => ({
        number: sale.sale_number,
        sync: sale.kds_sync,
        order: sale.kds_order_id,
      }));

    await new Promise((resolve) => kds.server.close(resolve));
    await page.getByText("Prod 0", { exact: true }).first().click();
    await page.getByRole("button", { name: "Proceder al Pago" }).click();
    await page.getByRole("button", { name: "Enviar Sin Pago" }).click();
    await page.waitForTimeout(1200);
    const afterCrash = (await readSales(page)).sales.find(
      (sale) => sale.kds_sync === "uncertain" || sale.kds_sync === "pending",
    );
    report.crashSale = afterCrash && {
      number: afterCrash.sale_number,
      sync: afterCrash.kds_sync,
      started: afterCrash.kds_post_started,
    };
    report.crashVisible = (await page.locator("body").innerText()).includes(
      "incierto",
    );

    const restarted = await startKds();
    await page.reload();
    await page.getByText("Prod 0", { exact: true }).first().waitFor();
    await page.waitForTimeout(1500);
    report.ordersAfterRestart = restarted.orders.length;
    report.uncertainAfterRestart = (await readSales(page)).sales
      .filter((sale) => sale.kds_sync === "uncertain")
      .map((sale) => sale.sale_number);
    await new Promise((resolve) => restarted.server.close(resolve));

    const failing = http.createServer((req, res) => {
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
        res.end("[]");
        return;
      }
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end("{}");
    });
    await new Promise((resolve) => failing.listen(18771, "127.0.0.1", resolve));
    await page.reload();
    await page.getByText("Prod 0", { exact: true }).first().waitFor();
    await expandSidebar(page);
    await page.getByText("Historial de Ventas", { exact: true }).click();
    await page.getByText("#6", { exact: true }).click();
    const attempts = [];
    for (let i = 0; i < 6; i++) {
      await page.getByRole("button", { name: "Enviar a KDS" }).click();
      await page.waitForTimeout(i === 0 ? 800 : 4500);
      const sale = (await readSales(page)).sales.find((row) => row.sale_number === "6");
      attempts.push({
        sync: sale.kds_sync,
        count: sale.kds_attempt_count || 0,
      });
    }
    report.exhaustion = attempts;
    failing.close();

    await page.close();
    await other.close();
    await page2.close();
    await context.close();
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
    kds.server.close();
  }
})().catch((error) => {
  console.error(JSON.stringify(global.report || {}, null, 2));
  console.error(error);
  process.exit(1);
});
