/** Клубы — мини-склады: сайт видит остатки клубов, заказ берёт из клуба, накладная для клуба; режим «продавать без учёта остатков» */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { B, browser, closeDb, loginOwner, page, q } from "./helpers.mjs";
import { E2E } from "./data.mjs";

let b;
before(async () => (b = await browser()));
after(async () => {
  // Убираем за собой: остатки тестовых товаров в клубе не должны попадать в другие тесты (пополнение до нормы)
  await q(
    "delete from club_stock where variant_id in (select v.id from product_variant v join product p on p.id = v.product_id where p.name in ('Перчатка клубная E2E', 'Тряпка для кия клубная E2E'))",
  ).catch(() => null);
  await q("update product set visibility = 'HIDDEN' where name in ('Перчатка клубная E2E', 'Тряпка для кия клубная E2E', 'Чехол без остатка E2E')").catch(() => null);
  await b?.close();
  await closeDb();
});

/** Опубликованный товар без остатка на основном складе */
async function product(name, slug) {
  const [cat] = await q("select id from category order by sort_order limit 1");
  const [p] = await q(
    "insert into product (id, name, slug, category_id, price, visibility, preview_token, description) values (gen_random_uuid()::text, $1, $2, $3, 120000, 'PUBLISHED', gen_random_uuid()::text, 'Описание') returning id",
    [name, slug, cat.id],
  );
  const [v] = await q("insert into product_variant (id, product_id, name, stock) values (gen_random_uuid()::text, $1, 'Основной', 0) returning id", [p.id]);
  await q("insert into product_image (id, product_id, url, alt, sort_order) values (gen_random_uuid()::text, $1, '/images/kamui-1.jpg', '', 0)", [p.id]);
  return { id: p.id, variant: v.id, slug };
}

/** Заказ с самовывозом через корзину; возвращает id заказа */
async function buy(slug, email) {
  const p = await page(b);
  await p.goto(`${B}/product/${slug}`);
  await p.locator("button:has-text('В корзину')").first().click();
  await p.waitForTimeout(800);
  await p.goto(`${B}/checkout`);
  await p.getByLabel("Имя и фамилия").fill("Тест Клубный");
  await p.getByLabel("Телефон").fill("+7 900 222-33-44");
  await p.getByLabel("Почта — для чека").fill(email);
  const pass = p.getByLabel("Пароль для входа");
  if (await pass.count()) await pass.fill("club-buyer-pass-123");
  await p.locator("button[role=radio]:has-text('Самовывоз из клуба')").click();
  await p.locator(`button[role=radio]:has-text('${E2E.club.name}')`).click();
  for (const box of await p.locator("label.check:not(:has-text('рассыл')) input[type=checkbox]").all()) if (!(await box.isChecked())) await box.check();
  const pay = p.locator("form button.btn--gold.btn--block");
  await p.waitForFunction((el) => !el.disabled, await pay.elementHandle(), { timeout: 15_000 });
  await pay.click();
  await p.waitForURL((u) => /\/pay\/|\/order\//.test(u.toString()), { timeout: 20_000 }).catch(async (e) => {
    throw new Error(`оформление не прошло: ${(await p.locator(".form-error, [role=alert]").allTextContents()).join(" | ")} ${e.message}`);
  });
  assert.deepEqual(p.errors, []);
  await p.context().close();
  const [o] = await q(`select id from "order" where email = $1 order by created_at desc limit 1`, [email]);
  return o.id;
}

const canBuy = async (p, slug) => {
  await p.goto(`${B}/product/${slug}`);
  return (await p.locator("button:has-text('В корзину')").count()) > 0;
};

test("клуб — мини-склад: пересчёт в клубе с новым товаром → сайт видит остаток → заказ берёт из клуба → накладная для клуба", async () => {
  await q("update club set own_stock = true where id = $1", [E2E.club.id]);
  const t = await product("Перчатка клубная E2E", "perchatka-klub-e2e");
  const guest = await page(b);
  assert.equal(await canBuy(guest, t.slug), false, "на складе нет — купить нельзя");

  // Пересчёт в клубе: нашли товар поиском + завели новый, которого нет в каталоге
  const p = await page(b, { viewport: { width: 1200, height: 900 } });
  await loginOwner(p);
  await p.goto(`${B}/admin/stock/move?t=INVENTORY&c=${E2E.club.id}`);
  await p.getByPlaceholder("Название, артикул или штрихкод").fill("Перчатка клубная");
  await p.keyboard.press("Enter");
  await p.getByLabel("Стало, шт: Перчатка клубная E2E").fill("2");
  await p.click("button:has-text('Новый товар — его ещё нет в каталоге')");
  await p.getByLabel("Название нового товара").fill("Тряпка для кия клубная E2E");
  await p.getByLabel("Цена продажи нового товара").fill("450");
  await p.click("button:has-text('Создать и добавить в список')");
  await p.waitForSelector("text=Тряпка для кия клубная E2E");
  assert.equal(await p.getByLabel("Стало, шт: Тряпка для кия клубная E2E").inputValue(), "1");
  await p.getByLabel("Стало, шт: Тряпка для кия клубная E2E").fill("3");
  await p.click("button:has-text('Сохранить остатки')");
  await p.waitForFunction(() => !document.querySelector("table tbody tr"), null, { timeout: 20_000 });

  const [cs] = await q("select qty from club_stock where club_id = $1 and variant_id = $2", [E2E.club.id, t.variant]);
  assert.equal(cs.qty, 2);
  const [v] = await q("select stock, club_stock from product_variant where id = $1", [t.variant]);
  assert.deepEqual({ ...v }, { stock: 0, club_stock: 2 }, "сайт знает, что 2 шт лежат в клубах");
  const [rag] = await q(
    "select p.visibility, cs.qty from product p join product_variant v on v.product_id = p.id join club_stock cs on cs.variant_id = v.id where p.name = 'Тряпка для кия клубная E2E'",
  );
  assert.deepEqual({ ...rag }, { visibility: "DRAFT", qty: 3 }, "новый товар — черновик, остаток в клубе");

  // Остатки: колонка «В клубах»
  await p.goto(`${B}/admin/stock?q=${encodeURIComponent("Перчатка клубная")}`);
  assert.match(await p.locator("table tbody tr").first().textContent(), /Перчатка клубная E2E.*нет2/);

  // Покупатель видит товар в наличии и покупает — товар списан с клуба
  assert.equal(await canBuy(guest, t.slug), true, "в клубе есть — купить можно");
  const order1 = await buy(t.slug, "club1@e2e.test");
  const [i1] = await q("select sources from order_item where order_id = $1", [order1]);
  assert.deepEqual(i1.sources, [{ clubId: E2E.club.id, qty: 1 }]);
  assert.equal((await q("select qty from club_stock where club_id = $1 and variant_id = $2", [E2E.club.id, t.variant]))[0].qty, 1);
  const [mv] = await q("select qty, note from stock_move where variant_id = $1 and type = 'ORDER' and club_id = $2", [t.variant, E2E.club.id]);
  assert.equal(mv.qty, -1, "в журнале клуба — ушло под заказ");

  // Карточка заказа: откуда забрать, накладная для клуба
  await p.goto(`${B}/admin/orders/${order1}`);
  await p.waitForSelector("[data-source]:has-text('забрать из клуба')");
  assert.match(await p.locator("[data-source]").first().textContent(), /забрать из клуба «.*E2E.*» — 1 шт/);
  // Отмена неоплаченного заказа — товар вернулся в клуб
  await p.click("button:has-text('Отменить заказ')");
  await p.waitForSelector("text=Заказ закрыт.");
  assert.equal((await q("select qty from club_stock where club_id = $1 and variant_id = $2", [E2E.club.id, t.variant]))[0].qty, 2, "отмена вернула товар в клуб");

  // Второй заказ, оплачен: накладная для клуба, затем «Соберём на основном складе»
  const order2 = await buy(t.slug, "club2@e2e.test");
  await q(`update "order" set status = 'PAID', paid_at = now() where id = $1`, [order2]);
  await p.goto(`${B}/admin/orders/${order2}`);
  await p.waitForSelector(`text=Товар лежит в клубе`);
  const print = await p.context().newPage();
  await print.goto(`${B}/print/club-pickup?order=${order2}`);
  const sheet = await print.locator("body").textContent();
  assert.match(sheet, /Накладная на выдачу курьеру/);
  assert.match(sheet, /Перчатка клубная E2E/);
  assert.doesNotMatch(sheet, /222-33-44|club2@e2e\.test|Тест Клубный/, "данных покупателя в накладной клуба нет");
  await p.click("button:has-text('Соберём на основном складе')");
  await p.waitForSelector("text=Отмечено: заказ собираем на основном складе");
  const [i2] = await q("select sources from order_item where order_id = $1", [order2]);
  assert.deepEqual(i2.sources, [{ clubId: null, qty: 1 }]);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(guest.errors, []);
});

test("продавать без учёта остатков: включили — товара нет, а купить можно, в заказе «нет на остатке»; выключили — снова нельзя", async () => {
  const t = await product("Чехол без остатка E2E", "chehol-bez-ostatka-e2e");
  const guest = await page(b);
  assert.equal(await canBuy(guest, t.slug), false);

  const p = await page(b, { viewport: { width: 1200, height: 900 } });
  await loginOwner(p);
  await p.goto(`${B}/admin/stock`);
  await p.getByLabel("Продавать без учёта остатков").click();
  await p.waitForSelector("text=Включено: на сайте можно купить любой опубликованный товар");
  assert.equal(await canBuy(guest, t.slug), true, "режим включён — купить можно");

  const order = await buy(t.slug, "anyway@e2e.test");
  const [i] = await q("select sources from order_item where order_id = $1", [order]);
  assert.deepEqual(i.sources, [{ clubId: "none", qty: 1 }]);
  const [v] = await q("select stock, club_stock from product_variant where id = $1", [t.variant]);
  assert.deepEqual({ ...v }, { stock: 0, club_stock: 0 }, "остаток в минус не ушёл");
  await p.goto(`${B}/admin/orders/${order}`);
  await p.waitForSelector("text=нет на остатке — 1 шт");

  await p.goto(`${B}/admin/stock`);
  await p.getByLabel("Продавать без учёта остатков").click();
  await p.waitForSelector("text=Выключено: сайт снова продаёт только то, что есть");
  assert.equal(await canBuy(guest, t.slug), false, "выключили — снова нельзя");
  // Отмена такого заказа ничего лишнего на склад не возвращает
  await p.goto(`${B}/admin/orders/${order}`);
  await p.click("button:has-text('Отменить заказ')");
  await p.waitForSelector("text=Заказ закрыт.");
  assert.equal((await q("select stock from product_variant where id = $1", [t.variant]))[0].stock, 0);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(guest.errors, []);
});
