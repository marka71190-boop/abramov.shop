/** Страница Иосифа Абрамова: очередь на кии Даниила Терзяна (места = остаток товара) и коллекция киёв Иосифа */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { B, browser, closeDb, loginOwner, page, q } from "./helpers.mjs";

let b;
before(async () => (b = await browser()));
after(async () => {
  await b?.close();
  await closeDb();
});

async function product(name, slug, visibility, stock, price, photo) {
  const [cat] = await q("update category set visibility = 'PUBLISHED' where name = 'Кии' returning id");
  const [p] = await q(
    "insert into product (id, name, slug, category_id, price, visibility, preview_token, description) values (gen_random_uuid()::text, $1, $2, $3, $4, $5, gen_random_uuid()::text, $6) returning id",
    [name, slug, cat.id, price, visibility, `${name} — история кия.`],
  );
  const [v] = await q("insert into product_variant (id, product_id, name, stock) values (gen_random_uuid()::text, $1, 'Основной', $2) returning id", [p.id, stock]);
  if (photo) await q("insert into product_image (id, product_id, url, alt, sort_order) values (gen_random_uuid()::text, $1, $2, '', 0)", [p.id, photo]);
  return { id: p.id, variant: v.id };
}

test("страница Иосифа Абрамова: очередь на кий Терзяна с местами, коллекция — продажные и личные кии", async () => {
  const queue = await product("Место в очереди на кий Даниила Терзяна", "ochered-terzyan-e2e", "PUBLISHED", 3, 5000000, "/images/kamui-3.jpg");
  await product("Кий Терзян из коллекции E2E", "kiy-terzyan-col-e2e", "PUBLISHED", 1, 25000000, "/images/kamui-1.jpg");
  await product("Личный кий Иосифа E2E", "kiy-iosif-own-e2e", "HIDDEN", 0, 0, "/images/kamui-2.jpg");

  const p = await page(b, { viewport: { width: 1300, height: 900 } });
  await loginOwner(p);
  await p.goto(`${B}/admin/catalog`);
  await p.click("a:has-text('Страница Иосифа')");
  await p.waitForSelector("h1:has-text('Страница Иосифа Абрамова')");
  await p.getByLabel("Товар «Место в очереди»").selectOption(queue.id);
  await p.getByLabel("Следующий набор").fill("2027-02-01");
  await p.getByLabel("Мест в наборе").fill("10");
  await p.click("form button:has-text('Сохранить')");
  await p.waitForSelector("text=Сохранено");

  // Коллекция: продажный и личный кий
  const search = p.getByLabel(/^Найти кий для витрины «Коллекция киёв Иосифа Абрамова»/);
  for (const name of ["Кий Терзян из коллекции E2E", "Личный кий Иосифа E2E"]) {
    await search.fill(name);
    await p.getByLabel(`На витрину: ${name}`).click();
    await p.waitForSelector(`text=«${name}» — на витрине`);
  }
  await p.waitForSelector("text=скрыт в каталоге — показан как личный, без цены");
  // Коллекция не путается с витринами клубов
  await p.goto(`${B}/admin/catalog/vitrina`);
  assert.equal(await p.locator("[data-vitrina='kollekciya-iosifa-abramova']").count(), 0);

  for (const [name, vp] of [["desk", { width: 1300, height: 900 }], ["mob", { width: 390, height: 844 }]]) {
    const g = await page(b, { viewport: vp });
    await g.goto(`${B}/iosif-abramov`);
    assert.match(await g.locator("h1").textContent(), /Иосиф\s*Абрамов/);
    assert.ok(await g.locator(".iosif-titles li").count() >= 5, "титулы");
    const q1 = await g.locator(".iosif-queue").textContent();
    assert.match(q1, /Осталось мест: 3 из 10/);
    assert.match(q1, /50\s000\s₽/);
    assert.match(q1, /Следующий набор — 1 февраля 2027/);
    assert.equal(await g.locator(".iosif-queue a:has-text('Занять место в очереди')").getAttribute("href"), "/product/ochered-terzyan-e2e");
    const cards = g.locator("#collection .vcard");
    assert.equal(await cards.count(), 2);
    const own = cards.filter({ hasText: "Личный кий Иосифа E2E" });
    assert.match(await own.textContent(), /Личный кий — не продаётся/);
    assert.equal(await own.locator(".vcard__price").count(), 0, "у личного кия нет цены");
    assert.match(await cards.filter({ hasText: "Кий Терзян из коллекции E2E" }).locator(".vcard__price").textContent(), /250\s000\s₽/);
    if (process.env.E2E_SHOTS) await g.screenshot({ path: `${process.env.E2E_SHOTS}/iosif-${name}.png`, fullPage: true });
    assert.deepEqual(g.errors, []);
  }

  // Места кончились — «Все места заняты» и дата следующего набора
  await q("update product_variant set stock = 0 where id = $1", [queue.variant]);
  const g = await page(b);
  await g.goto(`${B}/iosif-abramov`);
  const q2 = await g.locator(".iosif-queue").textContent();
  assert.match(q2, /Все места в этом наборе заняты/);
  assert.match(q2, /Следующий набор — 1 февраля 2027/);
  // Коллекция — только на странице Иосифа, отдельной витрины у неё нет
  assert.equal((await g.goto(`${B}/vitrina/kollekciya-iosifa-abramova`)).status(), 404);
  // В меню сайта есть ссылка
  assert.ok(await g.locator('footer a[href="/iosif-abramov"]').count());
});
