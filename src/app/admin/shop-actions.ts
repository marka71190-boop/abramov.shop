"use server";
/** Действия админки: заказы, промокоды, товары, категории, настройки доставки. */
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, schema as s } from "@/db";
import { audit } from "@/lib/audit";
import { cancelOrder, markDelivered, markPaid, OrderError, refundOrder, setStatus, shipWithCdek, syncCdek, undoShipped } from "@/lib/orders";
import { getSettings, saveSettings } from "@/lib/settings";
import { requireAdmin } from "@/lib/viewer";
import { yookassaEnabled } from "@/lib/yookassa";
import type { ActionState } from "./actions";

const rubToKop = (v: string | number | undefined | null) => Math.round(Number(String(v ?? "").replace(",", ".").replace(/\s/g, "")) * 100);
const mskDate = (v?: string | null) => {
  if (!v) return null;
  const d = new Date(v.length === 10 ? `${v}T00:00:00+03:00` : `${v}:00+03:00`);
  return Number.isNaN(+d) ? null : d;
};
const msg = (e: unknown) => (e instanceof OrderError ? e.message : e instanceof Error ? e.message : "Ошибка");

// ============================================================
// Заказы
// ============================================================

/** «Накладные»: создать отправления СДЭК сразу для нескольких оплаченных заказов */
export async function createShipmentsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin();
  const ids = form.getAll("id").map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 30);
  if (!ids.length) return { error: "Отметьте заказы" };
  const rows = await db.query.order.findMany({ where: inArray(s.order.id, ids), columns: { id: true, number: true } });
  const ok: string[] = [];
  const failed: string[] = [];
  for (const o of rows) {
    try {
      await shipWithCdek(o.id, me.id);
      ok.push(o.number);
    } catch (e) {
      failed.push(`${o.number}: ${msg(e)}`);
    }
  }
  // Трек-номер СДЭК присваивает через пару секунд
  if (ok.length) {
    await new Promise((r) => setTimeout(r, 2500));
    for (const o of rows) await syncCdek(o.id).catch(() => {});
  }
  revalidatePath("/admin/waybills");
  revalidatePath("/admin/orders");
  if (!ok.length) return { error: `Не создано. ${failed.join(" · ")}` };
  return { ok: `Создано отправлений: ${ok.length}${failed.length ? `. Не получилось — ${failed.join(" · ")}` : ""}` };
}

/** ИИН / ПИН получателя в заказе (Казахстан, Киргизия) — если покупатель ошибся или его не было */
export async function orderTinAction(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin();
  const id = String(form.get("id") ?? "");
  const o = await db.query.order.findFirst({ where: eq(s.order.id, id), columns: { country: true, cdekOrderUuid: true } });
  if (!o) return { error: "Заказ не найден" };
  const { checkTin, tinRule } = await import("@/lib/countries");
  if (!tinRule(o.country)) return { error: "Для этой страны номер не нужен" };
  const r = checkTin(o.country, String(form.get("tin") ?? "").slice(0, 40));
  if ("error" in r) return { error: r.error };
  await db.update(s.order).set({ recipientTin: r.tin }).where(eq(s.order.id, id));
  // Сам номер в журнал не пишем — это персональные данные
  await audit(me.id, "order.tin", "order", id);
  revalidatePath(`/admin/orders/${id}`);
  return { ok: o.cdekOrderUuid ? "Сохранено. Отправление СДЭК уже создано — поправьте номер и в кабинете СДЭК" : "Сохранено" };
}

/** Заказ из-за рубежа: менеджер вписывает стоимость доставки — итог пересчитывается, покупателю уходит сумма */
export async function foreignShippingAction(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin();
  const id = String(form.get("id") ?? "");
  const cost = rubToKop(String(form.get("cost") ?? ""));
  const carrierRaw = String(form.get("carrier") ?? "").trim();
  const carrier = carrierRaw ? rubToKop(carrierRaw) : null;
  if (!String(form.get("cost") ?? "").trim() || !Number.isFinite(cost) || cost < 0 || cost > 100_000_000) return { error: "Стоимость доставки — сумма в рублях, например 4500" };
  if (carrier != null && (!Number.isFinite(carrier) || carrier < 0 || carrier > 100_000_000)) return { error: "Расход на доставку — сумма в рублях" };
  try {
    const { setForeignShipping } = await import("@/lib/transfer");
    const o = await setForeignShipping(id, cost, carrier);
    await audit(me.id, "order.foreign_shipping", "order", id, { cost, carrier, total: o.total, fee: o.foreignFee });
  } catch (e) {
    return { error: msg(e) };
  }
  revalidatePath(`/admin/orders/${id}`);
  revalidatePath("/admin/orders");
  return { ok: "Доставка вписана — покупателю ушло письмо с итоговой суммой" };
}

export async function orderAction(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin();
  const id = String(form.get("id") ?? "");
  const op = String(form.get("op") ?? "");
  try {
    switch (op) {
      case "assembling":
        await setStatus(id, "ASSEMBLING", me.id);
        break;
      case "shipped":
        await setStatus(id, "SHIPPED", me.id, String(form.get("track") ?? "").trim() || null);
        break;
      case "unship":
        await undoShipped(id, me.id);
        revalidatePath(`/admin/orders/${id}`);
        revalidatePath("/admin/orders");
        return { ok: "Готово: заказ снова в «Собираем»" };
      case "track":
        await setStatus(id, (String(form.get("status")) as "PAID" | "ASSEMBLING" | "SHIPPED") || "SHIPPED", me.id, String(form.get("track") ?? "").trim() || null);
        break;
      case "delivered":
        await markDelivered(id, me.id);
        break;
      case "cancel":
        await cancelOrder(id, String(form.get("reason") || "Отменён магазином"), me.id);
        break;
      case "testpay":
        if (me.role !== "OWNER") return { error: "Только владелец" };
        if (yookassaEnabled()) return { error: "ЮKassa подключена — тестовая оплата выключена" };
        await markPaid(id, `admin:${me.id}`);
        break;
      case "refund":
        if (me.role !== "OWNER") return { error: "Вернуть деньги может только владелец" };
        await refundOrder(id, me.id, { restock: form.get("restock") === "on", reason: String(form.get("reason") || "Возврат денег") });
        {
          const pm = (await db.query.order.findFirst({ where: eq(s.order.id, id), columns: { paymentMethod: true } }))?.paymentMethod;
          if (pm === "TRANSFER" || pm === "INVOICE") {
            revalidatePath(`/admin/orders/${id}`);
            return { ok: pm === "TRANSFER" ? "Заказ отмечен возвращённым. Деньги верните покупателю переводом." : "Заказ отмечен возвращённым. Деньги верните организации платёжкой." };
          }
          const rk = await db.query.payment.findFirst({ where: and(eq(s.payment.orderId, id), eq(s.payment.provider, "robokassa")) });
          if (rk) {
            revalidatePath(`/admin/orders/${id}`);
            return { ok: `Заказ отмечен возвращённым. Сами деньги верните в кабинете Робокассы: Операции → счёт № ${rk.externalId} → «Возврат».` };
          }
        }
        break;
      case "cdek":
        await shipWithCdek(id, me.id);
        try {
          await new Promise((r) => setTimeout(r, 2500));
          await syncCdek(id);
        } catch {}
        break;
      case "cdek-sync":
        await syncCdek(id);
        break;
      case "to-main": {
        const { collectToMain } = await import("@/lib/orders");
        await collectToMain(id, me.id);
        revalidatePath(`/admin/orders/${id}`);
        return { ok: "Отмечено: заказ собираем на основном складе" };
      }
      case "transfer-paid":
      case "transfer-extend":
      case "transfer-resend": {
        const o = await db.query.order.findFirst({ where: eq(s.order.id, id), columns: { paymentMethod: true, status: true, expiresAt: true, shippingPending: true } });
        if (!o || o.paymentMethod !== "TRANSFER") return { error: "Это не заказ с оплатой переводом" };
        if (op === "transfer-paid") {
          if (o.status !== "AWAITING_PAYMENT" && o.status !== "CANCELLED") return { error: "Заказ уже оплачен" };
          if (o.shippingPending) return { error: "Сначала впишите стоимость доставки" };
          await markPaid(id, `transfer:${me.id}`);
          await audit(me.id, "order.transfer_paid", "order", id);
        } else if (op === "transfer-extend") {
          if (o.status !== "AWAITING_PAYMENT") return { error: "Продлить можно только неоплаченный заказ" };
          const days = (await getSettings()).foreign.paymentDays || 5;
          const base = Math.max(Date.now(), o.expiresAt?.getTime() ?? 0);
          await db.update(s.order).set({ expiresAt: new Date(base + days * 86400_000) }).where(eq(s.order.id, id));
          await audit(me.id, "order.transfer_extend", "order", id, { days });
        } else {
          if (o.status !== "AWAITING_PAYMENT" || o.shippingPending) return { error: "Нечего отправлять: заказ не ждёт оплату" };
          await (await import("@/lib/transfer")).resendTransferInfo(id);
          revalidatePath(`/admin/orders/${id}`);
          return { ok: "Письмо с суммой и реквизитами отправлено покупателю" };
        }
        break;
      }
      case "invoice-paid":
      case "invoice-extend": {
        const o = await db.query.order.findFirst({ where: eq(s.order.id, id), columns: { paymentMethod: true, status: true, expiresAt: true } });
        if (!o || o.paymentMethod !== "INVOICE") return { error: "Это не заказ по счёту" };
        if (op === "invoice-paid") {
          if (o.status !== "AWAITING_PAYMENT" && o.status !== "CANCELLED") return { error: "Заказ уже оплачен" };
          await markPaid(id, `invoice:${me.id}`);
          await audit(me.id, "order.invoice_paid", "order", id);
        } else {
          if (o.status !== "AWAITING_PAYMENT") return { error: "Продлить можно только неоплаченный заказ" };
          const days = (await getSettings()).b2b.invoiceDays || 5;
          const base = Math.max(Date.now(), o.expiresAt?.getTime() ?? 0);
          await db.update(s.order).set({ expiresAt: new Date(base + days * 86400_000) }).where(eq(s.order.id, id));
          await audit(me.id, "order.invoice_extend", "order", id, { days });
        }
        break;
      }
      default:
        return { error: "Неизвестное действие" };
    }
  } catch (e) {
    return { error: msg(e) };
  }
  revalidatePath(`/admin/orders/${id}`);
  revalidatePath("/admin/orders");
  return { ok: "Готово" };
}

// ============================================================
// Промокоды
// ============================================================

const PromoIn = z.object({
  id: z.string().optional(),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-ZА-ЯЁ0-9_-]{3,30}$/, "Код — 3–30 символов: буквы, цифры, дефис"),
  type: z.enum(["PERCENT", "FIXED", "FREE_SHIPPING"]),
  value: z.string().optional(),
  minOrder: z.string().optional(),
  maxUses: z.string().optional(),
  maxUsesPerUser: z.string().optional(),
  personalHours: z.string().optional(),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  categoryId: z.string().optional(),
  note: z.string().max(300).optional(),
});

export async function savePromo(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin("OWNER");
  const p = PromoIn.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message };
  const d = p.data;
  const num = (v?: string) => (v?.trim() ? Math.trunc(Number(v)) : null);
  let value = 0;
  if (d.type === "PERCENT") {
    value = Number(d.value);
    if (!Number.isInteger(value) || value < 1 || value > 90) return { error: "Скидка — от 1 до 90 %" };
  } else if (d.type === "FIXED") {
    value = rubToKop(d.value);
    if (!(value >= 100)) return { error: "Укажите скидку в рублях" };
  }
  const values = {
    code: d.code,
    type: d.type,
    value,
    minOrder: d.minOrder?.trim() ? rubToKop(d.minOrder) : null,
    maxUses: num(d.maxUses),
    maxUsesPerUser: num(d.maxUsesPerUser),
    personalHours: num(d.personalHours),
    startsAt: mskDate(d.startsAt),
    endsAt: d.endsAt ? mskDate(`${d.endsAt}`.length === 10 ? `${d.endsAt}T23:59` : d.endsAt) : null,
    categoryId: d.categoryId || null,
    isActive: form.get("isActive") === "on",
    firstOrderOnly: form.get("firstOrderOnly") === "on",
    excludeSpecial: form.get("excludeSpecial") === "on",
    combinableWithBonus: form.get("combinableWithBonus") === "on",
    note: d.note?.trim() || null,
  };
  if (values.personalHours != null && (values.personalHours < 1 || values.personalHours > 720)) return { error: "Акция по таймеру — от 1 до 720 часов" };
  if (values.startsAt && values.endsAt && values.endsAt <= values.startsAt) return { error: "Окончание акции должно быть позже начала" };
  try {
    if (d.id) {
      await db.update(s.promoCode).set(values).where(eq(s.promoCode.id, d.id));
      await audit(me.id, "promo.update", "promo", d.id, { code: d.code });
    } else {
      const [row] = await db.insert(s.promoCode).values(values).returning({ id: s.promoCode.id });
      await audit(me.id, "promo.create", "promo", row.id, { code: d.code });
    }
  } catch (e) {
    if (e instanceof Error && /unique|duplicate/i.test(e.message + String((e as { cause?: unknown }).cause))) return { error: "Такой промокод уже есть" };
    throw e;
  }
  revalidatePath("/admin/promo");
  if (!d.id) redirect("/admin/promo?saved=1");
  return { ok: "Сохранено" };
}

export async function togglePromo(id: string, isActive: boolean) {
  const me = await requireAdmin("OWNER");
  await db.update(s.promoCode).set({ isActive }).where(eq(s.promoCode.id, id));
  await audit(me.id, "promo.toggle", "promo", id, { isActive });
  revalidatePath("/admin/promo");
}

// ============================================================
// Товары
// ============================================================

const slugRe = /^[a-z0-9-]{2,80}$/;

const VariantIn = z.object({
  id: z.string().optional(),
  key: z.string().max(64).optional(), // временный ключ нового варианта — к нему привязывают фото до сохранения
  name: z.string().trim().min(1, "Название варианта не может быть пустым").max(120),
  sku: z.string().trim().max(60).optional().default(""),
  price: z.string().optional().default(""),
  stock: z.coerce.number().int().min(0, "Остаток не может быть отрицательным"),
  isActive: z.boolean(),
  description: z.string().max(6000).optional().default(""),
  supplierCode: z.string().trim().max(32).optional().default(""),
});
const ImageIn = z.object({
  url: z.string().min(1).max(500),
  alt: z.string().max(200).default(""),
  variantKey: z.string().max(64).nullish(), // к какому варианту относится фото; пусто — общее
});

const ProductIn = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2, "Введите название").max(200),
  slug: z.string().trim().toLowerCase().regex(slugRe, "Адрес — латиница, цифры и дефис"),
  categoryId: z.string().optional(),
  description: z.string().max(20_000).default(""),
  searchTags: z.string().max(1000, "Слов для поиска слишком много — до 1000 символов").default(""),
  price: z.string(),
  oldPrice: z.string().optional(),
  sku: z.string().trim().max(60).optional(),
  number: z.string().trim().max(40, "Номер — до 40 символов").regex(/^[\p{L}\d.\/-]*$/u, "Номер — буквы, цифры, точка, дефис; без пробелов").optional(),
  visibility: z.enum(["DRAFT", "HIDDEN", "PUBLISHED"]),
  publishAt: z.string().optional(),
  limitedTotal: z.string().optional(),
  weightGrams: z.coerce.number().int().min(1).max(100_000),
  lengthCm: z.coerce.number().int().min(1).max(300),
  widthCm: z.coerce.number().int().min(1).max(300),
  heightCm: z.coerce.number().int().min(1).max(300),
  nameEn: z.string().trim().max(120).optional(),
  hsCode: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{4,10}$/.test(v.replace(/[\s.]/g, "")), "Код ТН ВЭД — от 4 до 10 цифр")
    .optional(),
  originCountry: z.string().trim().regex(/^([A-Za-z]{2})?$/, "Страна производства — две латинские буквы: RU, CN…").optional(),
  sortOrder: z.coerce.number().int().default(0),
  variants: z.string(),
  images: z.string(),
  related: z.string().max(5000).optional(),
  attrs: z.string().max(20_000).optional(),
  videos: z.string().max(5000).optional(),
  channel: z.enum(["RETAIL", "WHOLESALE", "BOTH"]).default("RETAIL"),
  wholesalePrice: z.string().optional(),
  wholesaleMin: z.coerce.number().int().min(1).max(10000).optional(),
});

/** «Джос, джосс,  jos, джос» → «Джос, джосс, jos»: без пустых и повторов (без учёта регистра) */
function cleanTags(raw: string) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of raw.split(/[,;\n]+/).map((x) => x.trim().replace(/\s+/g, " "))) {
    const key = w.toLowerCase().replace(/ё/g, "е");
    if (w && !seen.has(key)) {
      seen.add(key);
      out.push(w);
    }
  }
  return out.join(", ");
}

export async function saveProduct(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin();
  const p = ProductIn.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message };
  const d = p.data;

  const variants = z.array(VariantIn).min(1, "Нужен хотя бы один вариант").max(100).safeParse(JSON.parse(d.variants || "[]"));
  if (!variants.success) return { error: variants.error.issues[0]?.message };
  const images = z.array(ImageIn).max(30).safeParse(JSON.parse(d.images || "[]"));
  if (!images.success) return { error: "Ошибка в списке фото" };
  // Характеристики: проверяем по справочнику
  let attrRows: { attributeId: string; value: string }[] | null = null;
  if (d.attrs !== undefined) {
    const raw = z.record(z.string(), z.string().max(200)).safeParse(JSON.parse(d.attrs || "{}"));
    if (!raw.success) return { error: "Ошибка в характеристиках" };
    const { addOpenOption, listAttributes, normalizeAttr } = await import("@/lib/attributes");
    const defs = await listAttributes();
    attrRows = [];
    for (const [id, v] of Object.entries(raw.data)) {
      const def = defs.find((x) => x.id === id);
      if (!def) continue;
      // Новый мастер, турняк или шафт — сразу в справочник
      await addOpenOption(def, v);
      const r = normalizeAttr(def, v);
      if ("error" in r) return { error: r.error };
      if (r.value != null) attrRows.push({ attributeId: id, value: r.value });
    }
  }
  // «С этим покупают» вручную: до 12 товаров, без самого себя и повторов
  let related: string[] | null = null;
  if (d.related !== undefined) {
    const r = z.array(z.string().max(64)).max(50).safeParse(JSON.parse(d.related || "[]"));
    if (!r.success) return { error: "Ошибка в списке «С этим покупают»" };
    related = [...new Set(r.data)].filter((x) => x !== d.id).slice(0, 12);
  }

  // Видеообзоры: «ссылка | подпись» по строкам
  let videos: { url: string; title: string }[] | null = null;
  if (d.videos !== undefined) {
    const { parseVideoLines } = await import("@/lib/video");
    const r = parseVideoLines(d.videos);
    if (r.errors.length) return { error: `Не получилось распознать видео: ${r.errors[0]}. Нужна ссылка VK Видео, Rutube или YouTube` };
    videos = r.videos;
  }

  const price = rubToKop(d.price);
  if (!(price >= 100)) return { error: "Укажите цену в рублях" };
  const badVariant = variants.data.find((v) => v.price.trim() && !(rubToKop(v.price) >= 100));
  if (badVariant) return { error: `Цена варианта «${badVariant.name}» — в рублях, не меньше 1 ₽. Или оставьте поле пустым — будет цена товара` };
  const oldPrice = d.oldPrice?.trim() ? rubToKop(d.oldPrice) : null;
  if (oldPrice != null && oldPrice <= price) return { error: "Старая цена должна быть больше текущей — или оставьте поле пустым" };
  const isLimited = form.get("isLimited") === "on";
  // Артикул не указали — подставляем сам: CUE-0012; вариантам без артикула — CUE-0012-1, -2…
  const { nextSku } = await import("@/lib/sku");
  const sku = d.sku?.trim() || (await nextSku(d.categoryId || null));
  if (variants.data.length > 1) variants.data.forEach((v, i) => (v.sku = v.sku.trim() || `${sku}-${i + 1}`));
  const limitedTotal = isLimited && d.limitedTotal?.trim() ? Math.trunc(Number(d.limitedTotal)) : null;

  const values = {
    name: d.name,
    slug: d.slug,
    categoryId: d.categoryId || null,
    description: d.description,
    searchTags: cleanTags(d.searchTags),
    price,
    oldPrice,
    sku,
    number: d.number?.trim() || null,
    visibility: d.visibility,
    publishAt: mskDate(d.publishAt),
    isLimited,
    limitedTotal,
    isUnique: form.get("isUnique") === "on",
    isExclusive: form.get("isExclusive") === "on",
    weightGrams: d.weightGrams,
    lengthCm: d.lengthCm,
    widthCm: d.widthCm,
    heightCm: d.heightCm,
    nameEn: d.nameEn?.trim() || null,
    hsCode: d.hsCode?.replace(/\D/g, "") || null,
    originCountry: d.originCountry?.trim().toUpperCase() || null,
    sortOrder: d.sortOrder,
    ...(videos ? { videos } : {}),
    channel: d.channel,
    wholesalePrice: d.channel === "BOTH" && d.wholesalePrice?.trim() ? rubToKop(d.wholesalePrice) : null,
    wholesaleMin: d.channel === "RETAIL" ? 1 : (d.wholesaleMin ?? 1),
  };
  if (values.wholesalePrice != null && !(values.wholesalePrice >= 100)) return { error: "Оптовая цена — в рублях, или оставьте поле пустым" };

  let productId = d.id;
  const { notifyBackInStock, productStock } = await import("@/lib/stock-alerts");
  const stockBefore = d.id ? await productStock(d.id) : 0;
  try {
    await db.transaction(async (tx) => {
      if (productId) await tx.update(s.product).set(values).where(eq(s.product.id, productId));
      else productId = (await tx.insert(s.product).values(values).returning({ id: s.product.id }))[0].id;

      // Варианты: обновляем существующие, добавляем новые, удаляем убранные
      const keep = variants.data.filter((v) => v.id).map((v) => v.id!);
      await tx
        .delete(s.productVariant)
        .where(and(eq(s.productVariant.productId, productId!), keep.length ? notInArray(s.productVariant.id, keep) : undefined));
      const keyToId = new Map<string, string>();
      for (const [i, v] of variants.data.entries()) {
        const row = {
          name: v.name,
          sku: v.sku || null,
          price: v.price.trim() ? rubToKop(v.price) : null,
          stock: v.stock,
          isActive: v.isActive,
          description: v.description.trim(),
          supplierCode: v.supplierCode || null,
          sortOrder: i,
        };
        if (v.id) {
          await tx.update(s.productVariant).set(row).where(and(eq(s.productVariant.id, v.id), eq(s.productVariant.productId, productId!)));
          keyToId.set(v.key ?? v.id, v.id);
          keyToId.set(v.id, v.id);
        } else {
          const [created] = await tx.insert(s.productVariant).values({ ...row, productId: productId! }).returning({ id: s.productVariant.id });
          if (v.key) keyToId.set(v.key, created.id);
        }
      }

      if (attrRows) {
        await tx.delete(s.productAttribute).where(eq(s.productAttribute.productId, productId!));
        if (attrRows.length) await tx.insert(s.productAttribute).values(attrRows.map((r) => ({ ...r, productId: productId! })));
      }
      if (related) {
        await tx.delete(s.productRelated).where(eq(s.productRelated.productId, productId!));
        const exist = related.length
          ? new Set((await tx.select({ id: s.product.id }).from(s.product).where(inArray(s.product.id, related))).map((x) => x.id))
          : new Set<string>();
        const rows = related.filter((x) => exist.has(x) && x !== productId).map((relatedId, i) => ({ productId: productId!, relatedId, sortOrder: i }));
        if (rows.length) await tx.insert(s.productRelated).values(rows);
      }

      // Фото: порядок — как в списке
      await tx.delete(s.productImage).where(eq(s.productImage.productId, productId!));
      if (images.data.length) {
        await tx.insert(s.productImage).values(
          images.data.map((im, i) => ({
            productId: productId!,
            url: im.url,
            alt: im.alt || d.name,
            sortOrder: i,
            // Если товар без вариантов — все фото общие
            variantId: variants.data.length > 1 && im.variantKey ? (keyToId.get(im.variantKey) ?? null) : null,
          })),
        );
      }
    });
  } catch (e) {
    const text = e instanceof Error ? e.message + String((e as { cause?: unknown }).cause) : "";
    if (/unique|duplicate/i.test(text)) {
      if (/sku/i.test(text)) return { error: "Такой артикул уже есть у другого товара или варианта" };
      if (/number/i.test(text)) return { error: "Такой номер уже есть у другого товара в этой категории" };
      return { error: "Товар с таким адресом уже есть" };
    }
    throw e;
  }
  // Артикул = штрихкод (новые варианты получают свой EAN-13)
  await import("@/lib/shop-barcodes").then((m) => m.syncSkuToBarcode([productId!])).catch(() => {});
  await audit(me.id, d.id ? "product.update" : "product.create", "product", productId, { slug: d.slug, visibility: d.visibility });
  // Пополнили остаток — снова предупредим, когда будет заканчиваться
  const ids = (await db.select({ id: s.productVariant.id }).from(s.productVariant).where(eq(s.productVariant.productId, productId!))).map((v) => v.id);
  await import("@/lib/low-stock").then((m) => m.checkLowStock(ids)).catch(() => 0);
  // Был ноль, стал остаток — сообщаем тем, кто ждал
  let notified = 0;
  if (d.id && stockBefore === 0 && d.visibility === "PUBLISHED" && (await productStock(d.id)) > 0) notified = await notifyBackInStock(d.id);
  revalidatePath("/", "layout");
  if (!d.id) redirect(`/admin/catalog/product/${productId}?saved=1`);
  return { ok: notified ? `Сохранено. О поступлении сообщили ${notified} покупателям` : "Сохранено" };
}

export async function deleteProduct(id: string) {
  const me = await requireAdmin("OWNER");
  const p = await db.query.product.findFirst({ where: eq(s.product.id, id) });
  await db.delete(s.product).where(eq(s.product.id, id));
  await audit(me.id, "product.delete", "product", id, { slug: p?.slug });
  revalidatePath("/", "layout");
  redirect("/admin/catalog");
}

// ============================================================
// Категории
// ============================================================

const CategoryIn = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2, "Введите название").max(120),
  slug: z.string().trim().toLowerCase().regex(slugRe, "Адрес — латиница, цифры и дефис"),
  description: z.string().max(2000).optional(),
  image: z.string().max(500).optional(),
  visibility: z.enum(["DRAFT", "HIDDEN", "PUBLISHED"]),
  publishAt: z.string().optional(),
  sortOrder: z.coerce.number().int().default(0),
});

export async function saveCategory(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin();
  const p = CategoryIn.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message };
  const d = p.data;
  const values = {
    name: d.name,
    slug: d.slug,
    description: d.description?.trim() || null,
    image: d.image?.trim() || null,
    visibility: d.visibility,
    publishAt: mskDate(d.publishAt),
    sortOrder: d.sortOrder,
  };
  let id = d.id;
  try {
    if (id) await db.update(s.category).set(values).where(eq(s.category.id, id));
    else id = (await db.insert(s.category).values(values).returning({ id: s.category.id }))[0].id;
  } catch (e) {
    if (e instanceof Error && /unique|duplicate/i.test(e.message + String((e as { cause?: unknown }).cause))) return { error: "Категория с таким адресом уже есть" };
    throw e;
  }
  await audit(me.id, d.id ? "category.update" : "category.create", "category", id, { slug: d.slug });
  revalidatePath("/", "layout");
  if (!d.id) redirect(`/admin/catalog/category/${id}?saved=1`);
  return { ok: "Сохранено" };
}

export async function deleteCategory(id: string) {
  const me = await requireAdmin("OWNER");
  const n = await db.$count(s.product, eq(s.product.categoryId, id));
  if (n > 0) throw new Error("Сначала перенесите товары в другую категорию");
  await db.delete(s.category).where(eq(s.category.id, id));
  await audit(me.id, "category.delete", "category", id);
  revalidatePath("/", "layout");
  redirect("/admin/catalog");
}

// ============================================================
// Настройки доставки и оформления
// ============================================================

const ShopSettingsIn = z.object({
  fromCityCode: z.coerce.number().int().positive("Код города отправки — число, Краснодар: 435"),
  shipmentPoint: z.string().trim().min(2, "Укажите код ПВЗ, где сдаёте посылки").max(20),
  tariffPvz: z.coerce.number().int().positive(),
  tariffCourier: z.coerce.number().int().positive(),
  markupPercent: z.coerce.number().min(0, "Наценка на доставку — от 0 %").max(300, "Наценка на доставку — не больше 300 %"),
  markup: z.coerce.number().int().min(0),
  freeFrom: z.coerce.number().int().min(0),
  flatPvz: z.coerce.number().int().min(0),
  flatCourier: z.coerce.number().int().min(0),
  paymentMinutes: z.coerce.number().int().min(15, "Не меньше 15 минут").max(1440),
  maxQtyPerItem: z.coerce.number().int().min(1).max(999),
  notice: z.string().trim().max(500),
  abandonedHours: z.coerce.number().int().min(0).max(168, "Не больше 168 часов (неделя)"),
  abandonedPromoHours: z.coerce.number().int().min(0).max(168, "Промокод за корзину — не позже чем через 168 часов"),
  abandonedPromoPercent: z.coerce.number().int().min(1, "Скидка за корзину — от 1%").max(50, "Скидка за корзину — до 50%"),
  abandonedPromoValidHours: z.coerce.number().int().min(1).max(336, "Промокод за корзину — не дольше 14 дней"),
  abandonedPromoFreeShipBelow: z.coerce.number().int().min(0).max(1_000_000),
  abandonedPromoSkipBuyersDays: z.coerce.number().int().min(0).max(365),
  giftNominals: z.string().max(200),
  giftCustomMin: z.coerce.number().int().min(0).max(1_000_000),
  giftCustomMax: z.coerce.number().int().min(0).max(1_000_000),
  giftValidityDays: z.coerce.number().int().min(0).max(3650),
  lowStock: z.coerce.number().int().min(0).max(10_000),
  reviewRequestDays: z.coerce.number().int().min(0).max(29, "Просить отзыв — не позже чем через 29 дней"),
  pickupStorageDays: z.coerce.number().int().min(1, "Хранение в клубе — от 1 дня").max(60),
});

export async function updateShopSettings(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin("OWNER");
  const p = ShopSettingsIn.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message };
  const d = p.data;
  const pvzEnabled = form.get("pvzEnabled") === "on";
  const courierEnabled = form.get("courierEnabled") === "on";
  const pickupEnabled = form.get("pickupEnabled") === "on";
  if (!pvzEnabled && !courierEnabled && !pickupEnabled) return { error: "Оставьте хотя бы один способ доставки" };
  const nominals = [...new Set(d.giftNominals.split(/[,;\s]+/).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x >= 100 && x <= 1_000_000))].sort((a, b) => a - b);
  if (!nominals.length && d.giftCustomMin === 0) return { error: "Сертификаты: укажите номиналы или разрешите свою сумму" };
  if (d.giftCustomMin > 0 && d.giftCustomMax < d.giftCustomMin) return { error: "Сертификаты: «до» должно быть больше «от»" };
  const cur = await getSettings();
  await saveSettings({
    ...cur,
    delivery: {
      pvzEnabled,
      courierEnabled,
      fromCityCode: d.fromCityCode,
      shipmentPoint: d.shipmentPoint.toUpperCase(),
      tariffPvz: d.tariffPvz,
      tariffCourier: d.tariffCourier,
      markupPercent: Math.round(d.markupPercent * 10) / 10,
      markup: d.markup,
      freeFrom: d.freeFrom,
      flatPvz: d.flatPvz,
      flatCourier: d.flatCourier,
      pickupEnabled,
      pickupStorageDays: d.pickupStorageDays,
    },
    checkout: {
      paymentMinutes: d.paymentMinutes,
      maxQtyPerItem: d.maxQtyPerItem,
      notice: d.notice,
      abandonedHours: d.abandonedHours,
      abandonedPromoHours: d.abandonedPromoHours,
      abandonedPromoPercent: d.abandonedPromoPercent,
      abandonedPromoValidHours: d.abandonedPromoValidHours,
      abandonedPromoFreeShipBelow: d.abandonedPromoFreeShipBelow,
      abandonedPromoSkipBuyersDays: d.abandonedPromoSkipBuyersDays,
    },
    stock: { ...cur.stock, lowThreshold: d.lowStock },
    reviews: { ...cur.reviews, requestDays: d.reviewRequestDays },
    giftCards: {
      enabled: form.get("giftEnabled") === "on",
      nominals: nominals.slice(0, 6),
      customMin: d.giftCustomMin,
      customMax: d.giftCustomMax,
      validityDays: d.giftValidityDays,
    },
  });
  await audit(me.id, "settings.shop", "setting", "site", d);
  revalidatePath("/", "layout");
  return { ok: "Сохранено" };
}

// ============================================================
// Telegram
// ============================================================

export async function telegramTest(): Promise<ActionState> {
  const me = await requireAdmin();
  const { send, telegramEnabled } = await import("@/lib/telegram");
  if (!telegramEnabled()) return { error: "Добавьте TELEGRAM_BOT_TOKEN в переменные Timeweb" };
  if (!me.telegramChatId) return { error: "Сначала подключите Telegram в личном кабинете" };
  try {
    await send(me.telegramChatId, "✅ Проверка: уведомления о новых заказах будут приходить сюда.");
    return { ok: "Сообщение отправлено — проверьте Telegram" };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Не отправилось" };
  }
}

export async function mailTest(): Promise<ActionState> {
  const me = await requireAdmin();
  const { mailEnabled, mailErrorText, sendMail, verifyMail } = await import("@/lib/mail");
  if (!mailEnabled()) return { error: "Добавьте SMTP_HOST, SMTP_USER и SMTP_PASS в переменные Timeweb" };
  try {
    await verifyMail();
    await sendMail(me.email, "Проверка почты Abramov Shop", "Почта работает", "Так будут выглядеть письма покупателям: восстановление пароля, оплата и трек-номер.");
    return { ok: `Письмо отправлено на ${me.email} с ${process.env.SMTP_FROM || process.env.SMTP_USER} через ${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 465}` };
  } catch (e) {
    console.error("[mail] test:", e);
    return { error: mailErrorText(e) };
  }
}

/** Проверка DNS почты: SPF, DKIM, DMARC, MX */
export async function mailDnsCheck() {
  await requireAdmin();
  const { checkMailDns } = await import("@/lib/mail-dns");
  return checkMailDns();
}

/** Поддержка меняет дату рождения клиента (клиент сам указывает её один раз). */
export async function adminSetBirthday(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin("OWNER");
  const userId = String(form.get("userId") || "");
  const v = String(form.get("birthday") || "");
  if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: "Проверьте дату" };
  await db.update(s.user).set({ birthday: v || null, birthdaySetAt: v ? new Date() : null }).where(eq(s.user.id, userId));
  await audit(me.id, "user.birthday", "user", userId, { birthday: v || null });
  revalidatePath(`/admin/customers/${userId}`);
  return { ok: "Сохранено" };
}

// ============================================================
// Отзывы
// ============================================================

export async function moderateReview(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin();
  const id = String(form.get("id") || "");
  const op = String(form.get("op") || "");
  const reply = String(form.get("reply") || "").trim().slice(0, 2000);
  const r = await db.query.review.findFirst({ where: eq(s.review.id, id), with: { product: { columns: { name: true, slug: true } } } });
  if (!r) return { error: "Отзыв не найден" };

  if (op === "delete") {
    await db.delete(s.review).where(eq(s.review.id, id));
    await audit(me.id, "review.delete", "review", id);
    revalidatePath("/admin/reviews");
    revalidatePath(`/product/${r.product.slug}`);
    return { ok: "Удалён" };
  }
  const status = op === "approve" ? "APPROVED" : op === "reject" ? "REJECTED" : r.status;
  await db
    .update(s.review)
    .set({ status, adminReply: reply || null, moderatedAt: new Date(), moderatedById: me.id })
    .where(eq(s.review.id, id));

  let bonusNote = "";
  if (status === "APPROVED" && !r.bonusCredited) {
    const settings = await getSettings();
    const bonus = settings.loyalty.reviewBonus;
    // Флаг ставим атомарно — повторное одобрение бонус не начислит
    const [claimed] = await db
      .update(s.review)
      .set({ bonusCredited: true })
      .where(and(eq(s.review.id, id), eq(s.review.bonusCredited, false)))
      .returning({ id: s.review.id });
    if (claimed && bonus > 0) {
      const { creditBonus } = await import("@/lib/bonuses");
      await creditBonus(r.userId, bonus, "REVIEW", `За отзыв о «${r.product.name}»`);
      const { notifyUser, esc } = await import("@/lib/telegram");
      void notifyUser(r.userId, `⭐ Спасибо за отзыв о «${esc(r.product.name)}»! Начислили <b>${bonus}</b> бонусов.`);
      bonusNote = `, начислено ${bonus} бонусов`;
    }
  }
  await audit(me.id, `review.${op}`, "review", id, { reply: reply || undefined });
  revalidatePath("/admin/reviews");
  revalidatePath(`/product/${r.product.slug}`);
  return { ok: (status === "APPROVED" ? "Опубликован" : status === "REJECTED" ? "Отклонён" : "Сохранено") + bonusNote };
}

// ============================================================
// Google Диск
// ============================================================

export async function disconnectDriveAction() {
  const me = await requireAdmin("OWNER");
  const { disconnectDrive } = await import("@/lib/gdrive");
  await disconnectDrive();
  await audit(me.id, "drive.disconnect", "setting", "google_drive");
  revalidatePath("/admin/settings");
}

// ============================================================
// Заказы из-за рубежа
// ============================================================

const ForeignIn = z.object({
  cdekCountries: z.string().max(2000).default(""),
  robokassaPercent: z.coerce.number().int("Сбор — целое число процентов").min(0).max(50),
  fxBuffer: z.coerce.number().min(0, "Запас на курс — от 0 %").max(10, "Запас на курс — до 10 %").default(0),
  transferPercent: z.coerce.number().int("Сбор — целое число процентов").min(0).max(50),
  paymentDays: z.coerce.number().int().min(1, "Срок перевода — от 1 дня").max(30),
  transferDetails: z.string().trim().max(1000).default(""),
  intro: z.string().trim().max(1000).default(""),
});

export async function saveForeignSettings(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin("OWNER");
  const p = ForeignIn.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message };
  const { parseCountries } = await import("@/lib/countries");
  const list = parseCountries(p.data.cdekCountries);
  const cur = await getSettings();
  await saveSettings({
    ...cur,
    foreign: { ...cur.foreign, ...p.data, cdekCountries: list.map((c) => `${c.code} ${c.name}`).join("\n"), enabled: form.get("enabled") === "on", payInCurrency: form.get("payInCurrency") === "on" },
  });
  // Реквизиты — не секрет, но в журнал пишем только факт изменения
  await audit(me.id, "settings.foreign", "setting", "site", { countries: list.map((c) => c.code), robokassaPercent: p.data.robokassaPercent, transferPercent: p.data.transferPercent });
  revalidatePath("/", "layout");
  return { ok: `Сохранено. Стран СДЭК: ${list.length}` };
}

// ============================================================
// Опт и счета
// ============================================================

const B2bIn = z.object({
  intro: z.string().trim().max(1000).default(""),
  invoiceDays: z.coerce.number().int().min(1, "Срок оплаты — от 1 дня").max(60),
  minOrder: z.coerce.number().int().min(0).max(10_000_000),
  bankName: z.string().trim().max(200).default(""),
  bik: z.string().trim().regex(/^(\d{9})?$/, "БИК — 9 цифр"),
  account: z.string().trim().regex(/^(\d{20})?$/, "Расчётный счёт — 20 цифр"),
  corrAccount: z.string().trim().regex(/^(\d{20})?$/, "Корр. счёт — 20 цифр"),
  vatNote: z.string().trim().min(3).max(60),
  phone: z.string().trim().max(40).default(""),
  signatureUrl: z.string().trim().regex(/^(\/media\/[0-9a-f-]{36})?$/).default(""),
  stampUrl: z.string().trim().regex(/^(\/media\/[0-9a-f-]{36})?$/).default(""),
});

export async function saveB2bSettings(_: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireAdmin("OWNER");
  const p = B2bIn.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message };
  const cur = await getSettings();
  await saveSettings({ ...cur, b2b: { ...cur.b2b, ...p.data, enabled: form.get("enabled") === "on" } });
  await audit(me.id, "settings.b2b", "setting", "site");
  revalidatePath("/", "layout");
  return { ok: "Сохранено" };
}
