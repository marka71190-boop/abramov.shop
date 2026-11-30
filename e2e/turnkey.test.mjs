/** Клуб под ключ: диваны для гостей у столов, VIP-зал (санузел, зона отдыха, кальянная, дартс), смета и заявка */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { B, browser, closeDb, loginOwner, page, q } from "./helpers.mjs";

let b;
before(async () => (b = await browser()));
after(async () => {
  await b?.close();
  await closeDb();
});

test("клуб под ключ: диваны у столов и VIP-зал ставятся сами, попадают в смету и в заявку", async () => {
  const p = await page(b, { viewport: { width: 1400, height: 950 } });
  await loginOwner(p);
  // Заявка требует согласия на обработку ПДн — отмечаем в кабинете, если ещё нет
  await p.goto(`${B}/account`);
  if (p.url().includes("/consent")) {
    await p.check("input[name=pd]");
    await p.click("form button[type=submit]");
    await p.waitForURL((u) => !u.pathname.startsWith("/consent"), { timeout: 15_000 });
  }
  await p.goto(`${B}/klub-pod-klyuch`);
  await p.evaluate(() => localStorage.removeItem("as_turnkey_v1"));
  await p.reload();
  const cookie = p.locator(".cookie button").first();
  if (await cookie.isVisible().catch(() => false)) await cookie.click();
  // Зал 24 × 14 м
  await p.getByLabel("Длина, м").fill("24");
  await p.getByLabel("Длина, м").blur();
  await p.getByLabel("Ширина, м").fill("14");
  await p.getByLabel("Ширина, м").blur();
  // Ручная зона: площадь видна на плане и в списке, меняется при изменении размера
  await p.click("button:has-text('+ Бар')");
  await p.waitForSelector(".zone-areas");
  assert.match(await p.locator(".zone-areas").innerText(), /Бар\s+12,5 м²/);
  assert.match(await p.locator(".zone-areas").innerText(), /Площадь зала\s+336 м²/);
  assert.match(await p.locator(".zone-areas").innerText(), /Остаётся под столы и проходы\s+323,5 м²/);
  assert.ok((await p.locator(".turnkey__stage svg").first().innerHTML()).includes("12,5 м²"), "площадь подписана на плане");
  if (process.env.E2E_SHOTS) await p.locator(".turnkey__body").screenshot({ path: `${process.env.E2E_SHOTS}/turnkey-bar.png` });
  await p.click("button:has-text('Удалить зону')");
  assert.equal(await p.locator(".zone-areas").count(), 0);
  await p.click("button:has-text('Дальше: столы')");

  await p.getByLabel("Сколько: Русский бильярд 12 футов").selectOption("max");
  await p.locator("[aria-label='Гостей у стола'] button", { hasText: "4 гостя" }).click();
  await p.getByLabel(/VIP-зал/).check();
  await p.getByLabel("Санузел").check();
  await p.getByLabel("Зона отдыха").check();
  await p.getByLabel("+ Кальянная зона").check();
  await p.getByLabel("+ Зона для дартса").check();
  // Площадь VIP-зала: минимум подсказан, вписываем на 20 м² больше
  const minVip = Number((await p.getByLabel("Площадь VIP-зала, м²:").getAttribute("placeholder")).match(/\d+/)[0]);
  assert.ok(minVip > 20, `минимум VIP-зала: ${minVip}`);
  await p.getByLabel("Площадь VIP-зала, м²:").fill("5");
  await p.waitForSelector(`text=Меньше нельзя — будет минимум ${minVip} м²`);
  const wantVip = minVip + 20;
  await p.getByLabel("Площадь VIP-зала, м²:").fill(String(wantVip));
  // Туалет в общем зале на 3 унитаза
  await p.locator("[aria-label='Унитазов в туалете'] button", { hasText: /^3$/ }).click();
  await p.click("button:has-text('Расставить автоматически')");
  await p.waitForSelector("text=/мест для гостей/", { timeout: 30_000 });

  const meta = await p.locator(".turnkey__meta").innerText();
  const tables = Number(meta.match(/столов: (\d+)/)[1]);
  assert.ok(tables >= 2, `столы поставлены: ${meta}`);
  assert.match(meta, /в VIP — 1/);
  assert.match(meta, new RegExp(`мест для гостей: ${tables * 4}`), "у каждого стола диваны на 4 гостей");
  const svg = await p.locator(".turnkey__stage svg").first().innerHTML();
  if (process.env.E2E_SHOTS) await p.locator(".turnkey__body").screenshot({ path: `${process.env.E2E_SHOTS}/turnkey-plan.png` });
  for (const label of ["VIP-зал", "Санузел", "Зона отдыха", "Кальянная", "Дартс"]) assert.ok(svg.includes(label), `на плане: ${label}`);
  const areas = await p.locator(".zone-areas").innerText();
  const vipM2 = Number(areas.match(/VIP-зал\s+([\d,]+) м²/)[1].replace(",", "."));
  assert.ok(vipM2 >= wantVip && vipM2 < wantVip + 3, `VIP-зал ${vipM2} м² — как просили (${wantVip})`);
  assert.match(areas, /в т\. ч\. Санузел\s+3,3 м²/);
  assert.match(areas, /в т\. ч\. Кальянная\s+5 м²/);
  assert.match(areas, /Туалет · 3 унитаза\s+8,4 м²/, "туалет 3 × 1 м на 1,5 + 1,3 м прохода");
  // Нарушений отступов нет
  assert.equal(await p.locator("text=/Стол \\d+: /").count(), 0, "все столы и диваны стоят по нормам");

  // У отдельного стола — меньше гостей
  await p.locator(".turnkey__stage svg g[style*='move']").last().click({ force: true });
  await p.getByLabel("Меньше гостей").click();
  await p.waitForSelector(`text=мест для гостей: ${tables * 4 - 2}`);

  await p.click("button:has-text('Дальше: 3D и смета')");
  await p.waitForSelector(".turnkey__est");
  if (process.env.E2E_SHOTS) {
    await p.waitForTimeout(2500);
    await p.locator(".turnkey__stage").screenshot({ path: `${process.env.E2E_SHOTS}/turnkey-3d.png` });
  }
  const est = await p.locator(".turnkey__est").innerText();
  assert.match(est, /Туалет: кабина с унитазом\s*× 3/);
  assert.match(est, /Туалет: перегородки, умывальники/);
  for (const line of ["Диван для гостей, за одно место", "Журнальный столик у стола", "VIP-зал: перегородки", "Санузел в VIP-зале", "Зона отдыха в VIP", "Кальянная зона", "Зона дартса"]) assert.ok(est.includes(line), `в смете: ${line}`);
  assert.match(est, new RegExp(`Диван для гостей, за одно место\\s*× ${tables * 4 - 2}`));

  await p.getByPlaceholder("Телефон").fill("+7 900 555-44-33");
  await p.getByPlaceholder("Почта").fill("owner@e2e.test");
  await p.click("button:has-text('Получить КП')");
  await Promise.race([p.waitForURL("**/klub-pod-klyuch/KL-**", { timeout: 20_000 }), p.waitForSelector(".turnkey .form-error >> nth=-1", { timeout: 20_000 })]);
  const err = await p.locator(".turnkey form .form-error").textContent().catch(() => null);
  assert.ok(p.url().includes("/klub-pod-klyuch/KL-"), `заявка отправлена: ${err}`);
  const [r] = await q("select tables, plan, comment, estimate from turnkey_request order by created_at desc limit 1");
  assert.equal(r.tables.filter((t) => t.vip).length, 1);
  assert.ok(r.tables.every((t) => t.rot === 0), "зал 24 × 14 — все столы, и в VIP тоже, стоят вдоль длинной стены");
  assert.equal(r.tables.reduce((a, t) => a + (t.seats ?? 0), 0), tables * 4 - 2);
  assert.deepEqual(r.plan.zones.filter((z) => z.auto).map((z) => z.kind).sort(), ["DARTS", "HOOKAH", "LOUNGE", "RESTROOM", "VIP", "WC"]);
  assert.equal(r.plan.zones.find((z) => z.kind === "RESTROOM").units, 3);
  assert.match(r.comment, /VIP-зал: 1 стол\., санузел, зона отдыха, кальянная, дартс/);
  // КП с планом: диваны и VIP-зал нарисованы
  const kp = await p.locator("svg.plan-svg").innerHTML();
  assert.ok(kp.includes("VIP-зал"));
  assert.deepEqual(p.errors, []);
});
