/**
 * Жизненный цикл заказа.
 *
 *   оформление → AWAITING_PAYMENT (товар и бонусы зарезервированы)
 *     ├─ оплата прошла → PAID → ASSEMBLING → SHIPPED → DELIVERED (начисляем бонусы)
 *     └─ не оплачен вовремя / оплата отменена → CANCELLED (резерв возвращается)
 *   возврат денег → REFUNDED
 */
import "server-only";
import { cueKey, parseCueKey } from "@/lib/cue-config";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { auditSystem } from "@/lib/audit";
import { chargeGift, rechargeGift, releaseGift, splitGift, type GiftWho } from "@/lib/giftcards";
import { cdekEnabled, CDEK_IN_TRANSIT, createShipment, getShipment, parcelFor } from "@/lib/cdek";
import { tierProgress } from "@/lib/loyalty";
import { notifyOrder } from "@/lib/telegram";
import { computeQuote, type Quote, type QuoteInput } from "@/lib/pricing";
import { getSettings } from "@/lib/settings";
import type { UserRow } from "@/lib/viewer";
import { AllocError, allocate, NO_STOCK, release as releaseStock, sellAnyway, type Source } from "@/lib/site-stock";
import {
  createPayment,
  createRefund,
  fromMoney,
  getPayment,
  receiptLines,
  yookassaEnabled,
  type YkPayment,
} from "@/lib/yookassa";

/** Ошибка, текст которой можно показать покупателю. */

/** Код сборки кия без гравировки */
function withoutEngraving(key: string) {
  const sel = parseCueKey(key);
  return sel ? cueKey({ ...sel, e: undefined }) : null;
}
export class OrderError extends Error {
  constructor(
    message: string,
    public quote?: Quote,
  ) {
    super(message);
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type OrderRow = typeof s.order.$inferSelect;

function orderNumber() {
  const msk = new Date(Date.now() + 3 * 3600_000);
  const day = msk.toISOString().slice(2, 10).replace(/-/g, "");
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const tail = Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => abc[b % abc.length]).join("");
  return `AS-${day}-${tail}`;
}

const PAYMENT_STATUS = {
  pending: "PENDING",
  waiting_for_capture: "WAITING_FOR_CAPTURE",
  succeeded: "SUCCEEDED",
  canceled: "CANCELED",
} as const;

async function lockOrder(tx: Tx, id: string): Promise<OrderRow | undefined> {
  const [o] = await tx.select().from(s.order).where(eq(s.order.id, id)).for("update");
  return o;
}

// ============================================================
// Оформление
// ============================================================

export interface PlaceInput extends QuoteInput {
  name: string;
  phone: string; // уже +7XXXXXXXXXX
  email: string;
  comment?: string | null;
  referralCode?: string | null;
  expectedTotal: number;
  /** ONLINE — ЮKassa, INVOICE — счёт для организации; из-за рубежа: ROBOKASSA — Робокасса, TRANSFER — перевод на карту */
  paymentMethod?: "ONLINE" | "ROBOKASSA" | "INVOICE" | "TRANSFER";
  /** ИИН / ПИН получателя — Казахстан, Киргизия */
  recipientTin?: string | null;
}

export async function placeOrder(user: UserRow, input: PlaceInput, origin: string, who?: GiftWho) {
  const settings = await getSettings();
  const quote = await computeQuote(input, user, who);
  const d = input.delivery;

  if (!quote.lines.length) throw new OrderError("Корзина пуста", quote);
  if (quote.removed.length || quote.adjusted.length) throw new OrderError("Корзина изменилась — проверьте товары и количество", quote);
  if (input.promoCode?.trim() && quote.promoError) throw new OrderError(quote.promoError, quote);
  if (quote.wholesale.error) throw new OrderError(quote.wholesale.error, quote);
  const invoice = input.paymentMethod === "INVOICE";
  const robokassa = input.paymentMethod === "ROBOKASSA";
  const transfer = input.paymentMethod === "TRANSFER";
  const foreign = quote.foreign;
  // Россия — ЮKassa (или счёт для организации). Из-за рубежа — Робокасса или перевод на карту, со сбором
  if (!foreign && (robokassa || transfer)) throw new OrderError("Для доставки по России оплата картой, СБП или частями через ЮKassa", quote);
  if (foreign && input.paymentMethod !== foreign.method) {
    throw new OrderError(foreign.mode === "MANUAL" ? "Для этой страны — только перевод на карту после расчёта доставки" : "Выберите способ оплаты: Робокасса или перевод", quote);
  }
  if (robokassa && !(await import("@/lib/robokassa")).robokassaEnabled()) throw new OrderError("Оплата через Робокассу сейчас недоступна — выберите перевод на карту", quote);
  // Казахстан и Киргизия: ИИН / ПИН получателя для таможни
  let recipientTin: string | null = null;
  if (foreign) {
    const { checkTin, tinRule } = await import("@/lib/countries");
    if (tinRule(foreign.code)) {
      const r = checkTin(foreign.code, input.recipientTin ?? "");
      if ("error" in r) throw new OrderError(r.error, quote);
      recipientTin = r.tin;
    }
  }
  if (transfer && !settings.foreign.transferDetails.trim()) throw new OrderError("Оплата переводом сейчас недоступна — напишите нам, оформим заказ вручную", quote);
  if (invoice && !quote.wholesale.invoice) throw new OrderError("Оплата по счёту — только для одобренных организаций", quote);
  if (invoice && input.giftCode?.trim()) throw new OrderError("Подарочным сертификатом можно заплатить только картой", quote);
  const org = invoice || quote.wholesale.sum > 0 ? await import("@/lib/wholesale").then((m) => m.approvedOrg(user)) : null;
  if (input.giftCode?.trim() && quote.giftError) throw new OrderError(quote.giftError, quote);
  if (!d) throw new OrderError("Выберите способ доставки", quote);
  if (quote.shippingError || !quote.shipping) throw new OrderError(quote.shippingError ?? "Не удалось рассчитать доставку", quote);
  // Самовывоз из клуба: адрес — клуба, СДЭК не нужен
  const club = d.type === "PICKUP" ? await import("@/lib/clubs").then((m) => m.getClub(d.clubId)) : null;
  if (d.type === "PICKUP") {
    if (!club) throw new OrderError("Выберите клуб, где заберёте заказ", quote);
  } else if (d.type === "MANUAL") {
    if (foreign?.mode !== "MANUAL") throw new OrderError("Выберите город доставки", quote);
    if (!d.cityName?.trim() || !d.address?.trim()) throw new OrderError("Укажите город и адрес доставки", quote);
  } else {
    if (cdekEnabled() && !d.cityCode) throw new OrderError("Выберите город доставки", quote);
    if (d.type === "PVZ" && !d.pvzCode && cdekEnabled()) throw new OrderError("Выберите пункт выдачи СДЭК", quote);
    if (d.type === "COURIER" && !d.address?.trim()) throw new OrderError("Укажите адрес для курьера", quote);
    if (!cdekEnabled() && !d.cityName?.trim()) throw new OrderError("Укажите город", quote);
  }
  // Покупатель подтверждает сумму к оплате (за вычетом сертификата)
  if (quote.payable !== input.expectedTotal) throw new OrderError("Сумма заказа изменилась — проверьте итог и подтвердите ещё раз", quote);

  // Перевод ждём дольше; если доставку ещё считает менеджер — срок продлится, когда он впишет сумму
  const waitMs = invoice
    ? settings.b2b.invoiceDays * 86400_000
    : transfer
      ? Math.max(1, settings.foreign.paymentDays) * 86400_000
      : settings.checkout.paymentMinutes * 60_000;
  const expiresAt = new Date(Date.now() + waitMs);
  const address = club ? `${club.name}, ${club.address}` : d.type === "PVZ" ? (d.pvzAddress ?? null) : (d.address?.trim() ?? null);

  const order = await db.transaction(async (tx) => {
    // 0. Заказы одного покупателя оформляются по очереди: лимиты промокода «на покупателя»,
    //    «только первый заказ» и код друга проверяются ниже уже без гонки двух вкладок
    await tx.select({ id: s.user.id }).from(s.user).where(eq(s.user.id, user.id)).for("update");

    // 1. Резервируем товар: сначала склад, потом клубы; остаток не может уйти в минус
    const number = orderNumber();
    const anyway = settings.stock.sellAnyway;
    const sourcesByLine = new Map<number, Source[]>();
    const special = new Map(
      (
        await tx
          .select({ id: s.product.id, isUnique: s.product.isUnique, isLimited: s.product.isLimited })
          .from(s.product)
          .where(and(inArray(s.product.id, quote.lines.map((l) => l.productId).filter(Boolean) as string[]), or(eq(s.product.isUnique, true), eq(s.product.isLimited, true))))
      ).map((r) => [r.id, r] as const),
    );
    for (const [i, l] of quote.lines.entries()) {
      if (l.spec) continue; // кий на заказ — делаем под покупателя, остатка нет
      try {
        sourcesByLine.set(i, await allocate(tx, l.variantRef ?? l.variantId, l.qty, { anyway: anyway && !special.get(l.productId)?.isLimited, unique: !!special.get(l.productId)?.isUnique, name: l.variantName ? `${l.name} · ${l.variantName}` : l.name, note: `Заказ ${number}` }));
      } catch (e) {
        if (e instanceof AllocError) throw new OrderError(e.message);
        throw e;
      }
    }

    // 2. Промокод: лимит использований проверяем атомарно
    let promoId: string | null = null;
    if (quote.promo) {
      const r = await tx
        .update(s.promoCode)
        .set({ usedCount: sql`${s.promoCode.usedCount} + 1` })
        .where(
          and(
            eq(s.promoCode.code, quote.promo.code),
            eq(s.promoCode.isActive, true),
            or(isNull(s.promoCode.maxUses), lt(s.promoCode.usedCount, s.promoCode.maxUses)),
          ),
        )
        .returning({ id: s.promoCode.id, maxUsesPerUser: s.promoCode.maxUsesPerUser, firstOrderOnly: s.promoCode.firstOrderOnly });
      if (!r.length) throw new OrderError("Промокод больше не действует");
      promoId = r[0].id;
      if (r[0].maxUsesPerUser != null) {
        const [{ n }] = await tx
          .select({ n: count() })
          .from(s.promoUsage)
          .innerJoin(s.order, eq(s.order.id, s.promoUsage.orderId))
          .where(and(eq(s.promoUsage.promoId, promoId), eq(s.promoUsage.userId, user.id), ne(s.order.status, "CANCELLED")));
        if (n >= r[0].maxUsesPerUser) throw new OrderError("Вы уже использовали этот промокод");
      }
      if (r[0].firstOrderOnly && (await tx.$count(s.order, and(eq(s.order.userId, user.id), ne(s.order.status, "CANCELLED")))) > 0) {
        throw new OrderError("Промокод действует только на первый заказ");
      }
    }

    // 3. Бонусы
    const spentBonus = quote.bonus.spent / 100;
    if (spentBonus > 0) {
      const r = await tx
        .update(s.user)
        .set({ bonusBalance: sql`${s.user.bonusBalance} - ${spentBonus}` })
        .where(and(eq(s.user.id, user.id), gte(s.user.bonusBalance, spentBonus)))
        .returning({ id: s.user.id });
      if (!r.length) throw new OrderError("Бонусов на счёте меньше, чем нужно. Обновите страницу");
    }

    // 4. Код друга — только к первому заказу и если ещё не указан
    const code = input.referralCode?.trim().toUpperCase();
    if (code && !user.referredById && code !== user.referralCode) {
      const friend = await tx.query.user.findFirst({ where: eq(s.user.referralCode, code), columns: { id: true } });
      const before = await tx.$count(s.order, eq(s.order.userId, user.id));
      if (friend && friend.id !== user.id && before === 0) {
        await tx.update(s.user).set({ referredById: friend.id }).where(eq(s.user.id, user.id));
      }
    }
    if (!user.phone) await tx.update(s.user).set({ phone: input.phone }).where(eq(s.user.id, user.id));

    // 5. Заказ
    const [o] = await tx
      .insert(s.order)
      .values({
        number,
        userId: user.id,
        status: "AWAITING_PAYMENT",
        customerName: input.name,
        phone: input.phone,
        email: input.email,
        comment: input.comment?.trim() || null,
        subtotal: quote.subtotal,
        discount: quote.discount,
        bundleDiscount: quote.bundleDiscount,
        bonusSpent: quote.bonus.spent,
        shippingCost: quote.shipping!.cost,
        deliveryCost: quote.shipping!.carrierCost ?? null,
        total: quote.total,
        giftCardAmount: quote.gift?.applied ?? 0,
        bonusAccrued: quote.accrue,
        promoCodeId: promoId,
        paymentMethod: invoice ? "INVOICE" : robokassa ? "ROBOKASSA" : transfer ? "TRANSFER" : "ONLINE",
        country: foreign?.code ?? "RU",
        countryName: foreign?.mode === "MANUAL" ? foreign.name : null,
        foreignFee: foreign?.fee ?? 0,
        recipientTin,
        foreignPercent: foreign?.percent ?? 0,
        shippingPending: !!quote.shipping!.pending,
        organizationId: org?.id ?? null,
        deliveryType: d.type,
        city: club ? club.city : d.cityName?.trim() || null,
        cdekCityCode: club ? null : (d.cityCode ?? null),
        postalCode: club ? null : (d.postalCode ?? null),
        address,
        cdekPvzCode: d.type === "PVZ" ? (d.pvzCode ?? null) : null,
        pickupClubId: club?.id ?? null,
        deliveryTariff: quote.shipping!.tariff,
        deliveryDays: quote.shipping!.days,
        // Доставку считает менеджер — срок оплаты пойдёт, когда он впишет сумму
        expiresAt: quote.shipping!.pending ? null : expiresAt,
      })
      .returning();

    await tx.insert(s.orderItem).values(
      quote.lines.map((l, i) => ({
        orderId: o.id,
        sources: sourcesByLine.get(i) ?? null,
        productId: l.productId,
        variantId: l.spec ? null : (l.variantRef ?? l.variantId),
        wholesale: !!l.wholesale,
        name: l.variantName ? `${l.name} · ${l.variantName}` : l.name,
        price: l.price,
        quantity: l.qty,
        spec: l.spec ?? null,
        // Код сборки без гравировки (гравировка — имя покупателя, в галерею не попадает)
        cueKey: l.spec ? withoutEngraving(l.variantId) : null,
        // Себестоимость на момент заказа — для отчёта о прибыли
        unitCost: l.spec ? null : sql<number>`(select ${s.productVariant.costPrice} from ${s.productVariant} where ${s.productVariant.id} = ${l.variantRef ?? l.variantId})`,
      })),
    );
    if (promoId) await tx.insert(s.promoUsage).values({ promoId, userId: user.id, orderId: o.id });
    // Сертификат: списываем атомарно — им могли заплатить в соседней вкладке
    if (quote.gift && quote.gift.applied > 0 && !(await chargeGift(tx, quote.gift.code, o.id, quote.gift.applied))) {
      throw new OrderError("Баланс сертификата изменился — обновите страницу");
    }
    // Корзина на сервере опустела; если до этого напоминали о ней — заказ «вернулся» после напоминания
    await tx
      .update(s.savedCart)
      .set({
        items: [],
        updatedAt: new Date(),
        recoveredAt: sql`case when ${s.savedCart.remindedAt} > now() - interval '7 days' then now() else ${s.savedCart.recoveredAt} end`,
      })
      .where(eq(s.savedCart.userId, user.id));
    if (spentBonus > 0) {
      await tx.insert(s.bonusTransaction).values({
        userId: user.id,
        amount: -spentBonus,
        reason: "ORDER_SPEND",
        orderId: o.id,
        comment: `Оплата заказа ${o.number}`,
      });
    }
    return o;
  });

  // Остатки: предупредить админов, если что-то заканчивается (не задерживает покупателя)
  void import("@/lib/low-stock").then((m) => m.checkLowStock(quote.lines.filter((l) => !l.spec).map((l) => l.variantRef ?? l.variantId))).catch((e) => console.error("[stock] low:", e));

  // 6. Платёж. Сертификат покрыл всё — платить онлайн нечего
  const payable = order.total - order.giftCardAmount;
  if (payable <= 0) {
    await markPaid(order.id, "giftcard");
    return { number: order.number, payUrl: `/order/${order.number}?from=pay` };
  }
  // Счёт для организации: ЮKassa не нужна, оплату отметят в админке
  if (invoice) {
    void import("@/lib/invoice").then((m) => m.invoiceCreated(order.id)).catch((e) => console.error("[invoice]", e));
    return { number: order.number, payUrl: `/order/${order.number}?invoice=1` };
  }
  // Перевод на карту или доставку ещё считает менеджер: реквизиты (или «ждите расчёт») — в письме и на странице заказа
  if (transfer || order.shippingPending) {
    void import("@/lib/transfer").then((m) => m.transferCreated(order.id)).catch((e) => console.error("[transfer]", e));
    return { number: order.number, payUrl: `/order/${order.number}?transfer=1` };
  }
  // Робокасса: страница-прокладка отправляет форму оплаты (POST — чек может быть длинным)
  if (robokassa) return { number: order.number, payUrl: `/pay/robokassa/${order.number}` };
  if (!yookassaEnabled()) return { number: order.number, payUrl: `/order/${order.number}` };
  try {
    const items = quote.lines.map((l) => ({ name: l.variantName ? `${l.name}, ${l.variantName}` : l.name, price: l.price, quantity: l.qty }));
    const cash = splitGift(order);
    const p = await createPayment({
      orderId: order.id,
      number: order.number,
      amount: payable,
      returnUrl: `${origin}/order/${order.number}?from=pay`,
      customer: { email: order.email, phone: order.phone },
      receipt: receiptLines(items, cash.cashGoods, cash.cashShip),
    });
    await db.insert(s.payment).values({
      orderId: order.id,
      externalId: p.id,
      status: PAYMENT_STATUS[p.status],
      amount: payable,
      confirmationUrl: p.confirmation!.confirmation_url!,
      raw: p,
    });
    return { number: order.number, payUrl: p.confirmation!.confirmation_url! };
  } catch (e) {
    console.error(`[orders] Платёж для ${order.number} не создан:`, e);
    await cancelOrder(order.id, "Платёжная система не ответила", null);
    throw new OrderError("Платёжная система не ответила. Попробуйте ещё раз через минуту — товар снова в корзине");
  }
}

// ============================================================
// Оплата
// ============================================================

/** Что уже вернули по заявкам на возврат (часть заказа): полный возврат не должен повторить это. */
interface Returned {
  restocked: Map<string, number>; // позиция заказа → сколько штук уже на складе
  bonusBack: number; // бонусов, которыми платили, уже вернули на счёт
  accruedBack: number; // начисленных за заказ бонусов уже списали
  money: number; // копейки, уже вернули деньгами (и вычли из суммы покупок)
}
const NOTHING_RETURNED: Returned = { restocked: new Map(), bonusBack: 0, accruedBack: 0, money: 0 };

async function returnedByRequests(tx: Tx, orderId: string): Promise<Returned> {
  // По очереди: внутри транзакции у базы одно соединение
  const restocked = await tx
    .select({ orderItemId: s.returnItem.orderItemId, qty: sql<number>`sum(${s.returnItem.quantity})::int` })
    .from(s.returnItem)
    .innerJoin(s.returnRequest, eq(s.returnRequest.id, s.returnItem.requestId))
    .where(and(eq(s.returnRequest.orderId, orderId), eq(s.returnRequest.restocked, true)))
    .groupBy(s.returnItem.orderItemId);
  const [done] = await tx
    .select({
      bonusBack: sql<number>`coalesce(sum(${s.returnRequest.bonusReturned}), 0)::int`,
      money: sql<number>`coalesce(sum(${s.returnRequest.refundAmount}), 0)::int`,
    })
    .from(s.returnRequest)
    .where(and(eq(s.returnRequest.orderId, orderId), eq(s.returnRequest.status, "COMPLETED")));
  // Списания начисленных бонусов по заявкам — отрицательные «Возврат» по этому заказу
  const [accrued] = await tx
    .select({ n: sql<number>`coalesce(-sum(${s.bonusTransaction.amount}), 0)::int` })
    .from(s.bonusTransaction)
    .where(and(eq(s.bonusTransaction.orderId, orderId), eq(s.bonusTransaction.reason, "REFUND"), lt(s.bonusTransaction.amount, 0)));
  return {
    restocked: new Map(restocked.map((r) => [r.orderItemId, Number(r.qty)])),
    bonusBack: Number(done?.bonusBack ?? 0),
    accruedBack: Number(accrued?.n ?? 0),
    money: Number(done?.money ?? 0),
  };
}

/** Возвращает резерв: товар на склад, бонусы на счёт, промокод — снова доступен. */
async function release(tx: Tx, o: OrderRow, restock: boolean, already: Returned = NOTHING_RETURNED) {
  if (restock) {
    const items = await tx.select().from(s.orderItem).where(eq(s.orderItem.orderId, o.id));
    for (const i of items) {
      const qty = i.quantity - (already.restocked.get(i.id) ?? 0);
      if (!i.variantId || qty <= 0) continue;
      await releaseStock(tx, i.variantId, qty, i.sources, `Отмена заказа ${o.number}`);
    }
  }
  const n = o.bonusSpent / 100 - already.bonusBack;
  if (n > 0 && o.userId) {
    await tx.update(s.user).set({ bonusBalance: sql`${s.user.bonusBalance} + ${n}` }).where(eq(s.user.id, o.userId));
    await tx.insert(s.bonusTransaction).values({ userId: o.userId, amount: n, reason: "REFUND", orderId: o.id, comment: `Возврат бонусов за заказ ${o.number}` });
  }
  if (o.promoCodeId) {
    await tx
      .update(s.promoCode)
      .set({ usedCount: sql`greatest(${s.promoCode.usedCount} - 1, 0)` })
      .where(eq(s.promoCode.id, o.promoCodeId));
    await tx.delete(s.promoUsage).where(eq(s.promoUsage.orderId, o.id));
  }
  // Подарочный сертификат: сумма возвращается на сертификат
  if (o.giftCardAmount > 0) await releaseGift(tx, o.id);
}

export async function markPaid(orderId: string, source: string) {
  const anyway = await sellAnyway(); // до транзакции: внутри неё — только запросы через tx
  const changed = await db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (!o) return false;
    if (o.status === "AWAITING_PAYMENT") {
      await tx.update(s.order).set({ status: "PAID", paidAt: new Date() }).where(eq(s.order.id, o.id));
      return true;
    }
    if (o.status !== "CANCELLED") return false; // уже оплачен

    // Деньги пришли после автоотмены: снова резервируем то, что получится, и предупреждаем админов
    const problems: string[] = [];
    const items = await tx.select().from(s.orderItem).where(eq(s.orderItem.orderId, o.id));
    for (const i of items) {
      if (!i.variantId) continue;
      // Снова резервируем со склада и клубов; не хватило — берём что есть и предупреждаем
      try {
        const src = await allocate(tx, i.variantId, i.quantity, { anyway: true, name: i.name, note: `Заказ ${o.number}: оплата после отмены` });
        await tx.update(s.orderItem).set({ sources: src }).where(eq(s.orderItem.id, i.id));
        const missing = src.filter((x) => x.clubId === NO_STOCK).reduce((a, x) => a + x.qty, 0);
        if (missing && !anyway) problems.push(`не хватило товара «${i.name}» (${missing} шт)`);
      } catch {
        problems.push(`не хватило товара «${i.name}»`);
      }
    }
    if (o.bonusSpent > 0 && o.userId) {
      const n = o.bonusSpent / 100;
      const r = await tx
        .update(s.user)
        .set({ bonusBalance: sql`${s.user.bonusBalance} - ${n}` })
        .where(and(eq(s.user.id, o.userId), gte(s.user.bonusBalance, n)))
        .returning({ id: s.user.id });
      if (r.length) await tx.insert(s.bonusTransaction).values({ userId: o.userId, amount: -n, reason: "ORDER_SPEND", orderId: o.id, comment: `Оплата заказа ${o.number}` });
      else problems.push("бонусы клиента уже потрачены");
    }
    if (o.giftCardAmount > 0 && !(await rechargeGift(tx, o.id))) problems.push("сертификат уже потрачен");
    // Промокод: при отмене его использование сняли — заказ всё-таки оплачен, снова учитываем
    if (o.promoCodeId) {
      await tx.update(s.promoCode).set({ usedCount: sql`${s.promoCode.usedCount} + 1` }).where(eq(s.promoCode.id, o.promoCodeId));
      await tx.insert(s.promoUsage).values({ promoId: o.promoCodeId, userId: o.userId, orderId: o.id });
    }
    await tx
      .update(s.order)
      .set({ status: "PAID", paidAt: new Date(), cancelReason: problems.length ? `Оплата пришла после отмены: ${problems.join(", ")}` : null })
      .where(eq(s.order.id, o.id));
    await tx.insert(s.auditLog).values({ actorId: null, action: "order.late_payment", entity: "order", entityId: o.id, details: { source, problems } });
    return true;
  });
  if (changed) {
    // Кий на заказ: этап «Принят в работу»
    await import("@/lib/production").then((m) => m.onOrderPaid(orderId)).catch((e) => console.error("[production]", e));
    await notifyOrder(orderId, "paid");
  }
}

/** Применяет актуальный статус платежа из ЮKassa (уведомление, возврат с оплаты, фоновая проверка). */
export async function applyPayment(p: YkPayment, source: string) {
  const row = await db.query.payment.findFirst({ where: eq(s.payment.externalId, p.id) });
  if (!row) return null;
  if (row.status !== "REFUNDED") {
    await db.update(s.payment).set({ status: PAYMENT_STATUS[p.status], raw: p }).where(eq(s.payment.id, row.id));
  }
  if (p.status === "succeeded" && fromMoney(p.amount) >= row.amount) await markPaid(row.orderId, source);
  if (p.status === "canceled") {
    const reason = p.cancellation_details?.reason === "expired_on_confirmation" ? "Время на оплату истекло" : "Оплата не прошла";
    await cancelOrder(row.orderId, reason, null, { onlyIfAwaiting: true });
  }
  return row.orderId;
}

/** Проверить оплату заказа прямо сейчас (покупатель вернулся со страницы оплаты). */
export async function syncPayment(orderId: string) {
  const row = await db.query.payment.findFirst({
    where: and(eq(s.payment.orderId, orderId), inArray(s.payment.status, ["PENDING", "WAITING_FOR_CAPTURE"])),
    orderBy: desc(s.payment.createdAt),
  });
  if (!row) return;
  try {
    if (row.provider === "robokassa") {
      const rk = await import("@/lib/robokassa");
      if (!rk.robokassaEnabled()) return;
      const st = await rk.opState(Number(row.externalId));
      if (st.state === "paid") await applyRobokassaPaid(row.externalId, st.sum ?? row.amount, "robokassa:sync");
      return;
    }
    if (!yookassaEnabled()) return;
    await applyPayment(await getPayment(row.externalId), "sync");
  } catch (e) {
    console.error("[orders] syncPayment:", e);
  }
}

/**
 * Робокасса сообщила об оплате (Result URL или проверка статуса). Сумма меньше счёта — не засчитываем,
 * сообщаем админам. Повторный вызов безопасен.
 */
export async function applyRobokassaPaid(invId: string, paidKop: number, source: string) {
  const row = await db.query.payment.findFirst({ where: and(eq(s.payment.provider, "robokassa"), eq(s.payment.externalId, invId)) });
  if (!row) return null;
  // Счёт в валюте: Робокасса может прислать сумму и в валюте счёта, и пересчитанную в рубли по своему курсу.
  // Подпись уведомления проверена Паролем #2 — здесь только защита от явной недоплаты.
  // Что пришло — валюта или рубли — видно по величине: рубль от доллара, евро и тенге отличается в разы.
  let enough = paidKop >= row.amount;
  if (row.currency && row.currencyAmount) {
    const cur = row.currencyAmount;
    const inCurrency = paidKop >= cur * 0.67 && paidKop <= cur * 1.5;
    enough = inCurrency ? paidKop >= cur - 1 : paidKop >= Math.floor(row.amount * 0.95);
  }
  if (!enough) {
    console.error(`[robokassa] счёт ${invId}: оплачено ${paidKop} из ${row.amount}`);
    const { notifyAdmins } = await import("@/lib/telegram");
    await notifyAdmins(`⚠️ Робокасса: по счёту ${invId} пришло меньше суммы заказа. Проверьте в кабинете Робокассы.`).catch(() => {});
    return row.orderId;
  }
  if (row.status === "PENDING") await db.update(s.payment).set({ status: "SUCCEEDED", raw: { source, paid: paidKop, at: new Date().toISOString() } }).where(eq(s.payment.id, row.id));
  await markPaid(row.orderId, source);
  return row.orderId;
}

/** Новая ссылка на оплату, если покупатель закрыл страницу ЮKassa. */
export async function getPayUrl(orderId: string) {
  const o = await db.query.order.findFirst({ where: eq(s.order.id, orderId), columns: { paymentMethod: true, number: true } });
  if (o?.paymentMethod === "ROBOKASSA") return `/pay/robokassa/${o.number}`;
  const row = await db.query.payment.findFirst({
    where: and(eq(s.payment.orderId, orderId), eq(s.payment.status, "PENDING")),
    orderBy: desc(s.payment.createdAt),
  });
  return row?.confirmationUrl ?? null;
}

// ============================================================
// Отмена, возврат, доставка
// ============================================================

export async function cancelOrder(orderId: string, reason: string, actorId: string | null, opts: { onlyIfAwaiting?: boolean } = {}) {
  const done = await db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (!o) return false;
    if (opts.onlyIfAwaiting && o.status !== "AWAITING_PAYMENT") return false;
    if (o.status === "CANCELLED" || o.status === "REFUNDED") return false;
    if (o.status !== "AWAITING_PAYMENT") throw new OrderError("Заказ уже оплачен — чтобы отменить, оформите возврат денег");
    await release(tx, o, true);
    await tx.update(s.order).set({ status: "CANCELLED", cancelReason: reason }).where(eq(s.order.id, o.id));
    await tx.insert(s.auditLog).values({ actorId, action: "order.cancel", entity: "order", entityId: o.id, details: { reason } });
    return true;
  });
  // Покупатель отменил сам — сообщение ему не нужно
  if (done && reason !== "Отменён покупателем") await notifyOrder(orderId, "cancelled");
  return done;
}

export async function refundOrder(orderId: string, actorId: string, opts: { restock: boolean; reason: string }) {
  const o = await db.query.order.findFirst({ where: eq(s.order.id, orderId), with: { items: true, payments: true } });
  if (!o) throw new OrderError("Заказ не найден");
  if (!["PAID", "ASSEMBLING", "SHIPPED", "DELIVERED"].includes(o.status)) throw new OrderError("Вернуть деньги можно только по оплаченному заказу");

  const pay = o.payments.find((p) => p.status === "SUCCEEDED");
  let refunded = 0;
  if (pay?.provider === "robokassa") {
    // У Робокассы возврат делается в личном кабинете — здесь только отмечаем
    refunded = pay.amount - pay.refundedAmount;
  } else if (pay) {
    const amount = pay.amount - pay.refundedAmount;
    const items = o.items.map((i) => ({ name: i.name, price: i.price, quantity: i.quantity }));
    // Возвращаем деньгами только то, что платили онлайн; часть сертификата вернётся на сертификат
    const cash = splitGift(o);
    const r = await createRefund({
      paymentId: pay.externalId,
      amount,
      orderId: o.id,
      customer: { email: o.email, phone: o.phone },
      receipt: receiptLines(items, cash.cashGoods, cash.cashShip),
    });
    if (r.status === "canceled") throw new OrderError("ЮKassa отклонила возврат. Проверьте баланс магазина в ЮKassa");
    refunded = amount;
  } else if (o.paymentMethod === "TRANSFER" || o.paymentMethod === "INVOICE") {
    // Перевод на карту и оплата по счёту: деньги возвращают вручную, здесь только отмечаем
  } else if (yookassaEnabled() && o.giftCardAmount < o.total) {
    throw new OrderError("Не найден успешный платёж по заказу");
  }

  const done = await db.transaction(async (tx) => {
    const cur = await lockOrder(tx, o.id);
    if (!cur || cur.status === "REFUNDED") return false;
    if (pay) {
      await tx
        .update(s.payment)
        .set({ status: "REFUNDED", refundedAmount: pay.refundedAmount + refunded })
        .where(eq(s.payment.id, pay.id));
    }
    // Часть заказа могли уже вернуть по заявке — товар, бонусы и сумму покупок второй раз не трогаем
    const already = await returnedByRequests(tx, cur.id);
    await release(tx, cur, opts.restock, already);
    if (cur.bonusCredited && cur.userId) {
      const n = Math.max(0, cur.bonusAccrued / 100 - already.accruedBack);
      await tx
        .update(s.user)
        .set({
          bonusBalance: sql`greatest(${s.user.bonusBalance} - ${n}, 0)`,
          totalSpent: sql`greatest(${s.user.totalSpent} - ${Math.max(0, cur.total - cur.shippingCost - already.money)}, 0)`,
        })
        .where(eq(s.user.id, cur.userId));
      if (n > 0) {
        await tx.insert(s.bonusTransaction).values({
          userId: cur.userId,
          amount: -n,
          reason: "REFUND",
          orderId: cur.id,
          comment: `Списание бонусов за возвращённый заказ ${cur.number}`,
        });
      }
    }
    await tx.update(s.order).set({ status: "REFUNDED", cancelReason: opts.reason }).where(eq(s.order.id, cur.id));
    await tx.insert(s.auditLog).values({ actorId, action: "order.refund", entity: "order", entityId: cur.id, details: { amount: refunded, ...opts } });
    return true;
  });
  if (done) await notifyOrder(o.id, "refunded");
}

export async function markDelivered(orderId: string, actorId: string | null) {
  const settings = await getSettings();
  let delivered = false;
  await db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (!o || o.status === "DELIVERED" || o.status === "CANCELLED" || o.status === "REFUNDED") return;
    delivered = true;
    if (o.status === "AWAITING_PAYMENT") throw new OrderError("Заказ ещё не оплачен");
    await tx.update(s.order).set({ status: "DELIVERED", deliveredAt: new Date(), bonusCredited: true }).where(eq(s.order.id, o.id));
    await tx.insert(s.auditLog).values({ actorId, action: "order.delivered", entity: "order", entityId: o.id, details: null });
    if (o.bonusCredited || !o.userId) return;

    // Бонусы и уровень — только за полученный заказ
    const n = o.bonusAccrued / 100;
    const expiresAt = settings.loyalty.expiryDays > 0 ? new Date(Date.now() + settings.loyalty.expiryDays * 86400_000) : null;
    const [u] = await tx
      .update(s.user)
      .set({ bonusBalance: sql`${s.user.bonusBalance} + ${n}`, totalSpent: sql`${s.user.totalSpent} + ${o.total - o.shippingCost}` })
      .where(eq(s.user.id, o.userId))
      .returning();
    if (n > 0) {
      await tx.insert(s.bonusTransaction).values({ userId: o.userId, amount: n, reason: "ORDER_ACCRUAL", orderId: o.id, comment: `Бонусы за заказ ${o.number}`, expiresAt });
    }
    const tier = tierProgress(Math.floor(u.totalSpent / 100), settings.loyalty).current;
    if (tier !== u.tier) await tx.update(s.user).set({ tier }).where(eq(s.user.id, u.id));

    // Приведи друга: бонус пригласившему за первый полученный заказ
    if (u.referredById && settings.loyalty.referralBonus > 0) {
      const [{ n: delivered }] = await tx
        .select({ n: count() })
        .from(s.order)
        .where(and(eq(s.order.userId, u.id), eq(s.order.status, "DELIVERED"), ne(s.order.id, o.id)));
      if (delivered === 0) {
        const bonus = settings.loyalty.referralBonus;
        await tx.update(s.user).set({ bonusBalance: sql`${s.user.bonusBalance} + ${bonus}` }).where(eq(s.user.id, u.referredById));
        await tx.insert(s.bonusTransaction).values({ userId: u.referredById, amount: bonus, reason: "REFERRAL", orderId: o.id, comment: `Друг ${u.name} получил первый заказ`, expiresAt });
      }
    }
  });
  if (delivered) await notifyOrder(orderId, "delivered");
}

export async function setStatus(orderId: string, status: "PAID" | "ASSEMBLING" | "SHIPPED", actorId: string, track?: string | null) {
  // Статус приходит из формы: отмена, возврат и получение — только своими функциями (склад, бонусы, деньги)
  if (!["PAID", "ASSEMBLING", "SHIPPED"].includes(status)) throw new OrderError("Неизвестный статус");
  const o = await db.query.order.findFirst({ where: eq(s.order.id, orderId) });
  if (!o) throw new OrderError("Заказ не найден");
  if (["AWAITING_PAYMENT", "CANCELLED", "REFUNDED", "DELIVERED"].includes(o.status)) throw new OrderError("Этот заказ нельзя перевести в такой статус");
  await db
    .update(s.order)
    .set({
      status,
      ...(status === "SHIPPED" ? { shippedAt: o.shippedAt ?? new Date() } : {}),
      ...(track !== undefined ? { trackNumber: track || null } : {}),
    })
    .where(eq(s.order.id, orderId));
  await auditSystem(actorId, "order.status", "order", orderId, { status, track });
  if (status === "SHIPPED" && o.status !== "SHIPPED") await notifyOrder(orderId, "shipped");
}

/** «Отправлен» нажали по ошибке: заказ возвращается в «Собираем». Деньги, склад и бонусы не трогаем —
 *  при отправке они не менялись. Трек оставляем: если его вписали руками, он пригодится при настоящей отправке. */
export async function undoShipped(orderId: string, actorId: string) {
  const o = await db.query.order.findFirst({ where: eq(s.order.id, orderId) });
  if (!o) throw new OrderError("Заказ не найден");
  if (o.status !== "SHIPPED") throw new OrderError("Отменить можно только статус «В пути»");
  await db.update(s.order).set({ status: "ASSEMBLING", shippedAt: null }).where(and(eq(s.order.id, orderId), eq(s.order.status, "SHIPPED")));
  await auditSystem(actorId, "order.unship", "order", orderId, { was: "SHIPPED", shippedAt: o.shippedAt });
}

// ============================================================
// СДЭК
// ============================================================

/**
 * Где лежит товар заказа: основной склад, клубы, «нет на остатке».
 * Кий на заказ и старые заказы (без отметки) — основной склад.
 */
export function orderSources(items: { sources: Source[] | null; spec: string | null; variantId: string | null }[]) {
  const clubs = new Set<string>();
  let main = false;
  let missing = 0;
  for (const i of items) {
    if (!i.sources?.length) {
      main = true;
      continue;
    }
    for (const x of i.sources) {
      if (x.clubId === NO_STOCK) missing += x.qty;
      else if (x.clubId) clubs.add(x.clubId);
      else main = true;
    }
  }
  return { clubs: [...clubs], main, missing };
}

/** Товар из клуба привезём на основной склад сами: в заказе отмечаем, что всё собирается на складе */
export async function collectToMain(orderId: string, actorId: string) {
  const o = await db.query.order.findFirst({ where: eq(s.order.id, orderId), with: { items: true } });
  if (!o) throw new OrderError("Заказ не найден");
  if (o.cdekOrderUuid) throw new OrderError("Отправление уже создано");
  const was = orderSources(o.items).clubs;
  if (!was.length) throw new OrderError("Весь товар уже на основном складе");
  await db.transaction(async (tx) => {
    for (const i of o.items) {
      if (!i.sources?.some((x) => x.clubId && x.clubId !== NO_STOCK)) continue;
      const merged: Source[] = [];
      for (const x of i.sources) {
        const to = x.clubId === NO_STOCK ? NO_STOCK : null;
        const m = merged.find((y) => y.clubId === to);
        if (m) m.qty += x.qty;
        else merged.push({ clubId: to, qty: x.qty });
      }
      await tx.update(s.orderItem).set({ sources: merged }).where(eq(s.orderItem.id, i.id));
    }
    await tx.update(s.order).set({ shipFromClubId: null }).where(eq(s.order.id, o.id));
  });
  await auditSystem(actorId, "order.collect_main", "order", o.id, { clubs: was });
}

/** Ближайший день, когда курьер СДЭК может приехать в клуб: завтра, воскресенье — в понедельник */
export function pickupDay(now = new Date()) {
  const msk = new Date(now.toLocaleString("en-US", { timeZone: "Europe/Moscow" }));
  msk.setDate(msk.getDate() + 1);
  if (msk.getDay() === 0) msk.setDate(msk.getDate() + 1);
  return `${msk.getFullYear()}-${String(msk.getMonth() + 1).padStart(2, "0")}-${String(msk.getDate()).padStart(2, "0")}`;
}

export async function shipWithCdek(orderId: string, actorId: string) {
  const settings = await getSettings();
  const o = await db.query.order.findFirst({ where: eq(s.order.id, orderId), with: { items: { with: { product: true } } } });
  if (!o) throw new OrderError("Заказ не найден");
  if (!["PAID", "ASSEMBLING"].includes(o.status)) throw new OrderError("Отправление создаётся для оплаченного заказа");
  if (o.cdekOrderUuid) throw new OrderError("Отправление уже создано");
  if (!o.cdekCityCode) throw new OrderError("В заказе нет кода города СДЭК — создайте отправление в личном кабинете СДЭК вручную");

  // Откуда отправляем: товар в одном клубе — курьер СДЭК заберёт из клуба
  const where = orderSources(o.items);
  if (where.missing > 0) throw new OrderError(`В заказе есть товар «нет на остатке» (${where.missing} шт). Найдите его и поправьте остатки, потом создайте отправление`);
  if (where.clubs.length > 1 || (where.clubs.length === 1 && where.main))
    throw new OrderError("Товар лежит в разных местах. Привезите всё на основной склад и нажмите «Соберём на основном складе», потом создайте отправление");
  const club = where.clubs.length ? await import("@/lib/clubs").then((m) => m.getClub(where.clubs[0])) : null;
  if (where.clubs.length && !club) throw new OrderError("Клуб, где лежит товар, не найден");
  let from: { cityCode: number; address: string; contact: string; phone: string } | null = null;
  if (club) {
    const { findCities } = await import("@/lib/cdek");
    const city = (await findCities(club.city))[0];
    if (!city) throw new OrderError(`СДЭК не нашёл город клуба «${club.city}»`);
    if (!club.phone) throw new OrderError(`У клуба «${club.name}» не указан телефон — курьеру СДЭК нужен телефон. Впишите его в «Клубы»`);
    from = { cityCode: city.code, address: club.address, contact: club.name, phone: club.phone };
  }

  // Объявленная ценность — товары без доставки и сбора за международный заказ
  const goodsTotal = o.total - o.shippingCost - o.foreignFee;
  const { tinRule } = await import("@/lib/countries");
  const { guessCustoms } = await import("@/lib/customs");
  if (tinRule(o.country) && !o.recipientTin) throw new OrderError(`Нет ${tinRule(o.country)!.label} получателя — без него СДЭК не примет посылку. Впишите его в карточке заказа`);
  const shares = receiptLines(
    o.items.map((i) => ({ name: i.name, price: i.price, quantity: i.quantity })),
    goodsTotal,
    0,
  );
  const parcel = parcelFor(
    o.items.map((i) => ({
      weightGrams: i.product?.weightGrams ?? 300,
      lengthCm: i.product?.lengthCm ?? 10,
      widthCm: i.product?.widthCm ?? 10,
      heightCm: i.product?.heightCm ?? 10,
      quantity: i.quantity,
    })),
  );
  // Из клуба нужен тариф «от двери»: самый дешёвый до пункта выдачи (2) или до двери (1)
  let fromTariff = 0;
  if (from) {
    const { calculateBest } = await import("@/lib/cdek");
    fromTariff = (await calculateBest({ fromCityCode: from.cityCode, toCityCode: o.cdekCityCode, mode: o.cdekPvzCode ? 2 : 1, parcel })).tariff;
  }
  const uuid = await createShipment({
    number: o.number,
    tariff: from ? fromTariff : (o.deliveryTariff ?? (o.deliveryType === "PVZ" ? settings.delivery.tariffPvz : settings.delivery.tariffCourier)),
    shipmentPoint: settings.delivery.shipmentPoint,
    from,
    pvzCode: o.cdekPvzCode,
    toCityCode: o.cdekCityCode,
    address: o.address,
    recipient: { name: o.customerName, email: o.email, phone: o.phone, tin: o.recipientTin },
    comment: o.comment,
    international: o.country !== "RU",
    parcel,
    items: o.items.map((i) => ({
      name: i.name,
      sku: i.product?.sku ?? i.product?.slug ?? i.id,
      // Объявленная ценность — сколько клиент реально заплатил за товар
      price: Math.round(shares.filter((l) => l.name === i.name).reduce((a, l) => a + l.price * l.quantity, 0) / i.quantity) || i.price,
      weight: i.product?.weightGrams ?? 300,
      quantity: i.quantity,
      nameEn: i.product?.nameEn || guessCustoms(i.name).nameEn,
      country: i.product?.originCountry ?? null,
    })),
  });
  // Из клуба: сразу вызываем курьера СДЭК
  let intake: string | null = null;
  const day = from ? pickupDay() : null;
  if (from && day) {
    const { createIntake } = await import("@/lib/cdek");
    intake = await createIntake({ orderUuid: uuid, date: day, from, weight: parcel.weight, comment: `Заказ ${o.number}` }).catch((e) => {
      console.error("[cdek] intake:", e);
      return null;
    });
  }
  await db
    .update(s.order)
    .set({
      cdekOrderUuid: uuid,
      status: o.status === "PAID" ? "ASSEMBLING" : o.status,
      cdekStatus: club ? (intake ? `Курьер СДЭК заберёт из клуба ${day?.split("-").reverse().join(".")}` : "Отправление создано — вызовите курьера в клуб в кабинете СДЭК") : "Отправление создано",
      shipFromClubId: club?.id ?? null,
      cdekIntakeUuid: intake,
      pickupDate: intake ? day : null,
    })
    .where(eq(s.order.id, o.id));
  await auditSystem(actorId, "order.cdek_create", "order", o.id, { uuid, fromClub: club?.id ?? null, intake });
}

/** Подтягивает трек-номер и статус из СДЭК. Получен — начисляем бонусы. */
export async function syncCdek(orderId: string) {
  const o = await db.query.order.findFirst({ where: eq(s.order.id, orderId) });
  if (!o?.cdekOrderUuid || !cdekEnabled()) return;
  const info = await getShipment(o.cdekOrderUuid);
  const patch: Partial<OrderRow> = {};
  if (info.cdekNumber && info.cdekNumber !== o.trackNumber) patch.trackNumber = info.cdekNumber;
  if (info.statusName && info.statusName !== o.cdekStatus) patch.cdekStatus = info.statusName;
  if (info.status && CDEK_IN_TRANSIT.has(info.status) && (o.status === "PAID" || o.status === "ASSEMBLING")) {
    patch.status = "SHIPPED";
    patch.shippedAt = new Date();
  }
  if (Object.keys(patch).length) await db.update(s.order).set(patch).where(eq(s.order.id, o.id));
  if (info.status === "DELIVERED") await markDelivered(o.id, null);
  else if (patch.status === "SHIPPED") await notifyOrder(o.id, "shipped");
}

// ============================================================
// Фоновые задачи (запускаются из instrumentation.ts)
// ============================================================

export async function expireUnpaidOrders() {
  const due = await db
    .select({ id: s.order.id })
    .from(s.order)
    .where(and(eq(s.order.status, "AWAITING_PAYMENT"), isNotNull(s.order.expiresAt), lt(s.order.expiresAt, new Date())))
    .orderBy(asc(s.order.createdAt))
    .limit(50);
  for (const { id } of due) {
    try {
      await syncPayment(id); // вдруг оплатили, а уведомление не дошло
      await cancelOrder(id, "Не оплачен вовремя", null, { onlyIfAwaiting: true });
    } catch (e) {
      console.error("[jobs] expire:", e);
    }
  }
}

/**
 * Проверяет неоплаченные заказы прямо в ЮKassa. Магазин ЮKassa общий с Kamui, а адрес
 * для уведомлений у магазина один (он ведёт на Kamui), поэтому оплату узнаём сами — раз в минуту.
 */
export async function pollPendingPayments() {
  const rk = (await import("@/lib/robokassa")).robokassaEnabled();
  if (!yookassaEnabled() && !rk) return;
  const rows = await db
    .select({ orderId: s.payment.orderId })
    .from(s.payment)
    .innerJoin(s.order, eq(s.order.id, s.payment.orderId))
    .where(
      and(
        eq(s.order.status, "AWAITING_PAYMENT"),
        inArray(s.payment.status, ["PENDING", "WAITING_FOR_CAPTURE"]),
        gte(s.payment.createdAt, new Date(Date.now() - 24 * 3600_000)),
      ),
    )
    .limit(100);
  for (const r of rows) await syncPayment(r.orderId);
}

export async function syncShipments() {
  if (!cdekEnabled()) return;
  const list = await db
    .select({ id: s.order.id })
    .from(s.order)
    .where(and(isNotNull(s.order.cdekOrderUuid), inArray(s.order.status, ["PAID", "ASSEMBLING", "SHIPPED"])))
    .limit(200);
  let failed = 0;
  let last: unknown;
  for (const { id } of list) {
    try {
      await syncCdek(id);
    } catch (e) {
      failed++;
      last = e;
      console.error("[jobs] cdek sync:", e);
    }
  }
  // Не обновился ни один заказ — значит, сломалась связь со СДЭК, а не один заказ: пусть сторож узнает
  if (list.length && failed === list.length) throw last;
}
