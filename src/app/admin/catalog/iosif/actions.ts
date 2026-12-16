"use server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema as s } from "@/db";
import { audit } from "@/lib/audit";
import { saveIosifSettings } from "@/lib/iosif";
import { requireAdmin } from "@/lib/viewer";

type R = { ok?: string; error?: string };

const In = z.object({
  queueProductId: z.string().max(64).default(""),
  nextRoundAt: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).default(""),
  slots: z.coerce.number().int().min(0).max(1000).default(0),
  photos: z.string().max(20_000).default("[]"),
});
const Photos = z.array(z.string().regex(/^(\/media\/|\/images\/)[^\s"<>]+$/)).max(24, "До 24 фото");

/** Очередь на кии Терзяна: какой товар продаём, когда следующий набор, сколько мест */
export async function saveIosif(_: R, form: FormData): Promise<R> {
  const me = await requireAdmin();
  const d = In.safeParse(Object.fromEntries(form));
  if (!d.success) return { error: "Проверьте поля" };
  let raw: unknown = [];
  try {
    raw = JSON.parse(d.data.photos);
  } catch {}
  const photos = Photos.safeParse(raw);
  if (!photos.success) return { error: photos.error.issues[0]?.message ?? "Ошибка в списке фото" };
  if (d.data.queueProductId && !(await db.query.product.findFirst({ where: eq(s.product.id, d.data.queueProductId), columns: { id: true } })))
    return { error: "Нет такого товара" };
  const value = { ...d.data, photos: photos.data };
  await saveIosifSettings(value);
  await audit(me.id, "iosif.settings", "setting", "iosif-page", { ...value, photos: value.photos.length });
  revalidatePath("/iosif-abramov");
  revalidatePath("/admin/catalog/iosif");
  return { ok: "Сохранено" };
}
