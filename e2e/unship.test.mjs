/** Заказ по ошибке отметили «В пути» — кнопка возвращает его в «Собираем», бонусы не начисляются */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { B, browser, closeDb, loginOwner, page, q } from "./helpers.mjs";

let b;
before(async () => (b = await browser()));
after(async () => {
  await b?.close();
  await closeDb();
});

test("ошибочное «В пути» отменяется: заказ снова «Собираем», можно отправить заново", async () => {
  const [o] = await q(
    `insert into "order" (id, number, customer_name, phone, email, subtotal, total, status, paid_at, shipped_at, track_number)
     values (gen_random_uuid()::text, 'AS-UNSHIP-1', 'Тест Отмена', '+79990000000', 'unship@e2e.test', 150000, 150000, 'SHIPPED', now(), now(), 'TRK-1') returning id`,
  );
  const p = await page(b, { viewport: { width: 1200, height: 900 } });
  await loginOwner(p);
  await p.goto(`${B}/admin/orders/${o.id}`);
  await p.click("button:has-text('Отменить «В пути»')");
  await p.waitForSelector("text=Готово: заказ снова в «Собираем»");
  const [r] = await q(`select status, shipped_at, track_number, bonus_credited from "order" where id = $1`, [o.id]);
  assert.equal(r.status, "ASSEMBLING");
  assert.equal(r.shipped_at, null);
  assert.equal(r.track_number, "TRK-1", "трек не стираем");
  assert.equal(r.bonus_credited, false);
  await p.reload();
  await p.waitForSelector("button:has-text('Отправлен')");
  assert.equal(await p.locator("button:has-text('Отменить «В пути»')").count(), 0);
  const [a] = await q(`select count(*)::int n from audit_log where action = 'order.unship' and entity_id = $1`, [o.id]);
  assert.equal(a.n, 1, "отмена записана в журнал");
  assert.deepEqual(p.errors, []);
});
