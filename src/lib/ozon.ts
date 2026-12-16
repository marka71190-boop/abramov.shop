/**
 * Ozon Seller API: выгрузка наших товаров на Ozon, цены и остатки.
 * Один вариант товара = одно предложение на Ozon (offer_id). Цена на Ozon = наша цена + наценка (%),
 * остаток = остаток центрального склада. Ключ продавца хранится зашифрованным.
 * В автотестах вместо Ozon — заглушка (OZON_API_URL).
 */
import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { attrValues, listAttributes } from "@/lib/attributes";
import { serverSecret } from "@/lib/secret";
import { SITE } from "@/lib/site";
import { shopVariants } from "@/lib/variant-names";

const API = () => (process.env.OZON_API_URL || "https://api-seller.ozon.ru").replace(/\/$/, "");
const KEY = "ozon";
const TREE_KEY = "ozon-tree";

// Атрибуты Ozon, общие для всех категорий
const A_BRAND = 85;
const A_MODEL = 9048; // «Название модели» — по нему Ozon объединяет варианты в одну карточку
const A_ANNOTATION = 4191; // «Аннотация» — описание
const NO_BRAND = { id: 126745801, value: "Нет бренда" };

export interface OzonCategory {
  dcId: number; // description_category_id
  typeId: number;
  path: string; // «Спорт и отдых › Бильярд › Кий»
}

export interface OzonConfig {
  clientId: string;
  apiKey: string; // зашифрован
  keyTail: string; // последние 4 символа — показать, что ключ сохранён
  markup: number; // наценка, %
  vat: string; // НДС для Ozon: "0", "0.05", "0.07", "0.1", "0.2", "0.22"
  warehouseId: string;
  warehouseName: string;
  categories: Record<string, OzonCategory>; // наша категория → категория и тип Ozon
  autoSync: boolean; // раз в час отправлять цены и остатки
}

const DEFAULTS: OzonConfig = { clientId: "", apiKey: "", keyTail: "", markup: 0, vat: "0", warehouseId: "", warehouseName: "", categories: {}, autoSync: true };

export class OzonError extends Error {}

// ---------- Ключ: шифруем, чтобы из копии базы его нельзя было прочитать

const cipherKey = () => createHash("sha256").update(`${serverSecret("dev")}:ozon`).digest();
function encrypt(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", cipherKey(), iv);
  const data = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}
function decrypt(blob: string) {
  try {
    const [iv, tag, data] = blob.split(".").map((x) => Buffer.from(x, "base64url"));
    const d = createDecipheriv("aes-256-gcm", cipherKey(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString("utf8");
  } catch {
    return "";
  }
}

export async function getOzonConfig(): Promise<OzonConfig> {
  const row = await db.query.setting.findFirst({ where: eq(s.setting.key, KEY) });
  return { ...DEFAULTS, ...((row?.value ?? {}) as Partial<OzonConfig>) };
}

export async function saveOzonConfig(patch: Partial<OzonConfig> & { apiKeyPlain?: string }) {
  const cur = await getOzonConfig();
  const { apiKeyPlain, ...rest } = patch;
  const next: OzonConfig = { ...cur, ...rest };
  if (apiKeyPlain) {
    next.apiKey = encrypt(apiKeyPlain);
    next.keyTail = apiKeyPlain.slice(-4);
  }
  await db
    .insert(s.setting)
    .values({ key: KEY, value: next })
    .onConflictDoUpdate({ target: s.setting.key, set: { value: next, updatedAt: new Date() } });
  return next;
}

export const ozonConnected = (c: OzonConfig) => !!(c.clientId && c.apiKey);

/** Запрос к Ozon. Ошибку Ozon показываем по-русски, ключ в тексте ошибки не попадает */
async function api<T>(cfg: OzonConfig, path: string, body: unknown): Promise<T> {
  if (!ozonConnected(cfg)) throw new OzonError("Ozon не подключён: впишите Client-Id и API-ключ");
  const key = decrypt(cfg.apiKey);
  if (!key) throw new OzonError("Ключ Ozon не читается — впишите его заново");
  let r: Response;
  try {
    r = await fetch(`${API()}${path}`, {
      method: "POST",
      headers: { "Client-Id": cfg.clientId, "Api-Key": key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new OzonError("Ozon не отвечает — попробуйте через минуту");
  }
  const text = await r.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {}
  if (!r.ok) {
    const msg = (json as { message?: string } | null)?.message ?? "";
    if (r.status === 401 || r.status === 403) throw new OzonError("Ozon не принял ключ: проверьте Client-Id и API-ключ (нужна роль «Admin» или «Товары» и «Цены и остатки»)");
    throw new OzonError(`Ozon ответил ошибкой ${r.status}${msg ? `: ${msg}` : ""}`);
  }
  return json as T;
}

// ---------- Подключение и справочники

export async function ozonWarehouses(cfg: OzonConfig) {
  const r = await api<{ result?: { warehouse_id: number | string; name: string; status?: string }[] }>(cfg, "/v1/warehouse/list", {});
  return (r.result ?? []).map((w) => ({ id: String(w.warehouse_id), name: w.name, status: w.status ?? "" }));
}

interface TreeNode {
  description_category_id?: number;
  category_name?: string;
  type_id?: number;
  type_name?: string;
  disabled?: boolean;
  children?: TreeNode[];
}

/** Дерево категорий Ozon — плоским списком «категория › тип», сохраняем у себя (оно большое и меняется редко) */
export async function loadOzonTree(cfg: OzonConfig): Promise<number> {
  const r = await api<{ result?: TreeNode[] }>(cfg, "/v1/description-category/tree", { language: "DEFAULT" });
  const out: OzonCategory[] = [];
  const walk = (nodes: TreeNode[], path: string[], dcId: number | null) => {
    for (const n of nodes) {
      if (n.disabled) continue;
      if (n.type_id && dcId) out.push({ dcId, typeId: n.type_id, path: [...path, n.type_name ?? ""].join(" › ") });
      else if (n.description_category_id) walk(n.children ?? [], [...path, n.category_name ?? ""], n.description_category_id);
    }
  };
  walk(r.result ?? [], [], null);
  await db
    .insert(s.setting)
    .values({ key: TREE_KEY, value: { at: new Date().toISOString(), list: out } })
    .onConflictDoUpdate({ target: s.setting.key, set: { value: { at: new Date().toISOString(), list: out }, updatedAt: new Date() } });
  return out.length;
}

export async function ozonTree(): Promise<{ at: string | null; list: OzonCategory[] }> {
  const row = await db.query.setting.findFirst({ where: eq(s.setting.key, TREE_KEY) });
  const v = (row?.value ?? null) as { at: string; list: OzonCategory[] } | null;
  return { at: v?.at ?? null, list: v?.list ?? [] };
}

/** Бренд из справочника Ozon; нет такого — «Нет бренда» */
async function brandValue(cfg: OzonConfig, cat: OzonCategory, brand: string, cache: Map<string, { id: number; value: string }>) {
  const k = `${cat.dcId}:${cat.typeId}:${brand.toLowerCase()}`;
  if (cache.has(k)) return cache.get(k)!;
  let v = NO_BRAND;
  if (brand) {
    try {
      const r = await api<{ result?: { id: number; value: string }[] }>(cfg, "/v1/description-category/attribute/values/search", {
        attribute_id: A_BRAND,
        description_category_id: cat.dcId,
        type_id: cat.typeId,
        value: brand,
        limit: 10,
      });
      const hit = (r.result ?? []).find((x) => x.value.toLowerCase() === brand.toLowerCase()) ?? null;
      if (hit) v = { id: hit.id, value: hit.value };
    } catch {}
  }
  cache.set(k, v);
  return v;
}

// ---------- Цены

/** Цена на Ozon: наша + наценка, вверх до 10 ₽. Возвращает копейки */
export function ozonPrice(kop: number, markup: number) {
  const rub = (kop / 100) * (1 + Math.max(0, markup) / 100);
  return Math.ceil(rub / 10) * 10 * 100;
}
const rubStr = (kop: number) => String(Math.round(kop / 100));

// ---------- Что выгружаем

export interface OzonRow {
  productId: string;
  name: string;
  categoryId: string | null;
  photos: number;
  variants: { id: string; name: string; price: number; stock: number; offerId: string; status: string; errors: string[]; ozonProductId: string | null }[];
}

const offerIdFor = (v: { id: string; sku: string | null }) => (v.sku && /^[\w.-]{1,50}$/.test(v.sku) ? v.sku : `ab-${v.id}`.slice(0, 50));

/** Товары для страницы Ozon: варианты, их статус на Ozon */
export async function ozonRows(): Promise<OzonRow[]> {
  const [products, offers] = await Promise.all([
    db.query.product.findMany({
      columns: { id: true, name: true, categoryId: true, price: true, visibility: true, channel: true },
      with: { variants: { where: eq(s.productVariant.isActive, true), orderBy: asc(s.productVariant.sortOrder) }, images: { columns: { id: true } } },
      orderBy: asc(s.product.name),
    }),
    db.select().from(s.ozonOffer),
  ]);
  const byVariant = new Map(offers.map((o) => [o.variantId, o]));
  return products
    .filter((p) => p.visibility !== "DRAFT" && p.channel !== "WHOLESALE" && p.variants.length)
    .map((p) => ({
      productId: p.id,
      name: p.name,
      categoryId: p.categoryId,
      photos: p.images.length,
      variants: shopVariants(p.variants).map((v) => {
        const o = byVariant.get(v.id);
        return {
          id: v.id,
          name: v.name,
          price: v.price ?? p.price,
          stock: v.stock,
          offerId: o?.offerId ?? offerIdFor(v),
          status: o?.status ?? "none",
          errors: o?.errors ?? [],
          ozonProductId: o?.ozonProductId ?? null,
        };
      }),
    }));
}

const abs = (u: string) => (u.startsWith("http") ? u : `${SITE.url}${u}${u.startsWith("/media/") ? "?w=1200" : ""}`);

/**
 * Выгрузить товары на Ozon (создать или обновить карточки). productIds — какие товары.
 * Ozon проверяет карточки сам; статус и ошибки забираем потом (ozonCheck).
 */
export async function ozonExport(productIds: string[]): Promise<{ sent: number; skipped: string[] }> {
  const cfg = await getOzonConfig();
  const products = await db.query.product.findMany({
    where: inArray(s.product.id, productIds),
    with: {
      variants: { where: eq(s.productVariant.isActive, true), orderBy: asc(s.productVariant.sortOrder) },
      images: { orderBy: asc(s.productImage.sortOrder) },
    },
  });
  const [attrs, vals] = await Promise.all([listAttributes(), attrValues(products.map((p) => p.id))]);
  const brandAttr = attrs.find((a) => a.key === "brand");
  const cache = new Map<string, { id: number; value: string }>();
  const skipped: string[] = [];
  const items: Record<string, unknown>[] = [];
  const rows: (typeof s.ozonOffer.$inferInsert)[] = [];
  for (const p of products) {
    const cat = p.categoryId ? cfg.categories[p.categoryId] : undefined;
    if (!cat) {
      skipped.push(`«${p.name}» — не выбрана категория Ozon`);
      continue;
    }
    if (!p.images.length) {
      skipped.push(`«${p.name}» — нет фото`);
      continue;
    }
    const brandName = (brandAttr && vals.get(p.id)?.get(brandAttr.id)) || "";
    const brand = await brandValue(cfg, cat, brandName, cache);
    const own = shopVariants(p.variants);
    for (const v of own) {
      const base = v.price ?? p.price;
      if (base <= 0) {
        skipped.push(`«${p.name}» — нет цены`);
        continue;
      }
      const price = ozonPrice(base, cfg.markup);
      const oldScaled = p.oldPrice ? ozonPrice(p.oldPrice, cfg.markup) : 0;
      const varImages = p.images.filter((i) => i.variantId === v.id);
      const general = p.images.filter((i) => !i.variantId);
      const pics = [...varImages, ...general].map((i) => abs(i.url)).slice(0, 15);
      const existing = await db.query.ozonOffer.findFirst({ where: eq(s.ozonOffer.variantId, v.id), columns: { offerId: true } });
      const offerId = existing?.offerId ?? offerIdFor(v);
      const name = (own.length > 1 ? `${p.name}, ${v.name}` : p.name).slice(0, 500); // у вариантов — своё название
      items.push({
        offer_id: offerId,
        name,
        description_category_id: cat.dcId,
        type_id: cat.typeId,
        price: rubStr(price),
        old_price: oldScaled > price * 1.05 ? rubStr(oldScaled) : "0",
        currency_code: "RUB",
        vat: cfg.vat || "0",
        weight: Math.max(1, p.weightGrams),
        weight_unit: "g",
        depth: Math.max(1, p.lengthCm * 10),
        width: Math.max(1, p.widthCm * 10),
        height: Math.max(1, p.heightCm * 10),
        dimension_unit: "mm",
        images: pics,
        primary_image: pics[0],
        barcode: v.barcode ?? undefined,
        attributes: [
          { id: A_BRAND, complex_id: 0, values: [{ dictionary_value_id: brand.id, value: brand.value }] },
          { id: A_MODEL, complex_id: 0, values: [{ value: p.name.slice(0, 200) }] },
          ...(p.description?.trim() ? [{ id: A_ANNOTATION, complex_id: 0, values: [{ value: p.description.trim().slice(0, 6000) }] }] : []),
        ],
      });
      rows.push({ variantId: v.id, productId: p.id, offerId, status: "processing", errors: [], price, stock: null });
    }
  }
  // Ozon принимает до 100 товаров за раз
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100);
    const r = await api<{ result?: { task_id?: number | string } }>(cfg, "/v3/product/import", { items: chunk });
    const taskId = String(r.result?.task_id ?? "");
    for (const row of rows.slice(i, i + 100)) {
      const v = { ...row, taskId };
      await db
        .insert(s.ozonOffer)
        .values(v)
        .onConflictDoUpdate({ target: s.ozonOffer.variantId, set: { status: "processing", errors: [], taskId, price: row.price } });
    }
  }
  return { sent: items.length, skipped };
}

interface ImportInfo {
  result?: { items?: { offer_id: string; product_id?: number; status?: string; errors?: { message?: string; description?: string; attribute_name?: string; level?: string }[] }[] };
}

/** Забрать у Ozon результат проверки карточек: «на Ozon» или ошибки модерации */
export async function ozonCheck(): Promise<{ imported: number; failed: number; pending: number }> {
  const cfg = await getOzonConfig();
  const waiting = await db.select().from(s.ozonOffer).where(and(eq(s.ozonOffer.status, "processing"), isNotNull(s.ozonOffer.taskId)));
  const tasks = [...new Set(waiting.map((w) => w.taskId!).filter(Boolean))];
  let imported = 0;
  let failed = 0;
  let pending = 0;
  for (const task of tasks) {
    const r = await api<ImportInfo>(cfg, "/v1/product/import/info", { task_id: Number(task) || task });
    for (const it of r.result?.items ?? []) {
      const errs = (it.errors ?? [])
        .filter((e) => (e.level ?? "error") !== "warning")
        .map((e) => [e.attribute_name, e.description || e.message].filter(Boolean).join(": "))
        .filter(Boolean);
      const status = it.status === "imported" && !errs.length ? "imported" : it.status === "failed" || errs.length ? "failed" : "processing";
      if (status === "imported") imported++;
      else if (status === "failed") failed++;
      else pending++;
      await db
        .update(s.ozonOffer)
        .set({ status, errors: errs.slice(0, 20), ozonProductId: it.product_id ? String(it.product_id) : null })
        .where(eq(s.ozonOffer.offerId, it.offer_id));
    }
  }
  return { imported, failed, pending };
}

/** Цены и остатки на Ozon — для всех выгруженных товаров. Остаток = центральный склад */
export async function ozonSync(): Promise<{ prices: number; stocks: number; errors: string[] }> {
  const cfg = await getOzonConfig();
  const offers = await db
    .select({ o: s.ozonOffer, v: s.productVariant, p: s.product })
    .from(s.ozonOffer)
    .innerJoin(s.productVariant, eq(s.productVariant.id, s.ozonOffer.variantId))
    .innerJoin(s.product, eq(s.product.id, s.ozonOffer.productId))
    .where(inArray(s.ozonOffer.status, ["imported", "processing"]));
  if (!offers.length) return { prices: 0, stocks: 0, errors: [] };
  const errors: string[] = [];
  const list = offers.map(({ o, v, p }) => {
    const hidden = p.visibility !== "PUBLISHED" || !v.isActive;
    return { offerId: o.offerId, variantId: o.variantId, price: ozonPrice(v.price ?? p.price, cfg.markup), stock: hidden ? 0 : Math.max(0, v.stock) };
  });
  let prices = 0;
  let stocks = 0;
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    const pr = await api<{ result?: { offer_id: string; updated: boolean; errors?: { message?: string }[] }[] }>(cfg, "/v1/product/import/prices", {
      prices: chunk.map((x) => ({ offer_id: x.offerId, price: rubStr(x.price), old_price: "0", currency_code: "RUB", auto_action_enabled: "UNKNOWN" })),
    });
    for (const r of pr.result ?? []) {
      if (r.updated) prices++;
      else if (r.errors?.length) errors.push(`${r.offer_id}: ${r.errors.map((e) => e.message).join("; ")}`);
    }
    if (cfg.warehouseId) {
      const st = await api<{ result?: { offer_id: string; updated: boolean; errors?: { message?: string }[] }[] }>(cfg, "/v2/products/stocks", {
        stocks: chunk.map((x) => ({ offer_id: x.offerId, stock: x.stock, warehouse_id: Number(cfg.warehouseId) || cfg.warehouseId })),
      });
      for (const r of st.result ?? []) {
        if (r.updated) stocks++;
        else if (r.errors?.length) errors.push(`${r.offer_id}: ${r.errors.map((e) => e.message).join("; ")}`);
      }
    }
    const now = new Date();
    for (const x of chunk) await db.update(s.ozonOffer).set({ price: x.price, stock: cfg.warehouseId ? x.stock : null, syncedAt: now }).where(eq(s.ozonOffer.variantId, x.variantId));
  }
  if (!cfg.warehouseId) errors.unshift("Не выбран склад Ozon — остатки не отправлены");
  return { prices, stocks, errors: errors.slice(0, 30) };
}

/** Раз в час: результат проверки карточек и свежие цены и остатки */
export async function ozonHourly() {
  const cfg = await getOzonConfig();
  if (!ozonConnected(cfg) || !cfg.autoSync) return;
  await ozonCheck();
  await ozonSync();
}
