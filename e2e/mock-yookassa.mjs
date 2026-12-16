/**
 * ЮKassa для автотестов: создаёт «платёж» и сразу отдаёт ссылку оплаты. Настоящих денег и запросов нет.
 * node e2e/mock-yookassa.mjs [порт=4010]  → YOOKASSA_API_URL=http://127.0.0.1:4010/v3
 */
import http from "node:http";
import { randomUUID } from "node:crypto";

const port = Number(process.argv[2] ?? 4010);
const payments = new Map();
const ozonLog = [];
const ozonTasks = new Map();
http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      if (req.method === "POST" && /\/payments$/.test(req.url)) {
        const p = JSON.parse(body || "{}");
        const id = randomUUID();
        const pay = { id, status: "pending", paid: false, amount: p.amount, metadata: p.metadata ?? {}, created_at: new Date().toISOString(), confirmation: { type: "redirect", confirmation_url: `http://127.0.0.1:${port}/pay/${id}` } };
        payments.set(id, pay);
        return send(200, pay);
      }
      // Сайт поставщика (как fortu.ru): поиск по названию, переход по коду, карточка с характеристиками
      if (req.url.startsWith("/fortu/")) {
        const html = (code, text, headers = {}) => (res.writeHead(code, { "Content-Type": "text/html; charset=utf-8", ...headers }), res.end(text));
        const card = (title, code, rrp, specs) =>
          `<html><body><a href="/product-image/aa/${code}/main.jpg" data-old-href="x" class="pirobox_gal1 zoom-image" title="${title}"><img src="/x.jpg"/></a>` +
          `<ul><li><a href="/product-image/aa/${code}/two.jpg" class="pirobox_gal1" title="фото 2"><img src="/y.jpg"/></a></li></ul>` +
          `<div class="product-name">\n<h1>${title}</h1></div>Код товара: <span class="product_code_by_font">${code}</span>` +
          `<h3>Рекомендованная розничная цена: <div style="display:inline;">${rrp}</div> <span class="rub">&#8381;</span></h3><div class="key-propertys">` +
          specs.map(([n, v]) => `<div class="key-propertys-row"><span class="key-propertys-name">${n}</span>\n<span class="key-propertys-value">${v}</span></div>`).join("") +
          `</div><h2 class="p_h2">Подробное описание</h2><div class="clear_styles">ЧУЖОЙ ТЕКСТ ПОСТАВЩИКА — копировать нельзя</div></body></html>`;
        const tile = (path, title) => `<a href="${path}" title="${title}" class="product-image" style="display: block;"><img src="/x.jpg" /></a>`;
        const path = decodeURIComponent(req.url.slice("/fortu".length));
        if (path === "/product/mel_e2e")
          return html(200, card("Мел тестовый E2E 1шт.", "00777", "550", [["Бренд", "Taom (Финляндия)"], ["Страна производства", "Финляндия"], ["Цвет", "Green (зеленый)"], ["Вес брутто", "45 г"], ["Упаковка", "коробка картонная"], ["Особенность", "не пачкает сукно"], ["Форма", "круглая"]]));
        if (path === "/product/kiy_e2e")
          return html(200, card("Кий Fortuna Тест 2PC Пирамида", "12345", "30 000", [["Длина", "160 см"], ["Вес кия", "700 г"], ["Кол-во частей", "2РС (2-х составной)"], ["Материал шафта", "канадский клен"], ["Тип игры", "пирамида"]]));
        // Фото товара: маленькая настоящая картинка
        if (path.startsWith("/product-image/")) {
          res.writeHead(200, { "Content-Type": "image/png" });
          return res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMElEQVR4nO3NQQkAAAgEsAtmTjMZyxKCn8H+y3S9iFgsFovFYrFYLBaLxWKxWHxnAavAAxcOI1nQAAAAAElFTkSuQmCC", "base64"));
        }
        // Одна модель в двух жёсткостях — у поставщика это две карточки
        const tip = (h, code, rrp) => card(`Наклейка для кия Тест Black ø14мм ${h} 1шт.`, code, rrp, [["Диаметр", "14 мм"], ["Жесткость", h === "Soft" ? "S (soft) - мягкая" : "H (hard) - жесткая"], ["Количество слоев", "8"], ["Бренд", "Тест (Япония)"], ["Страна производства", "Япония"]]);
        if (path === "/product/tip_soft") return html(200, tip("Soft", "20001", "1 500"));
        if (path === "/product/tip_hard") return html(200, tip("Hard", "20002", "1 700"));
        if (path === "/search/Тест Black") return html(200, `<div class="products-found">${tile("/product/tip_soft", "Наклейка для кия Тест Black ø14мм Soft 1шт.")}${tile("/product/tip_hard", "Наклейка для кия Тест Black ø14мм Hard 1шт.")}</div>`);
        // Карта сайта: что есть у поставщика (для «Новинок»)
        if (path === "/sitemap.xml") {
          res.writeHead(200, { "Content-Type": "application/xml" });
          return res.end(`<urlset>${["mel_e2e", "kiy_e2e", "tip_soft", "tip_hard"].map((x) => `<url><loc>http://fortu.ru/product/${x}</loc></url>`).join("")}<url><loc>http://fortu.ru/o_kompanii/</loc></url></urlset>`);
        }
        if (path === "/search/12345") return html(302, "", { Location: "http://fortu.ru/product/kiy_e2e" });
        if (path === "/search/Мел тестовый E2E") return html(200, `<div class="products-found">${tile("/product/mel_other", "Мел другой Blue 12шт.")}${tile("/product/mel_e2e", "Мел тестовый E2E 1шт.")}</div>`);
        if (path.startsWith("/search/")) return html(200, "<div>По данному запросу ничего не найдено...</div>");
        return html(404, "404");
      }
      // Яндекс.Диск (как cloud-api.yandex.net): публичная папка с фото киев по номерам
      // Ozon Seller API: склады, категории, бренды, выгрузка карточек, проверка, цены и остатки.
      // GET /ozon/_log — что сайт присылал (для проверок в тестах)
      if (req.url.startsWith("/ozon/")) {
        const path = req.url.split("?")[0].slice("/ozon".length);
        if (path === "/_log") return send(200, ozonLog);
        if (req.headers["client-id"] !== "123456" || req.headers["api-key"] !== "ozon-e2e-key") return send(403, { code: 7, message: "Invalid Api-Key" });
        const b = JSON.parse(body || "{}");
        ozonLog.push({ path, body: b });
        if (path === "/v1/warehouse/list") return send(200, { result: [{ warehouse_id: 22000000001, name: "Склад Абрамов FBS", status: "created" }] });
        if (path === "/v1/description-category/tree")
          return send(200, {
            result: [
              {
                description_category_id: 1,
                category_name: "Спорт и отдых",
                disabled: false,
                children: [
                  {
                    description_category_id: 17028930,
                    category_name: "Бильярд",
                    disabled: false,
                    children: [
                      { type_id: 970895123, type_name: "Кий для бильярда", disabled: false, children: [] },
                      { type_id: 970895124, type_name: "Мел для бильярда", disabled: false, children: [] },
                    ],
                  },
                ],
              },
            ],
          });
        if (path === "/v1/description-category/attribute/values/search") return send(200, { result: b.value === "Taom" ? [{ id: 5551, value: "Taom" }] : [] });
        if (path === "/v3/product/import") {
          const task = 1000 + ozonTasks.size;
          ozonTasks.set(task, b.items);
          return send(200, { result: { task_id: task } });
        }
        if (path === "/v1/product/import/info") {
          const items = ozonTasks.get(Number(b.task_id)) ?? [];
          return send(200, {
            result: {
              items: items.map((it, i) =>
                /Мел/.test(it.name)
                  ? { offer_id: it.offer_id, product_id: 0, status: "failed", errors: [{ attribute_name: "Цвет товара", description: "Заполните обязательную характеристику", level: "error" }] }
                  : { offer_id: it.offer_id, product_id: 900000 + i, status: "imported", errors: [] },
              ),
              total: items.length,
            },
          });
        }
        if (path === "/v1/product/import/prices") return send(200, { result: b.prices.map((x) => ({ offer_id: x.offer_id, updated: true, errors: [] })) });
        if (path === "/v2/products/stocks") return send(200, { result: b.stocks.map((x) => ({ offer_id: x.offer_id, updated: true, errors: [] })) });
        return send(404, { message: "not found" });
      }
      if (req.url.startsWith("/yadisk/")) {
        const u = new URL(req.url, "http://x");
        const png = "iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMElEQVR4nO3NQQkAAAgEsAtmTjMZyxKCn8H+y3S9iFgsFovFYrFYLBaLxWKxWHxnAavAAxcOI1nQAAAAAElFTkSuQmCC";
        const f = (path, i) => ({ name: path.split("/").pop(), type: "file", path, md5: `md5-${path}`, size: 1000, mime_type: "image/jpeg", media_type: "image", i });
        const tree = {
          "/": [
            { name: "77 Longoni Ego", type: "dir", path: "/77 Longoni Ego" },
            { name: "Мел", type: "dir", path: "/Мел" },
            { name: "Аксессуары", type: "dir", path: "/Аксессуары" },
            f("/76.jpg"),
            f("/78.jpg"),
            f("/78 (2).jpg"),
            f("/без номера.jpg"),
            { name: "заметки.txt", type: "file", path: "/заметки.txt", md5: "t", size: 10, mime_type: "text/plain", media_type: "document" },
          ],
          "/77 Longoni Ego": [f("/77 Longoni Ego/a.jpg"), f("/77 Longoni Ego/b.jpg")],
          "/Мел": [f("/Мел/205 Мел Taom.jpg")],
          // Тот же номер 76, что у кия, — но это аксессуар: фото не должно уйти к кию
          "/Аксессуары": [f("/Аксессуары/76 Держатель мела.jpg")],
        };
        if (u.pathname === "/yadisk/file") {
          res.writeHead(200, { "Content-Type": "image/png" });
          return res.end(Buffer.from(png, "base64"));
        }
        if (u.searchParams.get("public_key") !== "https://disk.yandex.ru/d/e2eKii") return send(404, { error: "DiskNotFoundError" });
        const path = u.searchParams.get("path") || "/";
        if (u.pathname === "/yadisk/v1/disk/public/resources") {
          if (tree[path]) return send(200, { name: path === "/" ? "Кии E2E" : path.slice(1), type: "dir", path, _embedded: { items: tree[path], total: tree[path].length, limit: 500, offset: 0 } });
          const item = Object.values(tree).flat().find((x) => x.path === path);
          return item ? send(200, item) : send(404, { error: "DiskNotFoundError" });
        }
        if (u.pathname === "/yadisk/v1/disk/public/resources/download") return send(200, { href: `http://127.0.0.1:${port}/yadisk/file?p=${encodeURIComponent(path)}` });
        return send(404, {});
      }
      // Курсы ЦБ для счёта в валюте (как https://www.cbr.ru/scripts/XML_daily.asp)
      if (req.method === "GET" && req.url.startsWith("/cbr")) {
        res.writeHead(200, { "Content-Type": "application/xml" });
        return res.end(
          '<?xml version="1.0" encoding="windows-1251"?><ValCurs Date="10.11.2026" name="Foreign Currency Market">' +
            '<Valute ID="R01235"><NumCode>840</NumCode><CharCode>USD</CharCode><Nominal>1</Nominal><Name>Dollar</Name><Value>90,5000</Value></Valute>' +
            '<Valute ID="R01239"><NumCode>978</NumCode><CharCode>EUR</CharCode><Nominal>1</Nominal><Name>Euro</Name><Value>98,1000</Value></Valute>' +
            '<Valute ID="R01335"><NumCode>398</NumCode><CharCode>KZT</CharCode><Nominal>100</Nominal><Name>Tenge</Name><Value>18,5000</Value></Valute></ValCurs>',
        );
      }
      if (req.method === "GET" && /\/payments(\?|$)/.test(req.url)) return send(200, { type: "list", items: [...payments.values()].slice(-1) }); // сторож сайта
      const m = /\/payments\/([\w-]+)/.exec(req.url);
      if (req.method === "GET" && m) return payments.has(m[1]) ? send(200, payments.get(m[1])) : send(404, { type: "error", code: "not_found" });
      if (req.method === "GET" && req.url.startsWith("/pay/")) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end("<h1>Тестовая оплата ЮKassa</h1>");
      }
      send(404, { type: "error" });
    });
  })
  .listen(port, "127.0.0.1", () => console.log(`[yookassa] :${port}`));
