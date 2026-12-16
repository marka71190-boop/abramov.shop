/** Витрина в клубе: кии добавляют и убирают в админке, гость по QR-коду видит фото, характеристики и описание */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { B, browser, closeDb, loginOwner, page, q } from "./helpers.mjs";

let b;
before(async () => (b = await browser()));
after(async () => {
  await b?.close();
  await closeDb();
});

async function cue(name, slug, visibility, photos) {
  const [cat] = await q("update category set visibility = 'PUBLISHED' where name = 'Кии' returning id");
  const [p] = await q(
    "insert into product (id, name, slug, category_id, price, visibility, preview_token, description) values (gen_random_uuid()::text, $1, $2, $3, 2500000, $4, gen_random_uuid()::text, $5) returning id",
    [name, slug, cat.id, visibility, `${name}: клён канадский, ручная сборка. `.repeat(8)],
  );
  await q("insert into product_variant (id, product_id, name, stock) values (gen_random_uuid()::text, $1, 'Основной', 1)", [p.id]);
  for (const [i, url] of photos.entries())
    await q("insert into product_image (id, product_id, url, alt, sort_order) values (gen_random_uuid()::text, $1, $2, '', $3)", [p.id, url, i]);
  for (const [key, value] of [["length", "160"], ["weight", "700"], ["butt", "Эбен"]])
    await q("insert into product_attribute (product_id, attribute_id, value) select $1, id, $3 from attribute where key = $2 on conflict do nothing", [p.id, key, value]);
  return p.id;
}

test("витрина в клубе: QR-код, добавить и убрать кий в админке; гость видит фото, характеристики, описание", async () => {
  const a = await cue("Кий Витрина Альфа", "vitrina-alfa", "PUBLISHED", ["/images/kamui-1.jpg", "/images/kamui-2.jpg"]);
  await cue("Кий Витрина Бета", "vitrina-beta", "PUBLISHED", ["/images/kamui-2.jpg"]);
  await cue("Кий Витрина Скрытый", "vitrina-hidden", "HIDDEN", []);

  const p = await page(b, { viewport: { width: 1300, height: 900 } });
  await loginOwner(p);
  await p.goto(`${B}/admin/catalog`);
  await p.click("a:has-text('Витрина в клубе (QR)')");
  await p.waitForSelector("h1:has-text('Витрина в клубе')");
  assert.ok(await p.locator(".vitrina-admin__qr svg").count(), "QR-код на странице");
  assert.match(await p.locator(".vitrina-admin").first().innerText(), /\/vitrina\/neftyanikov/);

  const search = p.getByLabel(/^Найти кий для витрины/);
  for (const name of ["Кий Витрина Альфа", "Кий Витрина Бета", "Кий Витрина Скрытый"]) {
    await search.fill(name);
    await p.getByLabel(`На витрину: ${name}`).click();
    await p.waitForSelector(`text=«${name}» — на витрине`);
  }
  await p.waitForSelector("text=На витрине: 3");
  assert.ok(await p.locator(".vitrina-admin__item", { hasText: "Кий Витрина Скрытый" }).locator("text=скрыт на сайте — гость не увидит").count());

  // Бета — первой
  await p.getByLabel("Выше: Кий Витрина Бета").click();
  await p.waitForFunction(() => document.querySelector(".vitrina-admin__list .vitrina-admin__item")?.textContent?.includes("Бета"));

  // Гость с телефона: открыл по QR
  const g = await page(b, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await g.goto(`${B}/vitrina/neftyanikov`);
  await g.waitForSelector("h1:has-text('Кии на витрине бильярдного клуба')");
  assert.match(await g.locator(".vitrina-hero").innerText(), /шоссе Нефтяников/);
  assert.match(await g.locator(".vitrina-hero__count").innerText(), /2\s+кия на витрине/, "скрытый кий гостю не показан");
  const cards = g.locator(".vcard");
  assert.deepEqual(await cards.locator(".vcard__name").allTextContents(), ["Кий Витрина Бета", "Кий Витрина Альфа"]);
  const alfa = cards.nth(1);
  assert.match(await alfa.locator(".vcard__specs").innerText(), /Турняк\s+Эбен[\s\S]*Длина\s+160 см[\s\S]*Вес\s+700/i);
  assert.equal(await alfa.locator(".vcard__slide img").count(), 2, "все фото кия");
  assert.equal(await alfa.locator(".vcard__count").innerText(), "1 / 2");
  // Описание: коротко, по кнопке — полностью
  assert.equal(await alfa.locator(".vcard__desc p[data-clamp]").count(), 1);
  await alfa.locator("button:has-text('Читать описание полностью')").click();
  assert.equal(await alfa.locator(".vcard__desc p[data-clamp]").count(), 0);
  // Листаем фото пальцем (прокрутка ленты) — счётчик меняется
  await alfa.locator(".vcard__track").evaluate((el) => el.scrollTo({ left: el.clientWidth }));
  await g.waitForFunction(() => document.querySelectorAll(".vcard")[1].querySelector(".vcard__count")?.textContent === "2 / 2");
  // Фото на весь экран
  await alfa.locator(".vcard__slide").nth(1).click();
  await g.waitForSelector(".lightbox");
  assert.equal(await g.locator(".lightbox__count").innerText(), "2 / 2");
  await g.keyboard.press("Escape");
  if (process.env.E2E_SHOTS) await g.screenshot({ path: `${process.env.E2E_SHOTS}/vitrina-mob.png`, fullPage: true });
  assert.deepEqual(g.errors ?? [], []);

  // Табличка для печати и QR картинкой
  await p.goto(`${B}/print/vitrina?id=${(await q("select id from vitrina where slug = 'neftyanikov'"))[0].id}`);
  assert.equal(await p.locator(".vt").count(), 2);
  assert.match(await p.locator(".vt").first().innerText(), /Наведите камеру телефона/);
  assert.ok(await p.locator(".vt__qr svg").first().count());
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/vitrina-print.png`, fullPage: true });
  const png = await p.evaluate(async (u) => {
    const r = await fetch(u);
    return r.headers.get("content-type");
  }, `${B}/admin/catalog/vitrina/${(await q("select id from vitrina where slug = 'neftyanikov'"))[0].id}/qr.png`);
  assert.equal(png, "image/png");

  // Убрали кий с витрины — на странице витрины его нет, а в каталоге сайта он остался
  await p.goto(`${B}/admin/catalog/vitrina`);
  await p.getByLabel("Убрать с витрины: Кий Витрина Альфа").click();
  await p.waitForSelector("text=Убран с витрины — в каталоге сайта он остался");
  assert.equal((await q("select count(*)::int n from vitrina_item where product_id = $1", [a]))[0].n, 0);
  await g.goto(`${B}/vitrina/neftyanikov`);
  assert.deepEqual(await g.locator(".vcard__name").allTextContents(), ["Кий Витрина Бета"]);
  assert.equal((await g.goto(`${B}/product/vitrina-alfa`)).status(), 200);
  if (process.env.E2E_SHOTS) {
    await p.screenshot({ path: `${process.env.E2E_SHOTS}/vitrina-admin.png`, fullPage: true });
  }
});
