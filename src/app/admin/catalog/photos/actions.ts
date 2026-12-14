"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema as s } from "@/db";
import { audit } from "@/lib/audit";
import { importGroup, scanDisk, type DiskScan, type GroupResult } from "@/lib/yadisk";
import { requireAdmin } from "@/lib/viewer";

const LAST = "yadisk-photos"; // последняя ссылка и настройки — чтобы в следующий раз не вводить заново

export async function scanPhotos(link: string, create: boolean, categoryId: string): Promise<{ error?: string; scan?: DiskScan }> {
  await requireAdmin();
  try {
    const scan = await scanDisk(String(link).slice(0, 500));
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
});

export async function importPhotos(input: z.input<typeof GroupIn>): Promise<{ error?: string; result?: GroupResult }> {
  const me = await requireAdmin();
  const p = GroupIn.safeParse(input);
  if (!p.success) return { error: "Неверные данные" };
  const d = p.data;
  try {
    const result = await importGroup(d.link, d.number, d.name, d.paths, { create: d.create, categoryId: d.categoryId || null }, me.id);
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
