/** Ozon: подключение по ключу, склад, категории, выгрузка карточек, ошибки модерации, цены с наценкой и остатки */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { B, browser, closeDb, loginOwner, page, q } from "./helpers.mjs";

let b;
before(async () => (b = await browser()));
after(async () => {
  await b?.close();
  await closeDb();
});

const OZON = "http://127.0.0.1:4010/ozon";

async function product(name, slug, catName, price, stock, brand) {
  const [cat] = await q("select id from category where name = $1", [catName]);
  const [p] = await q(
    "insert into product (id, name, slug, category_id, price, visibility, preview_token, description, weight_grams, length_cm, width_cm, height_cm) values (gen_random_uuid()::text, $1, $2, $3, $4, 'PUBLISHED', gen_random_uuid()::text, $5, 650, 150, 8, 8) returning id",
    [name, slug, cat.id, price, `${name}: своё описание магазина.`],
  );
  const [v] = await q("insert into product_variant (id, product_id, name, stock, sku) values (gen_random_uuid()::text, $1, 'Основной', $2, $3) returning id", [p.id, stock, `OZ-${slug}`]);
  await q("insert into product_image (id, product_id, url, alt, sort_order) values (gen_random_uuid()::text, $1, '/images/kamui-1.jpg', '', 0)", [p.id]);
  if (brand) await q("insert into product_attribute (product_id, attribute_id, value) select $1, id, $2 from attribute where key = 'brand' on conflict do nothing", [p.id, brand]);
  return { id: p.id, variant: v.id };
}

test("Ozon: ключ → склад → категории → выгрузка → статус и ошибки → цены с наценкой и остатки", async () => {
  const cue = await product("Кий Ozon E2E", "kiy-ozon-e2e", "Кии", 2500000, 2, "");
  await product("Мел Ozon E2E", "mel-ozon-e2e", "Мел", 55000, 40, "Taom");

  const p = await page(b, { viewport: { width: 1300, height: 900 } });
  await loginOwner(p);
  await p.goto(`${B}/admin/catalog`);
  await p.click("a:has-text('Ozon')");
  await p.waitForSelector("h1:has-text('Ozon')");

  // Неверный ключ — понятная ошибка
  await p.getByLabel("Client-Id").fill("123456");
  await p.getByLabel("API-ключ").fill("wrong-key");
  await p.click("button:has-text('Сохранить и проверить')");
  await p.waitForSelector("text=Ozon не принял ключ");

  await p.getByLabel("API-ключ").fill("ozon-e2e-key");
  await p.getByLabel("Наценка для Ozon, %").fill("30");
  await p.click("button:has-text('Сохранить и проверить')");
  await p.waitForSelector("text=Ozon подключён. Складов: 1");
  const [cfg] = await q("select value from setting where key = 'ozon'");
  assert.doesNotMatch(JSON.stringify(cfg.value), /ozon-e2e-key/, "ключ в базе — только зашифрованным");
  assert.equal(cfg.value.keyTail, "-key");

  // Склад
  await p.click("button:has-text('Выбрать склад')");
  await p.click("button:has-text('Склад Абрамов FBS')");
  await p.waitForSelector("text=Склад: Склад Абрамов FBS");

  // Категории Ozon: загрузить и сопоставить
  await p.click("button:has-text('Загрузить категории Ozon')");
  await p.waitForSelector("text=Категории Ozon загружены: 2");
  for (const [ours, word, path] of [
    ["Кии", "кий", "Спорт и отдых › Бильярд › Кий для бильярда"],
    ["Мел", "мел", "Спорт и отдых › Бильярд › Мел для бильярда"],
  ]) {
    await p.getByLabel(`Категория Ozon для «${ours}»`).fill(word);
    await p.click(`button:has-text('${path}')`);
    await p.waitForSelector(`text=Категория Ozon: ${path}`);
  }

  // Выгрузка двух товаров; цена — с наценкой 30 %, вверх до 10 ₽
  const row = (name) => p.locator("table[data-ozon] tbody tr", { hasText: name });
  assert.match(await row("Кий Ozon E2E").textContent(), /25\s000\s₽\s→\s32\s500\s₽/);
  assert.match(await row("Мел Ozon E2E").textContent(), /550\s₽\s→\s720\s₽/);
  await p.getByLabel("Отметить «Кий Ozon E2E»").check();
  await p.getByLabel("Отметить «Мел Ozon E2E»").check();
  await p.click("button:has-text('Выгрузить на Ozon (2)')");
  await p.waitForSelector("text=Отправлено на Ozon: 2");
  const log = await (await fetch(`${OZON}/_log`)).json();
  const items = log.filter((x) => x.path === "/v3/product/import").flatMap((x) => x.body.items);
  const k = items.find((i) => i.offer_id === "OZ-kiy-ozon-e2e");
  const m = items.find((i) => i.offer_id === "OZ-mel-ozon-e2e");
  assert.equal(k.price, "32500");
  assert.equal(k.type_id, 970895123);
  assert.equal(k.description_category_id, 17028930);
  assert.equal(k.depth, 1500, "размеры — в миллиметрах");
  assert.equal(k.weight, 650);
  assert.match(k.images[0], /^https?:\/\/.+\/images\/kamui-1\.jpg$/, "фото — полной ссылкой");
  assert.deepEqual(k.attributes.find((a) => a.id === 85).values[0], { dictionary_value_id: 126745801, value: "Нет бренда" });
  assert.deepEqual(m.attributes.find((a) => a.id === 85).values[0], { dictionary_value_id: 5551, value: "Taom" }, "бренд из справочника Ozon");
  assert.match(m.attributes.find((a) => a.id === 4191).values[0].value, /своё описание магазина/);
  await p.waitForSelector("text=Ozon проверяет");

  // Проверка: кий на Ozon, мелу не хватает характеристики — видно, чего именно
  await p.click("button:has-text('Проверить статус')");
  await p.waitForSelector("text=На Ozon: 1, с ошибками: 1");
  await p.waitForSelector("text=Цвет товара: Заполните обязательную характеристику");
  assert.match(await row("Кий Ozon E2E").textContent(), /на Ozon/);

  // Цены и остатки — только для принятых; остаток со склада
  await q("update product_variant set stock = 1 where id = $1", [cue.variant]);
  await p.click("button:has-text('Обновить цены и остатки')");
  await p.waitForSelector("text=Цены обновлены: 1, остатки: 1");
  const log2 = await (await fetch(`${OZON}/_log`)).json();
  const st = log2.filter((x) => x.path === "/v2/products/stocks").at(-1).body.stocks;
  assert.deepEqual(st, [{ offer_id: "OZ-kiy-ozon-e2e", stock: 1, warehouse_id: 22000000001 }]);
  const pr = log2.filter((x) => x.path === "/v1/product/import/prices").at(-1).body.prices;
  assert.equal(pr[0].price, "32500");
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/ozon.png`, fullPage: true });
});
