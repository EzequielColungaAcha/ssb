// Cobro real medido dentro de la página.
// Reloj: performance.now desde el evento click de Completar Venta.
// Hitos: complete de la transacción de venta, texto El carrito está vacío,
// Proceder al Pago deshabilitado y el cuadro siguiente.
// La venta única se comprueba fuera de la ventana. Sin sondeo de DB ni selectores masivos en el camino.
const { chromium } = require("playwright-core");
const http = require("http");

const BASE = process.env.SSB_URL || "http://127.0.0.1:18767/ssb/";
const REPS = Number(process.env.SSB_CHECKOUT_REPS || 11);

function percentile(sorted, p) {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index];
}

function summarize(times) {
  const sorted = [...times].sort((a, b) => a - b);
  return {
    times,
    median: sorted[Math.floor(sorted.length / 2)],
    p95: percentile(sorted, 0.95),
  };
}

async function openBusiness(page) {
  await page.goto(BASE);
  await page.evaluate(async () => {
    if (navigator.serviceWorker) await navigator.serviceWorker.ready;
  });
  await page.waitForTimeout(600);
  const nameField = page.getByPlaceholder("Nombre del negocio");
  if (await nameField.count()) {
    await nameField.fill("Demo");
    await page.getByPlaceholder("SSB").fill("ABC");
    await page.locator("button[type=submit]").click();
    await page.waitForTimeout(500);
  }
}

async function seed(page, n, kds) {
  await page.evaluate(
    async ({ n, kds }) => {
      const name = (await indexedDB.databases()).find((x) =>
        x.name.startsWith("POS_DB"),
      ).name;
      const db = await new Promise((resolve, reject) => {
        const q = indexedDB.open(name);
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      const tx = db.transaction(["products", "app_settings"], "readwrite");
      const now = new Date().toISOString();
      for (let i = 0; i < n; i++) {
        tx.objectStore("products").put({
          id: "p" + i,
          name: "Prod " + i,
          category: "bebidas",
          stock: 1000,
          price: 1000,
          production_cost: 500,
          uses_materia_prima: false,
          active: true,
          created_at: now,
          updated_at: now,
        });
      }
      tx.objectStore("app_settings").put({
        id: "default",
        next_sale_number: 1,
        kds_mode: kds ? "server" : "off",
        kds_url: kds || undefined,
        pos_layout_locked: true,
        updated_at: now,
      });
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    },
    { n, kds },
  );
}

async function salesCount(page) {
  return page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((x) =>
      x.name.startsWith("POS_DB"),
    ).name;
    const db = await new Promise((resolve, reject) => {
      const q = indexedDB.open(name);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
    const count = await new Promise((resolve, reject) => {
      const q = db.transaction("sales").objectStore("sales").count();
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
    db.close();
    return count;
  });
}

async function installClock(page) {
  await page.evaluate(() => {
    if (window.__ssbCheckoutInstalled) return;
    window.__ssbCheckoutInstalled = true;
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (storeNames, mode, options) {
      const tx = original.call(this, storeNames, mode, options);
      const names = typeof storeNames === "string" ? [storeNames] : Array.from(storeNames);
      if (mode === "readwrite" && names.includes("sales")) {
        tx.addEventListener("complete", () => {
          const state = window.__ssbCheckout;
          if (state && state.clickAt != null && state.txAt == null) {
            state.txAt = performance.now();
          }
        });
      }
      return tx;
    };
  });
}

async function prepareSale(page) {
  await page.getByText("Prod 0", { exact: true }).first().click();
  await page.getByRole("button", { name: "Proceder al Pago" }).click();
  await page.getByRole("button", { name: "Transferencia" }).click();
  await page.getByRole("button", { name: "Completar Venta" }).waitFor();
}

async function checkoutOnce(page) {
  const before = await salesCount(page);
  await installClock(page);
  const measured = await page.evaluate(() => {
    return new Promise((resolve, reject) => {
      const complete = [...document.getElementsByTagName("button")].find((node) =>
        (node.textContent || "").includes("Completar Venta"),
      );
      if (!complete) {
        reject(new Error("No está Completar Venta"));
        return;
      }
      const state = {
        clickAt: null,
        txAt: null,
        emptyAt: null,
        frameAt: null,
      };
      window.__ssbCheckout = state;
      const finish = () => {
        if (state.clickAt == null || state.txAt == null || state.emptyAt == null) return;
        const pay = [...document.getElementsByTagName("button")].find((node) =>
          (node.textContent || "").includes("Proceder al Pago"),
        );
        if (!pay || !pay.disabled) return;
        requestAnimationFrame(() => {
          state.frameAt = performance.now();
          observer.disconnect();
          resolve({
            clickToTx: state.txAt - state.clickAt,
            clickToEmpty: state.emptyAt - state.clickAt,
            clickToFrame: state.frameAt - state.clickAt,
            payDisabled: pay.disabled,
          });
        });
      };
      const observer = new MutationObserver(() => {
        if (state.clickAt == null || state.emptyAt != null) return;
        const empty = [...document.getElementsByTagName("div")].some(
          (node) => node.childNodes.length === 1 && node.textContent === "El carrito está vacío",
        );
        if (!empty) return;
        state.emptyAt = performance.now();
        finish();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      complete.addEventListener(
        "click",
        () => {
          state.clickAt = performance.now();
        },
        { once: true, capture: true },
      );
      complete.click();
      setTimeout(() => {
        observer.disconnect();
        reject(new Error("El cobro no llegó al carrito vacío"));
      }, 15000);
    });
  });
  const after = await salesCount(page);
  if (after !== before + 1) {
    throw new Error("La venta única no quedó confirmada fuera de la ventana");
  }
  if (!(measured.clickToTx >= 0) || !(measured.clickToEmpty >= measured.clickToTx) || !(measured.clickToFrame >= measured.clickToEmpty)) {
    throw new Error("Los hitos del cobro no quedaron en orden: " + JSON.stringify(measured));
  }
  return measured;
}

function startHungKds() {
  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(504);
        res.end();
      }
    }, 30000);
  });
  return new Promise((resolve) => {
    server.listen(18774, "127.0.0.1", () => resolve(server));
  });
}

(async () => {
  const label = process.env.SSB_LABEL || "build";
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    console.log("label", label, "url", BASE, "Chromium", browser.version());
    for (const n of [30, 300]) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
        timezoneId: "America/Argentina/Buenos_Aires",
      });
      page.on("pageerror", console.error);
      await openBusiness(page);
      await seed(page, n, null);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await page.reload();
      await page.getByText("Prod 0", { exact: true }).first().waitFor({ timeout: 15000 });
      await page.waitForTimeout(800);
      const frames = [];
      const txs = [];
      for (let i = 0; i < REPS; i++) {
        await prepareSale(page);
        const measured = await checkoutOnce(page);
        frames.push(Math.round(measured.clickToFrame));
        txs.push(Math.round(measured.clickToTx));
        await page.waitForTimeout(300);
      }
      console.log("checkout", n, {
        frame: summarize(frames),
        tx: summarize(txs),
      });
      await page.close();
    }

    const hung = await startHungKds();
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      timezoneId: "America/Argentina/Buenos_Aires",
    });
    await openBusiness(page);
    await seed(page, 30, "http://127.0.0.1:18774");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.reload();
    await page.getByText("Prod 0", { exact: true }).first().waitFor({ timeout: 15000 });
    try {
      await prepareSale(page);
      const first = await checkoutOnce(page);
      await prepareSale(page);
      const second = await checkoutOnce(page);
      console.log("kitchen-down", {
        firstFrame: Math.round(first.clickToFrame),
        secondFrame: Math.round(second.clickToFrame),
        firstUnder500: first.clickToFrame < 500,
        secondUnder500: second.clickToFrame < 500,
      });
    } catch (error) {
      console.log("kitchen-down", {
        failed: error instanceof Error ? error.message : String(error),
      });
    }
    await page.close();
    hung.close();
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
