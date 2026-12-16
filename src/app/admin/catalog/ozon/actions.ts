"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { getOzonConfig, loadOzonTree, OzonError, ozonCheck, ozonExport, ozonSync, ozonWarehouses, saveOzonConfig, type OzonCategory } from "@/lib/ozon";
import { requireAdmin } from "@/lib/viewer";

type R = { ok?: string; error?: string };
const fail = (e: unknown): R => ({ error: e instanceof OzonError ? e.message : "Не получилось — попробуйте ещё раз" });
const done = () => revalidatePath("/admin/catalog/ozon");

const Keys = z.object({
  clientId: z.string().trim().regex(/^\d{1,20}$/, "Client-Id — это число из кабинета Ozon"),
  apiKey: z.string().trim().max(200).default(""),
  markup: z.coerce.number().min(0, "Наценка от 0 %").max(300),
  vat: z.enum(["0", "0.05", "0.07", "0.1", "0.2", "0.22"]),
  autoSync: z.string().optional(),
});

/** Ключи Ozon, наценка, НДС — и сразу проверка: Ozon отдал склады — значит ключ верный */
export async function saveOzonKeys(_: R, form: FormData): Promise<R> {
  const me = await requireAdmin();
  const d = Keys.safeParse(Object.fromEntries(form));
  if (!d.success) return { error: d.error.issues[0]?.message ?? "Проверьте поля" };
  const cur = await getOzonConfig();
  if (!d.data.apiKey && !cur.apiKey) return { error: "Вставьте API-ключ из кабинета Ozon" };
  const cfg = await saveOzonConfig({
    clientId: d.data.clientId,
    apiKeyPlain: d.data.apiKey || undefined,
    markup: d.data.markup,
    vat: d.data.vat,
    autoSync: d.data.autoSync === "on",
  });
  await audit(me.id, "ozon.settings", "setting", "ozon", { clientId: d.data.clientId, markup: d.data.markup, vat: d.data.vat, keyChanged: !!d.data.apiKey });
  done();
  try {
    const wh = await ozonWarehouses(cfg);
    return { ok: `Ozon подключён. Складов: ${wh.length}${wh.length ? " — выберите склад ниже" : " — создайте склад FBS в кабинете Ozon"}` };
  } catch (e) {
    return fail(e);
  }
}

export async function listWarehouses(): Promise<{ list?: { id: string; name: string }[]; error?: string }> {
  await requireAdmin();
  try {
    return { list: await ozonWarehouses(await getOzonConfig()) };
  } catch (e) {
    return fail(e);
  }
}

export async function chooseWarehouse(id: string, name: string): Promise<R> {
  const me = await requireAdmin();
  await saveOzonConfig({ warehouseId: String(id).slice(0, 40), warehouseName: String(name).slice(0, 200) });
  await audit(me.id, "ozon.warehouse", "setting", "ozon", { id });
  done();
  return { ok: `Склад: ${name}` };
}

export async function refreshTree(): Promise<R> {
  await requireAdmin();
  try {
    const n = await loadOzonTree(await getOzonConfig());
    done();
    return { ok: `Категории Ozon загружены: ${n}` };
  } catch (e) {
    return fail(e);
  }
}

const Cat = z.object({ dcId: z.number().int().positive(), typeId: z.number().int().positive(), path: z.string().max(400) });

/** Наша категория → категория Ozon (null — убрать) */
export async function mapCategory(categoryId: string, cat: OzonCategory | null): Promise<R> {
  const me = await requireAdmin();
  const cfg = await getOzonConfig();
  const categories = { ...cfg.categories };
  if (cat) {
    const c = Cat.safeParse(cat);
    if (!c.success) return { error: "Нет такой категории" };
    categories[String(categoryId).slice(0, 64)] = c.data;
  } else delete categories[categoryId];
  await saveOzonConfig({ categories });
  await audit(me.id, "ozon.category", "category", categoryId, cat);
  done();
  return { ok: cat ? `Категория Ozon: ${cat.path}` : "Категория Ozon снята" };
}

export async function exportToOzon(productIds: string[]): Promise<R> {
  const me = await requireAdmin();
  const ids = z.array(z.string().regex(/^[\w-]{8,64}$/)).min(1, "Отметьте товары").max(500).safeParse(productIds);
  if (!ids.success) return { error: ids.error.issues[0]?.message ?? "Отметьте товары" };
  try {
    const r = await ozonExport(ids.data);
    await audit(me.id, "ozon.export", "product", null, { count: ids.data.length, sent: r.sent });
    done();
    const ok = r.sent ? `Отправлено на Ozon: ${r.sent}. Ozon проверит карточки за несколько минут — нажмите «Проверить статус».` : undefined;
    return { ok, error: r.skipped.length ? `Не отправлены: ${r.skipped.join("; ")}` : undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function checkOzon(): Promise<R> {
  await requireAdmin();
  try {
    const r = await ozonCheck();
    done();
    return { ok: `На Ozon: ${r.imported}, с ошибками: ${r.failed}, ещё проверяются: ${r.pending}` };
  } catch (e) {
    return fail(e);
  }
}

export async function syncOzon(): Promise<R> {
  const me = await requireAdmin();
  try {
    const r = await ozonSync();
    await audit(me.id, "ozon.sync", "setting", "ozon", { prices: r.prices, stocks: r.stocks });
    done();
    return { ok: `Цены обновлены: ${r.prices}, остатки: ${r.stocks}`, error: r.errors.length ? r.errors.join("; ") : undefined };
  } catch (e) {
    return fail(e);
  }
}

/** Поиск категории Ozon по словам: «кий», «бильярд мел» */
export async function searchOzonCategories(q: string): Promise<OzonCategory[]> {
  await requireAdmin();
  const { ozonTree } = await import("@/lib/ozon");
  const words = String(q).toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (!words.length) return [];
  const { list } = await ozonTree();
  return list.filter((c) => words.every((w) => c.path.toLowerCase().includes(w))).slice(0, 25);
}
