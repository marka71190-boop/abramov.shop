/**
 * Наличие для сайта: центральный склад (главный клуб) + клубы со своим учётом.
 *
 * product_variant.stock — центральный склад, product_variant.club_stock — сумма по клубам (её считает база сама).
 * Режим «Продавать без учёта остатков» (настройки → склад): пока заполняют остатки, всё опубликованное можно купить —
 * резерв берёт то, что есть, недостающее записывается как «без остатка», остаток в минус не уходит.
 */
import "server-only";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { getSettings } from "@/lib/settings";
import { putStock, takeStock, type Tx } from "@/lib/club-stock";

/** Сколько показывать «в наличии», когда включён режим без учёта остатков */
export const ANYWAY_QTY = 99;
export const NO_STOCK = "none";

export type Source = { clubId: string | null; qty: number };
type Row = { stock: number; clubStock?: number | null };

/** Реально лежит: склад + клубы */
export const realStock = (v: Row) => Math.max(0, v.stock) + Math.max(0, v.clubStock ?? 0);

export async function sellAnyway() {
  return (await getSettings()).stock.sellAnyway;
}

/**
 * Наличие для витрины (без запроса к базе): склад + клубы, в режиме «без учёта остатков» — всегда есть.
 * Режим помнит процесс (его обновляют чтение и сохранение настроек). Сам заказ проверяет режим по базе.
 */
type Kind = { isUnique?: boolean | null; isLimited?: boolean | null } | null | undefined;

export function siteStock(v: Row, p?: Kind) {
  return withMode(realStock(v), p, !!(globalThis as { __abSellAnyway?: boolean }).__abSellAnyway);
}

/** Режим «без учёта остатков»: лимитированная серия и очередь — только по факту, уникальный — 1 шт, остальное — всегда есть */
export function withMode(real: number, p: Kind, anyway: boolean) {
  if (!anyway || p?.isLimited) return real;
  return Math.max(real, p?.isUnique ? 1 : ANYWAY_QTY);
}


/** Для SQL: наличие варианта v (алиас таблицы product_variant) */
export const siteStockSql = (anyway: boolean, alias = "v") =>
  anyway ? sql.raw(`greatest(${alias}.stock + ${alias}.club_stock, ${ANYWAY_QTY})`) : sql.raw(`(greatest(${alias}.stock, 0) + ${alias}.club_stock)`);

export class AllocError extends Error {}

/**
 * Резерв под заказ: сначала центральный склад, потом клубы, где этого товара больше всего.
 * Возвращает, откуда взяли. Не хватило и режим «без учёта остатков» выключен — AllocError.
 */
export async function allocate(tx: Tx, variantId: string, qty: number, opts: { anyway: boolean; unique?: boolean; name: string; note?: string }): Promise<Source[]> {
  const out: Source[] = [];
  let need = qty;
  // Центральный склад
  const [v] = await tx.select({ stock: s.productVariant.stock, productId: s.productVariant.productId, cost: s.productVariant.costPrice }).from(s.productVariant).where(eq(s.productVariant.id, variantId)).for("update");
  if (!v) throw new AllocError(`«${opts.name}» больше не продаётся`);
  const fromWh = Math.min(need, Math.max(0, v.stock));
  if (fromWh > 0) {
    if ((await takeStock(tx, null, variantId, fromWh)) == null) throw new AllocError(`«${opts.name}» осталось меньше, чем в корзине. Обновите страницу`);
    out.push({ clubId: null, qty: fromWh });
    need -= fromWh;
  }
  // Клубы: где больше, оттуда и берём (меньше посылок)
  if (need > 0) {
    const clubs = await tx
      .select({ clubId: s.clubStock.clubId, qty: s.clubStock.qty })
      .from(s.clubStock)
      .innerJoin(s.club, eq(s.club.id, s.clubStock.clubId))
      .where(and(eq(s.clubStock.variantId, variantId), gte(s.clubStock.qty, 1), eq(s.club.ownStock, true), eq(s.club.isActive, true)))
      .orderBy(sql`${s.clubStock.qty} desc`);
    // Если один клуб закрывает всё — берём из него целиком
    const whole = clubs.find((c) => c.qty >= need);
    for (const c of whole ? [whole] : clubs) {
      if (need <= 0) break;
      const take = Math.min(need, c.qty);
      const left = await takeStock(tx, c.clubId, variantId, take);
      if (left == null) continue;
      // В журнале клуба видно, что товар ушёл под заказ с сайта
      await tx.insert(s.stockMove).values({ variantId, productId: v.productId, name: opts.name, type: "ORDER", qty: -take, unitCost: v.cost, stockAfter: left, clubId: c.clubId, note: opts.note ?? "Заказ с сайта" });
      out.push({ clubId: c.clubId, qty: take });
      need -= take;
    }
  }
  if (need > 0) {
    if (!opts.anyway) throw new AllocError(`«${opts.name}» осталось меньше, чем в корзине. Обновите страницу`);
    // Уникальный кий без остатка: продаём только если его ещё никто не купил
    if (opts.unique) {
      const [sold] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(s.orderItem)
        .innerJoin(s.order, eq(s.order.id, s.orderItem.orderId))
        .where(and(eq(s.orderItem.variantId, variantId), inArray(s.order.status, ["AWAITING_PAYMENT", "PAID", "ASSEMBLING", "SHIPPED", "DELIVERED"])));
      if (Number(sold?.n ?? 0) > 0 || qty > 1) throw new AllocError(`«${opts.name}» уже купили — это единственный экземпляр`);
    }
    out.push({ clubId: NO_STOCK, qty: need });
  }
  return out;
}

/** Вернуть резерв туда, откуда взяли. sources пусто — старый заказ: всё на склад */
export async function release(tx: Tx, variantId: string, qty: number, sources: Source[] | null | undefined, note?: string) {
  const list = sources?.length ? sources : [{ clubId: null, qty }];
  let left = qty; // при частичном возврате возвращаем не больше qty: сначала клубы «без остатка», потом клубы, потом склад
  const order = [...list].sort((a, b) => rank(a) - rank(b));
  for (const src of order) {
    if (left <= 0) break;
    const n = Math.min(left, src.qty);
    left -= n;
    if (src.clubId === NO_STOCK) continue;
    if (src.clubId) {
      const c = await tx.query.club.findFirst({ where: eq(s.club.id, src.clubId), columns: { ownStock: true, isActive: true } });
      // Клуб закрыли или выключили его учёт — товар считаем на складе
      const to = c?.ownStock && c.isActive ? src.clubId : null;
      const after = await putStock(tx, to, variantId, n);
      if (to) {
        const [v] = await tx
          .select({ productId: s.productVariant.productId, cost: s.productVariant.costPrice, name: s.product.name })
          .from(s.productVariant)
          .innerJoin(s.product, eq(s.product.id, s.productVariant.productId))
          .where(eq(s.productVariant.id, variantId));
        if (v) await tx.insert(s.stockMove).values({ variantId, productId: v.productId, name: v.name, type: "ORDER_CANCEL", qty: n, unitCost: v.cost, stockAfter: after, clubId: to, note: note ?? "Отмена заказа с сайта" });
      }
    } else await putStock(tx, null, variantId, n);
  }
}
const rank = (x: Source) => (x.clubId === NO_STOCK ? 0 : x.clubId ? 1 : 2);

/** Названия клубов по id — для карточки заказа и листа сборки */
export async function clubNames(ids: string[]) {
  const real = [...new Set(ids.filter((x) => x && x !== NO_STOCK))];
  if (!real.length) return new Map<string, string>();
  const { clubTitle } = await import("@/lib/club-label");
  const rows = await db.query.club.findMany({ where: inArray(s.club.id, real) });
  return new Map(rows.map((c) => [c.id, clubTitle(c)]));
}
