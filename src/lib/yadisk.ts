/**
 * Фото товаров с Яндекс.Диска по публичной ссылке на папку.
 * Имя фото (или папки с фото) начинается с номера товара: «15.jpg», «15_2.jpg», папка «15».
 * Номер ищем в поле «Номер» товара, потом в артикуле. Нет такого товара — можно создать черновик.
 * Каждое фото берём один раз: повторная загрузка той же папки добавит только новые снимки.
 */
import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { isGroup } from "@/lib/attributes-pro";
import { slugify } from "@/lib/slug";
import { cleanDiskLink, isPhotoName, normNumber, parseKey } from "@/lib/yadisk-parse";

/** API Яндекс.Диска; в тестах — заглушка */
const API = () => (process.env.YADISK_API_URL || "https://cloud-api.yandex.net").replace(/\/$/, "");
const MAX_FILE = 40 * 1024 * 1024;
const MAX_PHOTOS = 2000;

interface DiskItem {
  name: string;
  type: "dir" | "file";
  path: string;
  md5?: string;
  size?: number;
  mime_type?: string;
  media_type?: string;
  file?: string;
}

async function api<T>(path: string, params: Record<string, string>): Promise<T> {
  const u = new URL(API() + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
  if (r.status === 404) throw new Error("Папка не найдена: проверьте ссылку и что доступ по ссылке открыт");
  if (!r.ok) throw new Error(`Яндекс.Диск не ответил (${r.status}). Попробуйте ещё раз через минуту`);
  return (await r.json()) as T;
}

type Listing = DiskItem & { _embedded?: { items: DiskItem[]; total: number; limit: number; offset: number } };

async function listDir(key: string, path: string): Promise<Listing> {
  const all: DiskItem[] = [];
  let head: Listing | null = null;
  for (let offset = 0; offset < 10_000; offset += 500) {
    const r = await api<Listing>("/v1/disk/public/resources", { public_key: key, path, limit: "500", offset: String(offset), preview_size: "S" });
    head ??= r;
    const items = r._embedded?.items ?? [];
    all.push(...items);
    if (r.type !== "dir" || items.length < 500) break;
  }
  return { ...head!, _embedded: head!._embedded ? { ...head!._embedded, items: all } : undefined };
}

const isPhoto = (it: DiskItem) => it.type === "file" && (it.media_type === "image" || /^image\//.test(it.mime_type ?? "")) && isPhotoName(it.name);
const byName = (a: DiskItem, b: DiskItem) => a.name.localeCompare(b.name, "ru", { numeric: true });

export interface DiskFile {
  path: string;
  name: string;
  md5: string;
}
export interface PhotoGroup {
  key: string; // папка + номер: одинаковые номера в разных папках — разные товары
  number: string;
  name: string; // название из имени файла/папки — для нового товара
  files: DiskFile[];
  folder: string; // в какой папке на Диске лежит: «Мел», «Кии / Longoni»; пусто — прямо в общей папке
  categoryId: string; // в какой категории искать номер (и создавать новый товар); «» — без категории
  product: { id: string; name: string } | null;
  fresh: number; // сколько фото ещё не загружали
}
export interface DiskScan {
  link: string;
  title: string;
  groups: PhotoGroup[];
  skipped: string[]; // фото без номера в названии
}

const src = (f: { md5: string; path: string }, link: string) => (f.md5 ? `yadisk:${f.md5}` : `yadisk:${link}:${f.path}`);

/**
 * Найти товары по номерам в одной категории: номер свой в каждой категории (кий №15 ≠ аксессуар №15).
 * Артикул (CUE-0015) один на весь магазин — по нему ищем везде. Номер важнее артикула.
 * Сравниваем без регистра и нулей впереди («015» = «15»).
 */
export async function productsByNumber(numbers: string[], categoryId: string | null) {
  const out = new Map<string, { id: string; name: string }>();
  if (!numbers.length) return out;
  const norm = [...new Set(numbers.map(normNumber))];
  const [byNumber, bySku] = await Promise.all([
    db
      .select({ id: s.product.id, name: s.product.name, number: s.product.number })
      .from(s.product)
      .where(and(sql`${s.product.number} is not null`, categoryId ? eq(s.product.categoryId, categoryId) : isNull(s.product.categoryId))),
    db.select({ id: s.product.id, name: s.product.name, sku: s.product.sku }).from(s.product).where(sql`${s.product.sku} is not null`),
  ]);
  for (const p of bySku) if (p.sku && norm.includes(normNumber(p.sku))) out.set(normNumber(p.sku), { id: p.id, name: p.name });
  for (const p of byNumber) if (p.number && norm.includes(normNumber(p.number))) out.set(normNumber(p.number), { id: p.id, name: p.name });
  return out;
}

/** Папка «Мел» → категория «Мел»; «Кии / Longoni» → «Кии». Не нашли — категория по умолчанию */
function guessCategory(folder: string, cats: { id: string; name: string }[], fallback: string) {
  if (!folder) return fallback;
  for (const part of folder.toLowerCase().split(" / ").reverse()) {
    const c =
      cats.find((x) => x.name.toLowerCase() === part) ??
      cats.find((x) => part.length >= 3 && (part.startsWith(x.name.toLowerCase()) || x.name.toLowerCase().startsWith(part)));
    if (c) return c.id;
  }
  return fallback;
}

/** Прочитать папку по ссылке: какие фото к каким номерам и товарам */
export async function scanDisk(raw: string, defaultCategory = ""): Promise<DiskScan> {
  const link = cleanDiskLink(raw);
  if (!link) throw new Error("Нужна публичная ссылка на папку Яндекс.Диска: https://disk.yandex.ru/d/…");
  const root = await listDir(link, "/");
  const groups = new Map<string, PhotoGroup>();
  const skipped: string[] = [];
  let total = 0;
  const add = (num: string, name: string, it: DiskItem, folder: string) => {
    if (total >= MAX_PHOTOS || (it.size ?? 0) > MAX_FILE) return;
    total++;
    const k = `${folder}|${normNumber(num)}`;
    const g = groups.get(k) ?? { key: k, number: num, name: "", files: [], folder, categoryId: "", product: null, fresh: 0 };
    if (!g.name && name) g.name = name;
    g.files.push({ path: it.path, name: it.name, md5: it.md5 ?? "" });
    groups.set(k, g);
  };
  // Все фото внутри папки с номером — к этому номеру (вложенные папки тоже)
  const collect = async (path: string, num: string, name: string, depth: number, folder: string) => {
    const d = await listDir(link, path);
    const items = (d._embedded?.items ?? []).sort(byName);
    for (const it of items) if (isPhoto(it)) add(num, name, it, folder);
    if (depth < 2) for (const it of items) if (it.type === "dir") await collect(it.path, num, name, depth + 1, folder);
  };
  // Папки без номера («Мел», «Кии») — разделы: заходим внутрь и запоминаем, откуда фото
  const walk = async (items: DiskItem[], depth: number, folder: string) => {
    for (const it of items.sort(byName)) {
      if (it.type === "dir") {
        const k = parseKey(it.name, false);
        if (k) await collect(it.path, k.number, k.name, 0, folder);
        else if (depth < 3) await walk((await listDir(link, it.path))._embedded?.items ?? [], depth + 1, folder ? `${folder} / ${it.name}` : it.name);
      } else if (isPhoto(it)) {
        const k = parseKey(it.name, true);
        if (k) add(k.number, k.name, it, folder);
        else skipped.push(folder ? `${folder} / ${it.name}` : it.name);
      }
    }
  };
  if (root.type === "file") {
    // Ссылка на одно фото
    const k = isPhoto(root) ? parseKey(root.name, true) : null;
    if (k) add(k.number, k.name, { ...root, path: "/" }, "");
    else skipped.push(root.name);
  } else await walk(root._embedded?.items ?? [], 0, "");

  const list = [...groups.values()];
  const cats = await db.select({ id: s.category.id, name: s.category.name }).from(s.category);
  const fallback = cats.some((c) => c.id === defaultCategory) ? defaultCategory : "";
  for (const g of list) g.categoryId = guessCategory(g.folder, cats, fallback);
  const found = new Map<string, { id: string; name: string }>();
  for (const cat of new Set(list.map((g) => g.categoryId)))
    for (const [k, v] of await productsByNumber(
      list.filter((g) => g.categoryId === cat).map((g) => g.number),
      cat || null,
    ))
      found.set(`${cat}|${k}`, v);
  const [done] = await Promise.all([
    (async () => {
      const keys = list.flatMap((g) => g.files.map((f) => src(f, link)));
      const got = new Set<string>();
      for (let i = 0; i < keys.length; i += 500) {
        const part = keys.slice(i, i + 500);
        for (const r of await db.select({ source: s.photoImport.source }).from(s.photoImport).where(inArray(s.photoImport.source, part))) got.add(r.source);
      }
      return got;
    })(),
  ]);
  for (const g of list) {
    g.product = found.get(`${g.categoryId}|${normNumber(g.number)}`) ?? null;
    g.fresh = g.files.filter((f) => !done.has(src(f, link))).length;
  }
  list.sort((a, b) => a.folder.localeCompare(b.folder, "ru") || a.number.localeCompare(b.number, "ru", { numeric: true }));
  return { link, title: root.name, groups: list, skipped: skipped.slice(0, 50) };
}

/** Скачать одно фото с публичной папки. Ссылку на скачивание берём у Яндекса, не у браузера */
async function download(link: string, path: string): Promise<{ buf: Buffer; md5: string } | null> {
  const meta = await api<DiskItem>("/v1/disk/public/resources", { public_key: link, path });
  if (!isPhoto(meta) || (meta.size ?? 0) > MAX_FILE) return null;
  const { href } = await api<{ href: string }>("/v1/disk/public/resources/download", { public_key: link, path });
  const u = new URL(href);
  const okHost = /(^|\.)(yandex\.(net|ru|com)|yadi\.sk)$/i.test(u.hostname) || u.origin === new URL(API()).origin;
  if (!okHost || !/^https?:$/.test(u.protocol)) return null;
  const r = await fetch(u, { signal: AbortSignal.timeout(60_000), redirect: "follow" });
  if (!r.ok) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 60 || buf.length > MAX_FILE) return null;
  return { buf, md5: meta.md5 ?? "" };
}

async function freeSlug(base: string) {
  const root = (slugify(base) || "tovar").slice(0, 70);
  for (let i = 1; i < 1000; i++) {
    const slug = i === 1 ? root : `${root}-${i}`;
    if (!(await db.query.product.findFirst({ where: eq(s.product.slug, slug), columns: { id: true } }))) return slug;
  }
  return `${root}-${Date.now().toString(36)}`;
}

/** Черновик товара под номер: название из имени файла или «Кий №15», цена 0 — заполнить перед публикацией */
async function createDraft(number: string, nameHint: string, categoryId: string | null) {
  const cat = categoryId ? await db.query.category.findFirst({ where: eq(s.category.id, categoryId), columns: { name: true, slug: true } }) : null;
  const cue = isGroup("cues", cat);
  const name = (nameHint ? `${cue && !/^ки[йя]/i.test(nameHint) ? "Кий " : ""}${nameHint} №${number}` : `${cue ? "Кий" : "Товар"} №${number}`).slice(0, 200);
  const { nextSku } = await import("@/lib/sku");
  const [p] = await db
    .insert(s.product)
    .values({
      name,
      slug: await freeSlug(cue ? `kiy-${number}` : name),
      number,
      sku: await nextSku(categoryId),
      categoryId,
      price: 0,
      visibility: "DRAFT",
      isUnique: cue,
      ...(cue ? { weightGrams: 1500, lengthCm: 150, widthCm: 10, heightCm: 10 } : {}),
    })
    .returning({ id: s.product.id, name: s.product.name });
  await db.insert(s.productVariant).values({ productId: p.id, name: "Основной", stock: 0, isActive: true, sortOrder: 0 });
  await import("@/lib/shop-barcodes").then((m) => m.syncSkuToBarcode([p.id])).catch(() => {});
  return p;
}

export interface GroupResult {
  number: string;
  productId: string | null;
  productName: string;
  created: boolean;
  added: number;
  failed: number;
}

/**
 * Загрузить фото одного номера: найти товар (или создать черновик) и добавить к нему новые фото в конец.
 * Пути файлов пришли из браузера — каждое фото заново проверяем у Яндекса по этой же публичной ссылке.
 */
export async function importGroup(
  raw: string,
  number: string,
  nameHint: string,
  paths: string[],
  opts: { create: boolean; categoryId: string | null; batch: string },
  userId: string,
): Promise<GroupResult> {
  const link = cleanDiskLink(raw);
  if (!link) throw new Error("Неверная ссылка на Яндекс.Диск");
  const res: GroupResult = { number, productId: null, productName: "", created: false, added: 0, failed: 0 };
  // Номер ищем только в категории этой папки — фото аксессуара не уйдёт к кию с тем же номером
  let product = (await productsByNumber([number], opts.categoryId)).get(normNumber(number)) ?? null;
  if (!product) {
    if (!opts.create) return res;
    try {
      product = await createDraft(number, nameHint, opts.categoryId);
      res.created = true;
    } catch {
      // Номер успели занять параллельно — берём тот товар
      product = (await productsByNumber([number], opts.categoryId)).get(normNumber(number)) ?? null;
      if (!product) throw new Error(`Не получилось создать товар №${number}`);
    }
  }
  res.productId = product.id;
  res.productName = product.name;
  const { saveImageBuffer } = await import("@/lib/media-upload");
  const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${s.productImage.sortOrder}), -1)::int` }).from(s.productImage).where(eq(s.productImage.productId, product.id));
  let order = n + 1;
  for (const path of paths.slice(0, 60)) {
    try {
      if (await db.query.photoImport.findFirst({ where: eq(s.photoImport.source, `yadisk:${link}:${path}`), columns: { source: true } })) continue;
      const got = await download(link, path);
      if (!got) {
        res.failed++;
        continue;
      }
      const source = got.md5 ? `yadisk:${got.md5}` : `yadisk:${link}:${path}`;
      if (await db.query.photoImport.findFirst({ where: eq(s.photoImport.source, source), columns: { source: true } })) continue;
      const url = await saveImageBuffer(got.buf, userId);
      await db.insert(s.productImage).values({ productId: product.id, url, alt: product.name, sortOrder: order++ });
      await db.insert(s.photoImport).values({ source, productId: product.id, url, batch: opts.batch }).onConflictDoNothing();
      res.added++;
    } catch {
      res.failed++;
    }
  }
  return res;
}

// ---------- История загрузок и отмена ----------

/** Ключ загрузки: новая — по номеру загрузки, старые (до истории) — по дню */
const batchKey = sql<string>`coalesce(${s.photoImport.batch}, 'day:' || to_char(${s.photoImport.createdAt} at time zone 'Europe/Moscow', 'YYYY-MM-DD'))`;

export interface ImportBatch {
  key: string;
  at: Date;
  photos: number;
  products: { id: string; name: string; category: string | null; number: string | null; photos: number; thumbs: string[]; draft: boolean }[];
}

/** Последние загрузки: когда, сколько фото, к каким товарам */
export async function importHistory(limit = 15): Promise<ImportBatch[]> {
  const heads = await db
    .select({ key: batchKey, at: sql<Date>`max(${s.photoImport.createdAt})`, photos: sql<number>`count(*)::int` })
    .from(s.photoImport)
    .groupBy(batchKey)
    .orderBy(desc(sql`max(${s.photoImport.createdAt})`))
    .limit(limit);
  if (!heads.length) return [];
  const rows = await db
    .select({
      key: batchKey,
      url: s.photoImport.url,
      productId: s.product.id,
      name: s.product.name,
      number: s.product.number,
      visibility: s.product.visibility,
      category: sql<string | null>`(select ${s.category.name} from ${s.category} where ${s.category.id} = ${s.product.categoryId})`,
    })
    .from(s.photoImport)
    .innerJoin(s.product, eq(s.product.id, s.photoImport.productId))
    .where(inArray(batchKey, heads.map((h) => h.key)))
    .orderBy(s.photoImport.createdAt);
  return heads.map((h) => {
    const mine = rows.filter((r) => r.key === h.key);
    const byProduct = new Map<string, ImportBatch["products"][number]>();
    for (const r of mine) {
      const p = byProduct.get(r.productId) ?? { id: r.productId, name: r.name, category: r.category, number: r.number, photos: 0, thumbs: [], draft: r.visibility === "DRAFT" };
      p.photos++;
      if (p.thumbs.length < 4) p.thumbs.push(r.url);
      byProduct.set(r.productId, p);
    }
    return { key: h.key, at: new Date(h.at), photos: h.photos, products: [...byProduct.values()] };
  });
}

/**
 * Отменить загрузку (целиком или у одного товара): убрать её фото из карточек и из базы.
 * Пустой черновик, который создала эта загрузка (цена 0, других фото нет), тоже удаляем — он был нужен только под эти фото.
 * После отмены те же фото с Диска можно загрузить заново — уже к правильным товарам.
 */
export async function undoImport(key: string, productId?: string) {
  const rows = await db
    .select({ source: s.photoImport.source, url: s.photoImport.url, productId: s.photoImport.productId })
    .from(s.photoImport)
    .where(and(eq(batchKey, key), productId ? eq(s.photoImport.productId, productId) : undefined));
  if (!rows.length) return { photos: 0, removedProducts: 0 };
  const urls = rows.map((r) => r.url);
  const ids = [...new Set(rows.map((r) => r.productId))];
  let removedProducts = 0;
  await db.transaction(async (tx) => {
    await tx.delete(s.productImage).where(and(inArray(s.productImage.url, urls), inArray(s.productImage.productId, ids)));
    await tx.delete(s.photoImport).where(inArray(s.photoImport.source, rows.map((r) => r.source)));
    for (const id of ids) {
      const p = await tx.query.product.findFirst({ where: eq(s.product.id, id), columns: { visibility: true, price: true, number: true } });
      if (!p || p.visibility !== "DRAFT" || p.price !== 0 || !p.number) continue;
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.productImage).where(eq(s.productImage.productId, id));
      const [{ m }] = await tx.select({ m: sql<number>`count(*)::int` }).from(s.photoImport).where(eq(s.photoImport.productId, id));
      if (n === 0 && m === 0) {
        // Если на товар что-то уже ссылается (продажа, движение по складу) — оставляем, просто без фото
        try {
          await tx.transaction(async (sp) => {
            await sp.delete(s.product).where(eq(s.product.id, id));
          });
          removedProducts++;
        } catch {}
      }
    }
    // Сами файлы фото больше нигде не нужны
    const ok = urls.map((u) => u.match(/^\/media\/([\w-]+)$/)?.[1]).filter((x): x is string => !!x);
    const still = ok.length ? await tx.select({ url: s.productImage.url }).from(s.productImage).where(inArray(s.productImage.url, urls)) : [];
    const keep = new Set(still.map((r) => r.url));
    const drop = ok.filter((id) => !keep.has(`/media/${id}`));
    if (drop.length) await tx.delete(s.media).where(inArray(s.media.id, drop));
  });
  return { photos: rows.length, removedProducts, productIds: ids };
}
