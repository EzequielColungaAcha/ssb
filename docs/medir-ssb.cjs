// Ejecutar en un perfil temporal de Chromium contra el build local de SSB.
const { chromium } = require("playwright-core");
(async () => {
  const b = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const p = await b.newPage({
      viewport: { width: 1280, height: 800 },
      timezoneId: "America/Argentina/Buenos_Aires",
    });
    p.on("pageerror", console.error);
    const wait = (ms) => p.waitForTimeout(ms);
    console.log("Chromium", b.version());
    await p.goto(process.env.SSB_URL || "http://127.0.0.1:18767/ssb/");
    await p.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await wait(600);
    await p.getByPlaceholder("Nombre del negocio").fill("Demo");
    await p.getByPlaceholder("SSB").fill("ABC");
    await p.locator("button[type=submit]").click();
    await wait(500);
    await p.addInitScript(() => {
      window.reads = {};
      window.gets = {};
      window.cursors = {};
      window.long = [];
      window.cardMutations = 0;
      window.posCommits = 0;
      window.cardCommits = 0;
      new PerformanceObserver((l) =>
        long.push(...l.getEntries().map((x) => Math.round(x.duration))),
      ).observe({ type: "longtask" });
      const bump = (bag, key) => {
        bag[key] = (bag[key] || 0) + 1;
      };
      for (const proto of [IDBIndex.prototype, IDBObjectStore.prototype]) {
        const origAll = proto.getAll;
        proto.getAll = function (...args) {
          const k =
            (this.objectStore?.name || this.name) + (args[0] ? " key" : "");
          bump(reads, k);
          return origAll.apply(this, args);
        };
        const origGet = proto.get;
        proto.get = function (...args) {
          bump(gets, this.objectStore?.name || this.name);
          return origGet.apply(this, args);
        };
        const origCursor = proto.openCursor;
        proto.openCursor = function (...args) {
          bump(cursors, this.objectStore?.name || this.name);
          return origCursor.apply(this, args);
        };
      }
      const watchCards = () => {
        const root = document.body;
        if (!root || root.dataset.ssbWatch) return;
        root.dataset.ssbWatch = "1";
        new MutationObserver((records) => {
          for (const record of records) {
            const node = record.target;
            if (!(node instanceof Element)) continue;
            if (node.closest("[data-ssb-card], .grid")) {
              window.cardMutations += 1;
            }
          }
        }).observe(root, { subtree: true, childList: true, characterData: true });
      };
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", watchCards);
      } else {
        watchCards();
      }
    });
    const c = await p.context().newCDPSession(p);
    await c.send("Network.enable");
    const net = { encoded: 0, cached: 0, requests: 0 };
    c.on("Network.loadingFinished", (event) => {
      net.encoded += event.encodedDataLength || 0;
      net.requests += 1;
    });
    c.on("Network.requestServedFromCache", () => {
      net.cached += 1;
    });
    for (const n of [30, 300]) {
      await c.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await p.evaluate(async (n) => {
        const name = (await indexedDB.databases()).find((x) =>
          x.name.startsWith("POS_DB"),
        ).name;
        const db = await new Promise((r) => {
          const q = indexedDB.open(name);
          q.onsuccess = () => r(q.result);
        });
        const tx = db.transaction(
          ["products", "sales", "sale_items", "app_settings", "cash_movements"],
          "readwrite",
        );
        const now = new Date().toISOString();
        for (let i = 0; i < n; i++)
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
        if (n === 30) {
          tx.objectStore("app_settings").put({
            id: "default",
            next_sale_number: 10001,
            kds_mode: "off",
            pos_layout_locked: false,
            updated_at: now,
          });
          for (let i = 1; i <= 10000; i++) {
            const t = new Date(Date.now() - i * 600000).toISOString();
            tx.objectStore("sales").put({
              id: "" + i,
              sale_number: "" + i,
              total_amount: 2000,
              payment_method: "cash",
              created_at: t,
              completed_at: t,
            });
            tx.objectStore("cash_movements").put({
              id: "" + i,
              sale_id: "" + i,
              movement_type: "sale",
              created_at: t,
              bills_in: { 1000: 2 },
            });
            for (let j = 0; j < 2; j++)
              tx.objectStore("sale_items").put({
                id: i + "-" + j,
                sale_id: "" + i,
                product_id: "p" + j,
                product_name: "Prod " + j,
                product_price: 1000,
                production_cost: 500,
                quantity: 1,
                subtotal: 1000,
                created_at: t,
              });
          }
        }
        await new Promise((r, fail) => {
          tx.oncomplete = r;
          tx.onabort = () => fail(tx.error);
        });
        db.close();
      }, n);
      await c.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await p.reload();
      await p
        .getByText("Prod 0", { exact: true })
        .first()
        .waitFor({ timeout: 10000 });
      await wait(1000);
      const stats = () =>
        p.evaluate(() => {
          const resources = performance.getEntriesByType("resource").map((entry) => ({
            name: entry.name,
            transferSize: entry.transferSize,
            encodedBodySize: entry.encodedBodySize,
          }));
          const transfer = resources.reduce((sum, row) => sum + (row.transferSize || 0), 0);
          const encoded = resources.reduce((sum, row) => sum + (row.encodedBodySize || 0), 0);
          const v = {
            nodes: document.querySelectorAll("*").length,
            reads,
            gets,
            cursors,
            long: long.slice(-10),
            cardMutations: window.cardMutations || 0,
            posCommits: window.posCommits || 0,
            cardCommits: window.cardCommits || 0,
            resourceTransfer: transfer,
            resourceEncoded: encoded,
            resources: resources.length,
          };
          window.reads = {};
          window.gets = {};
          window.cursors = {};
          window.long = [];
          window.cardMutations = 0;
          window.posCommits = 0;
          window.cardCommits = 0;
          return v;
        });
      console.log("pos", n, await stats());
      console.log(
        "Escritura (ms)",
        await p.evaluate(async () => {
          const x = document.querySelector('[placeholder="Ej: Juan"]'),
            a = [];
          for (const k of "abcdefghijkl") {
            await new Promise(requestAnimationFrame);
            const t = performance.now();
            Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              "value",
            ).set.call(x, x.value + k);
            x.dispatchEvent(new Event("input", { bubbles: true }));
            await new Promise(requestAnimationFrame);
            a.push(Math.round(performance.now() - t));
          }
          return a;
        }),
      );
      const afterType = await stats();
      console.log(afterType);
      console.log("bytes-red", { ...net });
      net.encoded = 0;
      net.cached = 0;
      net.requests = 0;
      // Comparar el mismo formato de día con y sin reutilización del formateador.
      if (n === 30) {
        console.log(
          "Formato de 10 000 fechas (ms)",
          await p.evaluate(() => {
            const dates = Array.from(
              { length: 10000 },
              (_, i) => new Date(Date.now() - i * 600000),
            );
            const opts = { month: "short", day: "numeric" };
            const t = performance.now(),
              labels = dates.map((x) => x.toLocaleDateString("es-AR", opts));
            const u = performance.now(),
              fmt = new Intl.DateTimeFormat("es-AR", opts);
            const cached = dates.map((x) => fmt.format(x)),
              v = performance.now();
            return [
              Math.round(u - t),
              Math.round(v - u),
              labels.every((x, i) => x === cached[i]),
            ];
          }),
        );
        await wait(300);
        await stats();
      }
      for (const i of [2, 5, 1, 3, 4, 6]) {
        await p.locator("nav button").nth(i).click();
        await wait(i === 5 ? 7500 : 1800);
        console.log(
          await p.locator("nav button").nth(i).getAttribute("aria-label"),
          await stats(),
        );
        if (i === 1) {
          await p
            .getByText("Historial de Movimientos", { exact: true })
            .click();
          await wait(2200);
          console.log("Movimientos", await stats());
        }
        console.log("bytes-red", { ...net });
        net.encoded = 0;
        net.cached = 0;
        net.requests = 0;
      }
    }
  } finally {
    await b.close();
  }
})();
