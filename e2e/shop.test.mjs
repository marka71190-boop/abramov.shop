/** Магазин: главная, каталог, товар, корзина и оформление заказа с оплатой (ЮKassa — заглушка) */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { B, browser, closeDb, loginKassa, loginOwner, page, q, wedgeScanKeys } from "./helpers.mjs";
import { E2E } from "./data.mjs";

let b;
before(async () => (b = await browser()));
after(async () => {
  await b?.close();
  await closeDb();
});

test("главная, каталог и страница товара открываются без ошибок", async () => {
  const p = await page(b);
  for (const url of ["/", "/catalog", `/product/${E2E.products[0].slug}`, "/cart", "/sitemap.xml", "/robots.txt"]) {
    const r = await p.goto(B + url);
    assert.equal(r.status(), 200, `${url} → ${r.status()}`);
  }
  await p.goto(`${B}/catalog`);
  assert.ok(await p.locator(`a[href="/product/${E2E.products[0].slug}"]`).count(), "товар есть в каталоге");
  assert.deepEqual(p.errors, []);
});

test("покупка: товар в корзину → оформление → переход к оплате, заказ в базе", async () => {
  const p = await page(b);
  await p.goto(`${B}/product/${E2E.products[0].slug}`);
  await p.locator("button:has-text('В корзину')").first().click();
  await p.waitForTimeout(800);
  await p.goto(`${B}/checkout`);
  await p.getByLabel("Имя и фамилия").fill("Тест Покупатель");
  await p.getByLabel("Телефон").fill("+7 900 111-22-33");
  await p.getByLabel("Почта — для чека").fill("buyer@e2e.test");
  const pass = p.getByLabel("Пароль для входа");
  if (await pass.count()) await pass.fill("buyer-pass-123");
  await p.locator("button[role=radio]:has-text('Самовывоз из клуба')").click();
  await p.locator(`button[role=radio]:has-text('${E2E.club.name}')`).click();
  // Согласия — все галочки в блоке получателя, кроме рассылки
  for (const box of await p.locator("label.check:not(:has-text('рассыл')) input[type=checkbox]").all()) if (!(await box.isChecked())) await box.check();
  const pay = p.locator("form button.btn--gold.btn--block");
  await p.waitForFunction((el) => !el.disabled, await pay.elementHandle(), { timeout: 15_000 });
  await pay.click();
  await p.waitForURL((u) => /\/pay\/|\/order\//.test(u.toString()), { timeout: 20_000 });
  const rows = await q("select number, status from \"order\" where email = $1 order by created_at desc limit 1", ["buyer@e2e.test"]);
  assert.equal(rows.length, 1, "заказ создан");
  assert.deepEqual(p.errors, []);
});

test("бонусы: либо копишь, либо тратишь — со списанием бонусов за заказ новые не начисляются", async () => {
  await q(`update "user" set bonus_balance = 1000 where email = $1`, ["buyer@e2e.test"]);
  const p = await page(b);
  const r = await p.context().request.post(`${B}/api/auth/sign-in/email`, { data: { email: "buyer@e2e.test", password: "buyer-pass-123" }, headers: { Origin: B } });
  assert.ok(r.ok(), `вход покупателя: ${r.status()}`);
  await p.goto(`${B}/product/${E2E.products[0].slug}`);
  await p.locator("button:has-text('В корзину')").first().click();
  await p.waitForTimeout(800);
  await p.goto(`${B}/checkout`);
  await p.locator("button[role=radio]:has-text('Самовывоз из клуба')").click();
  await p.locator(`button[role=radio]:has-text('${E2E.club.name}')`).click();
  // Без списания — обещаем бонусы за заказ
  await p.waitForSelector("text=/\\+\\d+ бонусов после получения/");
  const box = p.locator("label.check", { hasText: "Списать бонусы" }).locator("input[type=checkbox]");
  await p.waitForFunction((el) => !el.disabled, await box.elementHandle(), { timeout: 15_000 });
  await box.check();
  await p.waitForSelector("text=Заказ оплачен бонусами — за него бонусы не начисляются");
  assert.equal(await p.locator("text=/\\+\\d+ бонусов после получения/").count(), 0, "со списанием начисление не обещаем");
  assert.deepEqual(p.errors, []);
});

test("«Основной» вариант не показывается покупателю, если у товара есть настоящие варианты", async () => {
  const [{ id: pid }] = await q(
    "insert into product (id, name, slug, price, visibility, weight_grams, preview_token, category_id) values (gen_random_uuid()::text, 'Наклейки E2E', 'naklejki-e2e', 70000, 'PUBLISHED', 50, 'e2e-naklejki-token', (select id from category where slug = 'e2e')) returning id",
  );
  await q("insert into product_variant (id, product_id, name, stock, is_active, sort_order) values (gen_random_uuid()::text, $1, 'Основной', 0, true, 0), (gen_random_uuid()::text, $1, 'JOS PM', 5, true, 1), (gen_random_uuid()::text, $1, 'JOS H+', 4, true, 2)", [pid]);
  const p = await page(b);
  await p.goto(`${B}/product/naklejki-e2e`);
  const text = await p.locator("main").innerText();
  assert.match(text, /JOS PM/);
  assert.doesNotMatch(text, /Основной/);
  await p.goto(`${B}/catalog`);
  assert.doesNotMatch(await p.locator("main").innerText(), /Основной/);
  assert.deepEqual(p.errors, []);
});

test("выдача заказа с сайта в клубе: касса находит заказ сканером и отмечает «Выдано»", async () => {
  const [ord] = await q("select id, number from \"order\" where email = $1 order by created_at desc limit 1", ["buyer@e2e.test"]);
  await q("update \"order\" set status = 'SHIPPED', shipped_at = now() where id = $1", [ord.id]);
  const k = await page(b);
  await loginKassa(k);
  await k.locator("h1").click();
  // Сканер-пистолет при русской раскладке печатает буквы кириллицей — касса всё равно понимает
  const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,./QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>";
  const RU = "йцукенгшщзхъфывапролджэячсмитьбю.ЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮ";
  const ru = [...`https://abramov.shop/order/${ord.number}`].map((c) => (EN.includes(c) ? RU[EN.indexOf(c)] : c)).join("");
  await wedgeScanKeys(k, ru);
  await k.waitForSelector(".pickup--found");
  assert.match(await k.locator(".pickup--found").innerText(), new RegExp(ord.number));
  await k.click(".pickup--found button:has-text('Выдать заказ')");
  await k.click(".pickup--found button:has-text('Да, выдал')");
  await k.waitForSelector("text=выдан");
  assert.equal((await q("select status from \"order\" where id = $1", [ord.id]))[0].status, "DELIVERED");
  assert.deepEqual(k.errors, []);
});

test("оплата из-за рубежа: Казахстан — счёт Робокассы в долларах по курсу ЦБ, уведомление об оплате засчитывается", async () => {
  // Заказ покупателя превращаем в заказ владельца из Казахстана с оплатой через Робокассу
  const [{ id: owner }] = await q(`select id from "user" where email = $1`, [E2E.owner.email]);
  const [ord] = await q(
    `update "order" set country = 'KZ', payment_method = 'ROBOKASSA', status = 'AWAITING_PAYMENT', user_id = $2, expires_at = null, shipping_pending = false
     where id = (select id from "order" where email = $1 order by created_at desc limit 1) returning id, number, total, gift_card_amount`,
    ["buyer@e2e.test", owner],
  );
  const amount = ord.total - ord.gift_card_amount;

  const p = await page(b);
  await loginOwner(p);
  // Форма сама уходит на Робокассу — перехватываем и читаем, что отправили бы
  let posted = null;
  await p.route("https://auth.robokassa.ru/**", async (r) => {
    posted = new URLSearchParams(r.request().postData() ?? "");
    await r.fulfill({ status: 200, contentType: "text/html", body: "<p>robokassa</p>" });
  });
  await p.goto(`${B}/pay/robokassa/${ord.number}`);
  for (let i = 0; i < 50 && !posted; i++) await p.waitForTimeout(200);
  assert.ok(posted, "форма оплаты отправлена");
  // 90,50 ₽ за доллар, вверх до цента
  const expected = (Math.ceil(amount / 90.5) / 100).toFixed(2);
  assert.equal(posted.get("OutSumCurrency"), "USD");
  assert.equal(posted.get("OutSum"), expected);
  const inv = posted.get("InvId");
  const sig = createHash("md5").update(`e2e:${expected}:${inv}:USD:${posted.get("Receipt")}:e2e-pass1`).digest("hex");
  assert.equal(posted.get("SignatureValue"), sig, "подпись с валютой");
  const [pay] = await q("select currency, currency_amount from payment where external_id = $1", [inv]);
  assert.equal(pay.currency, "USD");

  // Робокасса сообщает об оплате — сумма в долларах
  const res = await fetch(`${B}/api/payments/robokassa/result`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ OutSum: `${expected}0000`, InvId: inv, SignatureValue: createHash("md5").update(`${expected}0000:${inv}:e2e-pass2`).digest("hex") }),
  });
  assert.equal(await res.text(), `OK${inv}`);
  const [after] = await q(`select status from "order" where id = $1`, [ord.id]);
  assert.equal(after.status, "PAID");
  assert.deepEqual(p.errors, []);
});

test("цены в валюте: переключатель в шапке — тенге по курсу ЦБ, после перезагрузки остаётся, назад в рубли", async () => {
  const p = await page(b);
  await p.goto(`${B}/product/${E2E.products[0].slug}`);
  const main = p.locator("main");
  await p.locator(".cur-switch select").selectOption("KZT");
  // 500 ₽ при 18,50 ₽ за 100 тенге → 2 703 ₸ (вверх до тенге)
  await main.getByText("2 703 ₸").first().waitFor();
  assert.match(await p.locator(".cur-note").textContent(), /в тенге.*Оплата картой — в долларах/);
  await p.reload();
  await main.getByText("2 703 ₸").first().waitFor();
  await p.locator(".cur-switch select").selectOption("RUB");
  await main.getByText("500 ₽").first().waitFor();
  assert.equal(await p.locator(".cur-note").count(), 0);
  assert.doesNotMatch(await main.innerText(), /₸/);
  assert.deepEqual(p.errors, []);
});

test("товарный фид для Яндекса: товары с ценой, наличием и ссылкой", async () => {
  const res = await fetch(`${B}/feed/yandex.xml`);
  assert.equal(res.status, 200);
  const xml = await res.text();
  assert.match(xml, /<yml_catalog/);
  assert.match(xml, new RegExp(`<url>[^<]*/product/${E2E.products[1].slug}</url>`));
  assert.match(xml, /<currencyId>RUR<\/currencyId>/);
  assert.doesNotMatch(xml, /<barcode>2\d{12}<\/barcode>/); // магазинные коды не отправляем
  assert.doesNotMatch(xml, /@e2e\.test/); // без данных покупателей
});

test("подбор кия: в меню и в каталоге; в подборе только кии, без мела", async () => {
  // У мела указан вес — раньше из-за этого он попадал в подбор
  await q(`insert into attribute (id, key, name, unit, type) values (gen_random_uuid()::text, 'weight', 'Вес', 'г', 'number') on conflict (key) do nothing`);
  await q(
    `insert into product_attribute (product_id, attribute_id, value)
     select p.id, a.id, '20' from product p, attribute a where p.slug = $1 and a.key = 'weight'
     on conflict do nothing`,
    [E2E.products[0].slug],
  );
  const p = await page(b);
  await p.goto(`${B}/catalog`);
  await p.locator(".quiz-banner").waitFor();
  assert.equal(await p.locator('header .nav a[href="/podbor-kiya"]').count(), 1);
  await p.click(".quiz-banner");
  await p.waitForURL("**/podbor-kiya");
  // Страницу подбора — с нуля: после перехода в коде страницы остаётся список каталога
  // Аксессуары «для кия» — не кии: в подбор не попадают
  const [cue] = await q("select category_id from product where name = 'Кий тестовый E2E'");
  for (const [name, slug] of [["Держатель для кия резиновый", "derzh-e2e"], ["Воск для обработки кия", "vosk-e2e"]]) {
    const [a] = await q(
      "insert into product (id, name, slug, category_id, price, visibility, preview_token) values (gen_random_uuid()::text, $1, $2, $3, 50000, 'PUBLISHED', gen_random_uuid()::text) returning id",
      [name, slug, cue.category_id],
    );
    await q("insert into product_variant (id, product_id, name, stock) values (gen_random_uuid()::text, $1, 'Основной', 5)", [a.id]);
  }
  const html = await (await fetch(`${B}/podbor-kiya`)).text();
  assert.doesNotMatch(html, /Держатель для кия|Воск для обработки кия/, "аксессуары для кия — не в подборе кия");
  await q("delete from product where slug in ('derzh-e2e', 'vosk-e2e')");
  assert.match(html, /Кий тестовый E2E/);
  assert.doesNotMatch(html, /Мел тестовый E2E/);
  assert.deepEqual(p.errors, []);
});
