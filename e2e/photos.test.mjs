/** Фото с Яндекс.Диска по номерам: к товару с номером — добавляются, нет номера в каталоге — создаётся черновик */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { B, browser, closeDb, loginOwner, page, q } from "./helpers.mjs";

let b;
before(async () => (b = await browser()));
after(async () => {
  await b?.close();
  await closeDb();
});

test("фото с Яндекс.Диска: по номеру в названии к товару, нет товара — создаётся черновик; повторно не дублируются", async () => {
  const p = await page(b, { viewport: { width: 1200, height: 900 } });
  await loginOwner(p);
  // Номер товару — в карточке товара
  const [cat] = await q("select id from category where slug = 'e2e'");
  const [prod] = await q("insert into product (id, name, slug, category_id, price, visibility, preview_token) values (gen_random_uuid()::text, 'Кий для фото E2E', 'kiy-foto-e2e', $1, 1000000, 'PUBLISHED', gen_random_uuid()::text) returning id", [cat.id]);
  await q("insert into product_variant (id, product_id, name, stock) values (gen_random_uuid()::text, $1, 'Основной', 1)", [prod.id]);
  const before = 0;
  await p.goto(`${B}/admin/catalog/product/${prod.id}`);
  await p.getByLabel("Номер (для фото с Яндекс.Диска)").fill("076");
  await p.click("button:has-text('Сохранить товар')");
  for (let i = 0; i < 40 && (await q("select number from product where id = $1", [prod.id]))[0].number !== "076"; i++) await p.waitForTimeout(250);
  assert.equal((await q("select number from product where id = $1", [prod.id]))[0].number, "076");

  await p.goto(`${B}/admin/catalog`);
  await p.click("a:has-text('Фото с Яндекс.Диска')");
  await p.getByLabel("Ссылка на папку").fill("https://disk.yandex.ru/d/e2eKii");
  await p.getByLabel("Категория для новых товаров").selectOption({ label: "Тест E2E" });
  await p.click("button:has-text('Посмотреть, что в папке')");
  await p.waitForSelector("text=номеров — 4, фото — 6");
  // Папки показаны разделами, всё с новыми фото отмечено
  assert.ok(await p.locator("text=Папка «Мел»").count(), "папка «Мел» — отдельным разделом");
  assert.equal(await p.getByLabel("Категория новых товаров: Мел").evaluate((el) => el.selectedOptions[0].textContent), "Новые — в «Мел»", "папка «Мел» → категория «Мел» сама");
  const table = await p.locator("table").first().innerText();
  assert.match(table, /76\s+.*\s+новых 1/, "76.jpg — к товару с номером 076");
  assert.match(table, /77\s+будет создан: Longoni Ego\s+новых 2/, "папка «77 Longoni Ego» — новый товар");
  assert.match(table, /78\s+будет создан\s+новых 2/);
  assert.ok(await p.locator("text=/Без номера в названии, пропускаем: без номера\\.jpg/").count(), "фото без номера — пропущено");
  // №78 сейчас не нужен — снимаем галочку
  await p.getByLabel("Выгрузить №78").uncheck();
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/yadisk-pick.png`, fullPage: true });
  assert.ok(await p.getByLabel(/^Папка /).first().evaluate((el) => el.indeterminate), "у папки — «выбрано частично»");

  await p.click("button:has-text('Загрузить 4 фото (товаров: 3)')");
  await p.waitForSelector("text=Готово: фото добавлено — 4, новых товаров — 2", { timeout: 60_000 });
  assert.equal((await q("select count(*)::int n from product_image where product_id = $1", [prod.id]))[0].n, before + 1);
  const made = await q(
    "select p.name, p.number, p.visibility, p.price, c.name cat, (select count(*)::int from product_image i where i.product_id = p.id) photos from product p left join category c on c.id = p.category_id where p.number in ('77','78','205') order by p.number",
  );
  assert.deepEqual(
    made.map((r) => ({ ...r })),
    [
      { name: "Мел Taom №205", number: "205", visibility: "DRAFT", price: 0, cat: "Мел", photos: 1 },
      { name: "Longoni Ego №77", number: "77", visibility: "DRAFT", price: 0, cat: "Тест E2E", photos: 2 },
    ],
    "№78 не выбран — не создан; №205 из папки «Мел» — в категории «Мел»",
  );

  // Второй раз — выгружаем оставшийся №78
  await p.click("button:has-text('Посмотреть, что в папке')");
  await p.click("button:has-text('Загрузить 2 фото (товаров: 1)')");
  await p.waitForSelector("text=Готово: фото добавлено — 2, новых товаров — 1", { timeout: 60_000 });

  // Второй раз — ничего нового
  await p.click("button:has-text('Посмотреть, что в папке')");
  await p.waitForSelector("button:has-text('Новых фото нет')");
  assert.equal((await q("select count(*)::int n from photo_import"))[0].n, 6);

  // Номер виден в каталоге, у копии товара номера нет (номер — один на товар)
  await p.goto(`${B}/admin/catalog`);
  assert.ok(await p.locator("text=№77").count());
});

test("галерея товара: фото меняется сразу, без анимации и пустого кадра", async () => {
  const p = await page(b, { viewport: { width: 1200, height: 900 } });
  // Товар №77 из прошлого теста: два фото с Яндекс.Диска — публикуем
  const [prod] = await q("update product set visibility = 'PUBLISHED', price = 1500000 where number = '77' returning slug");
  await p.goto(`${B}/product/${prod.slug}`);
  const main = p.locator(".gallery__main img.gallery__cur");
  await main.evaluate((el) => (window.__galleryImg = el));
  assert.equal(await p.locator(".gallery__count").innerText(), "1 / 2");
  assert.doesNotMatch(await p.locator(".gallery__main").evaluate((el) => getComputedStyle(el).transitionProperty), /aspect-ratio/, "рамка не анимируется");
  const first = await main.getAttribute("src");
  await p.locator(".gallery__main").hover();
  await p.click("button[aria-label='Следующее фото']");
  await p.waitForFunction(() => document.querySelector(".gallery__count")?.textContent === "2 / 2");
  const now = await main.evaluate((el) => ({ src: el.getAttribute("src"), ready: el.complete && el.naturalWidth > 0, same: el === window.__galleryImg }));
  assert.notEqual(now.src, first, "показано другое фото");
  assert.ok(now.ready, "новое фото уже загружено — пустого кадра нет");
  assert.ok(now.same, "картинка заменяется на месте, без перерисовки");

  // На весь экран — так же
  await main.click();
  await p.waitForSelector(".lightbox");
  assert.equal(await p.locator(".lightbox__count").innerText(), "2 / 2");
  await p.click(".lightbox__nav--next");
  await p.waitForFunction(() => document.querySelector(".lightbox__count")?.textContent === "1 / 2");
  assert.ok(await p.locator(".lightbox__stage img").evaluate((el) => el.complete && el.naturalWidth > 0));
});

test("галерея на телефоне: фото плавно едет за пальцем и доезжает до следующего", async () => {
  const p = await page(b, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const [prod] = await q("select slug from product where number = '77'");
  await p.goto(`${B}/product/${prod.slug}`);
  await p.waitForFunction(() => document.querySelector(".gallery__cur")?.complete);
  const touch = (type, x) =>
    p.evaluate(
      ([type, x]) => {
        const el = document.querySelector(".gallery__main");
        const r = el.getBoundingClientRect();
        const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: r.top + r.height / 2 });
        el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [t], changedTouches: [t] }));
      },
      [type, x],
    );
  const track = () => p.locator(".gallery__track").evaluate((el) => ({ t: el.style.transform, tr: el.style.transition }));
  await touch("touchstart", 300);
  await touch("touchmove", 280);
  await touch("touchmove", 200);
  assert.deepEqual(await track(), { t: "translateX(calc(-100% - 100px))", tr: "none" }, "фото едет за пальцем");
  await touch("touchend", 200);
  assert.match((await track()).tr, /transform 0\.3s/, "после отпускания — плавно доезжает");
  await p.waitForFunction(() => document.querySelector(".gallery__count")?.textContent === "2 / 2");
  await p.waitForFunction(() => document.querySelector(".gallery__track")?.style.transition === "none");
  assert.equal((await track()).t, "translateX(calc(-100% + 0px))", "доехали — лента на месте, показано второе фото");
  assert.ok(await p.locator(".gallery__cur").evaluate((el) => el.complete && el.naturalWidth > 0));
  // Короткий свайп — фото возвращается на место
  await touch("touchstart", 300);
  await touch("touchmove", 290);
  await touch("touchmove", 280);
  await touch("touchend", 280);
  await p.waitForTimeout(500);
  assert.equal(await p.locator(".gallery__count").innerText(), "2 / 2");
  assert.equal((await track()).t, "translateX(calc(-100% + 0px))");
});

test("каталог: фото товара листаются в карточке — пальцем на телефоне и стрелками на компьютере", async () => {
  const p = await page(b, { viewport: { width: 1200, height: 900 } });
  await p.goto(`${B}/catalog/e2e`);
  const card = p.locator(".pcard-wrap", { hasText: "Longoni Ego №77" });
  await card.waitFor();
  const slides = card.locator(".pcard__slides");
  assert.equal(await slides.locator("img").count(), 2, "в карточке оба фото");
  assert.equal(await slides.evaluate((el) => getComputedStyle(el).scrollSnapType), "x mandatory", "лента прилипает к кадру");
  assert.equal(await card.locator(".pcard__dots span[data-on]").count(), 1);
  if (process.env.E2E_SHOTS) await card.screenshot({ path: `${process.env.E2E_SHOTS}/card-photos.png` });
  await card.hover();
  await card.locator("button[aria-label='Следующее фото']").click();
  await p.waitForFunction(() => {
    const el = [...document.querySelectorAll(".pcard-wrap")].find((x) => x.textContent.includes("№77"));
    return el?.querySelectorAll(".pcard__dots span")[1]?.hasAttribute("data-on");
  });
  assert.ok((await slides.evaluate((el) => el.scrollLeft)) > 100, "лента уехала ко второму фото");
  assert.ok(await card.locator("button[aria-label='Следующее фото']").isDisabled(), "на последнем фото стрелки дальше нет");
  // Нажатие на фото — открывает товар
  await slides.locator("img").nth(1).click();
  await p.waitForURL(/\/product\//);

  // Телефон: стрелок нет, листают пальцем (лента прокручивается)
  const m = await page(b, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await m.goto(`${B}/catalog/e2e`);
  const mc = m.locator(".pcard-wrap", { hasText: "Longoni Ego №77" });
  await mc.waitFor();
  assert.equal(await mc.locator(".pcard__arrow").first().evaluate((el) => getComputedStyle(el).display), "none");
  await mc.locator(".pcard__slides").evaluate((el) => el.scrollTo({ left: el.clientWidth }));
  await m.waitForFunction(() => {
    const el = [...document.querySelectorAll(".pcard-wrap")].find((x) => x.textContent.includes("№77"));
    return el?.querySelectorAll(".pcard__dots span")[1]?.hasAttribute("data-on");
  });
});
