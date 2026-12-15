"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema as s } from "@/db";
import { audit } from "@/lib/audit";
import { normNumber } from "@/lib/yadisk-parse";
import { importGroup, productsByNumber, scanDisk, undoImport, type DiskScan, type GroupResult } from "@/lib/yadisk";
import { requireAdmin } from "@/lib/viewer";

const LAST = "yadisk-photos"; // последняя ссылка и настройки — чтобы в следующий раз не вводить заново

export async function scanPhotos(link: string, create: boolean, categoryId: string): Promise<{ error?: string; scan?: DiskScan }> {
  await requireAdmin();
  try {
    const scan = await scanDisk(String(link).slice(0, 500), String(categoryId).slice(0, 64));
    const value = { link: scan.link, create: !!create, categoryId: String(categoryId).slice(0, 64) };
    await db.insert(s.setting).values({ key: LAST, value }).onConflictDoUpdate({ target: s.setting.key, set: { value, updatedAt: new Date() } });
    return { scan };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Не получилось прочитать папку" };
  }
}

const GroupIn = z.object({
  link: z.string().max(500),
  number: z.string().trim().min(1).max(40),
  name: z.string().max(150).default(""),
  paths: z.array(z.string().max(1000)).min(1).max(60),
  create: z.boolean(),
  categoryId: z.string().max(64).default(""),
  batch: z.string().regex(/^[\w-]{8,64}$/),
});

export async function importPhotos(input: z.input<typeof GroupIn>): Promise<{ error?: string; result?: GroupResult }> {
  const me = await requireAdmin();
  const p = GroupIn.safeParse(input);
  if (!p.success) return { error: "Неверные данные" };
  const d = p.data;
  try {
    const result = await importGroup(d.link, d.number, d.name, d.paths, { create: d.create, categoryId: d.categoryId || null, batch: d.batch }, me.id);
    if (result.productId && (result.added || result.created))
      await audit(me.id, result.created ? "product.create_from_photos" : "product.photos_yadisk", "product", result.productId, { number: d.number, added: result.added });
    return { result };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Не получилось загрузить фото" };
  }
}

export async function photosDone() {
  await requireAdmin();
  revalidatePath("/", "layout");
}

/** Поменяли категорию папки — заново находим товары по номерам уже в ней */
export async function matchInCategory(numbers: string[], categoryId: string): Promise<Record<string, { id: string; name: string } | null>> {
  await requireAdmin();
  const list = z.array(z.string().max(40)).max(2000).parse(numbers);
  const found = await productsByNumber(list, String(categoryId).slice(0, 64) || null);
  return Object.fromEntries(list.map((n) => [n, found.get(normNumber(n)) ?? null]));
}

/** Отменить загрузку целиком или у одного товара */
export async function undoPhotos(key: string, productId?: string): Promise<{ error?: string; ok?: string }> {
  const me = await requireAdmin();
  if (!/^(day:\d{4}-\d{2}-\d{2}|[\w-]{8,64})$/.test(key)) return { error: "Неверная загрузка" };
  const r = await undoImport(key, productId && /^[\w-]{8,64}$/.test(productId) ? productId : undefined);
  await audit(me.id, "product.photos_yadisk_undo", "product", productId ?? null, { key, photos: r.photos, removedProducts: r.removedProducts });
  revalidatePath("/", "layout");
  return { ok: `Убрано фото: ${r.photos}${r.removedProducts ? `, удалено пустых черновиков: ${r.removedProducts}` : ""}` };
}
