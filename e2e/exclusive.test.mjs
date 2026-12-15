/** Эксклюзивный кий (штучный, ручной работы): своё оформление страницы и карточки в каталоге */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { B, browser, closeDb, loginOwner, page, q } from "./helpers.mjs";
import { E2E } from "./data.mjs";

let b;
before(async () => (b = await browser()));
after(async () => {
  await b?.close();
  await closeDb();
});

test("эксклюзивный кий: надпись «Эксклюзив · №», печать «Единственный экземпляр», преимущества; в каталоге — значок", async () => {
  const [cat] = await q("select id, slug from category where name = 'Кии'");
  assert.ok(cat, "категория «Кии» есть");
  await q("update category set visibility = 'PUBLISHED' where id = $1", [cat.id]);
  const [prod] = await q(
    "insert into product (id, name, slug, category_id, price, old_price, visibility, preview_token, is_unique, number, weight_grams) values (gen_random_uuid()::text, 'Кий от мастерской «Abramov»', 'kiy-ex-e2e', $1, 3500000, 3900000, 'PUBLISHED', gen_random_uuid()::text, true, '07', 1500) returning id",
    [cat.id],
  );
  await q("insert into product_variant (id, product_id, name, stock) values (gen_random_uuid()::text, $1, 'Основной', 1)", [prod.id]);
  await q("insert into product_image (id, product_id, url, alt, sort_order) values (gen_random_uuid()::text, $1, '/images/kamui-1.jpg', '', 0), (gen_random_uuid()::text, $1, '/images/kamui-2.jpg', '', 1)", [prod.id]);
  for (const [key, value] of [["weight", "690"], ["brand", "Abramov"], ["length", "160"]])
    await q("insert into product_attribute (product_id, attribute_id, value) select $1, id, $3 from attribute where key = $2 on conflict do nothing", [prod.id, key, value]);

  // Сам по себе штучный кий — не «Эксклюзив»: отмечаем кнопкой в админке
  {
    const p = await page(b, { viewport: { width: 1300, height: 900 } });
    await p.goto(`${B}/product/kiy-ex-e2e`);
    assert.equal(await p.locator(".ex-kicker").count(), 0, "без отметки — обычная карточка");
    await loginOwner(p);
    await p.goto(`${B}/admin/catalog`);
    const row = p.locator("table[data-products] tbody tr", { hasText: "Кий от мастерской «Abramov»" });
    await row.locator("button:has-text('Эксклюзив')").click();
    await p.waitForSelector("text=теперь «Эксклюзив»");
    assert.equal(await row.locator("button:has-text('Эксклюзив')").getAttribute("aria-pressed"), "true");
    assert.equal((await q("select is_exclusive from product where id = $1", [prod.id]))[0].is_exclusive, true);
  }

  for (const [name, vp] of [["desk", { width: 1300, height: 900 }], ["mob", { width: 390, height: 844 }]]) {
    const p = await page(b, { viewport: vp });
    await p.goto(`${B}/product/kiy-ex-e2e`);
    const kicker = await p.locator(".ex-kicker").innerText();
    assert.match(kicker, /Эксклюзив/i);
    assert.match(kicker, /№ 07/);
    assert.match(await p.locator(".ex-seal").innerText(), /Единственный экземпляр/i);
    const perks = await p.locator(".ex-perks").innerText();
    assert.match(perks, /Собрал мастер Abramov/);
    assert.match(perks, /Доставка со страховкой/);
    if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/exclusive-${name}.png`, fullPage: name === "mob" });
  }

  // В каталоге — значок «Эксклюзив» на карточке
  const p = await page(b, { viewport: { width: 1300, height: 900 } });
  await p.goto(`${B}/catalog/${cat.slug}`);
  const card = p.locator(".pcard", { hasText: "Кий от мастерской «Abramov»" });
  assert.match(await card.locator(".pcard__ex").innerText(), /Эксклюзив/i);
  assert.ok(await card.evaluate((el) => el.classList.contains("pcard--exclusive")));
  if (process.env.E2E_SHOTS) await card.screenshot({ path: `${process.env.E2E_SHOTS}/exclusive-card.png` });

  // Обычный товар — без этого оформления
  await p.goto(`${B}/product/${E2E.products[0].slug}`);
  assert.equal(await p.locator(".ex-kicker, .ex-seal, .ex-perks").count(), 0);
});
