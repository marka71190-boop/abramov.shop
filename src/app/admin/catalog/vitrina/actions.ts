"use server";
import { and, asc, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema as s } from "@/db";
import { audit } from "@/lib/audit";
import { slugify } from "@/lib/slug";
import { requireAdmin } from "@/lib/viewer";

type R = { ok?: string; error?: string };
const Id = z.string().regex(/^[\w-]{8,64}$/);

async function refresh(vitrinaId: string) {
  const v = await db.query.vitrina.findFirst({ where: eq(s.vitrina.id, vitrinaId), columns: { slug: true } });
  revalidatePath("/admin/catalog/vitrina");
  if (v) revalidatePath(`/vitrina/${v.slug}`);
}

/** Поставить кий на витрину — в конец списка */
export async function addToVitrina(vitrinaId: string, productId: string): Promise<R> {
  const me = await requireAdmin();
  if (!Id.safeParse(vitrinaId).success || !Id.safeParse(productId).success) return { error: "Нет такого товара" };
  const p = await db.query.product.findFirst({ where: eq(s.product.id, productId), columns: { name: true } });
  if (!p) return { error: "Нет такого товара" };
  const [{ max }] = await db
    .select({ max: sql<number>`coalesce(max(${s.vitrinaItem.sortOrder}), -1)::int` })
    .from(s.vitrinaItem)
    .where(eq(s.vitrinaItem.vitrinaId, vitrinaId));
  await db.insert(s.vitrinaItem).values({ vitrinaId, productId, sortOrder: max + 1 }).onConflictDoNothing();
  await audit(me.id, "vitrina.add", "product", productId, { vitrinaId });
  await refresh(vitrinaId);
  return { ok: `«${p.name}» — на витрине` };
}

/** Убрать кий с витрины. Карточка товара на сайте остаётся */
export async function removeFromVitrina(vitrinaId: string, productId: string): Promise<R> {
  const me = await requireAdmin();
  if (!Id.safeParse(vitrinaId).success || !Id.safeParse(productId).success) return { error: "Нет такого товара" };
  await db.delete(s.vitrinaItem).where(and(eq(s.vitrinaItem.vitrinaId, vitrinaId), eq(s.vitrinaItem.productId, productId)));
  await audit(me.id, "vitrina.remove", "product", productId, { vitrinaId });
  await refresh(vitrinaId);
  return { ok: "Убран с витрины — в каталоге сайта он остался" };
}

/** Поменять местами с соседом: dir −1 — выше, +1 — ниже */
export async function moveInVitrina(vitrinaId: string, productId: string, dir: number): Promise<R> {
  await requireAdmin();
  if (!Id.safeParse(vitrinaId).success || !Id.safeParse(productId).success) return { error: "Нет такого товара" };
  const items = await db
    .select({ productId: s.vitrinaItem.productId })
    .from(s.vitrinaItem)
    .where(eq(s.vitrinaItem.vitrinaId, vitrinaId))
    .orderBy(asc(s.vitrinaItem.sortOrder), asc(s.vitrinaItem.addedAt));
  const ids = items.map((i) => i.productId);
  const at = ids.indexOf(productId);
  const to = at + (dir < 0 ? -1 : 1);
  if (at < 0 || to < 0 || to >= ids.length) return {};
  [ids[at], ids[to]] = [ids[to], ids[at]];
  await db.transaction(async (tx) => {
    for (const [i, pid] of ids.entries())
      await tx.update(s.vitrinaItem).set({ sortOrder: i }).where(and(eq(s.vitrinaItem.vitrinaId, vitrinaId), eq(s.vitrinaItem.productId, pid)));
  });
  await refresh(vitrinaId);
  return {};
}

const Info = z.object({
  title: z.string().trim().min(2, "Напишите название").max(120),
  address: z.string().trim().max(200),
  note: z.string().trim().max(400),
});

/** Название, адрес и подпись для гостя */
export async function saveVitrina(vitrinaId: string, _: R, form: FormData): Promise<R> {
  const me = await requireAdmin();
  if (!Id.safeParse(vitrinaId).success) return { error: "Нет такой витрины" };
  const d = Info.safeParse(Object.fromEntries(form));
  if (!d.success) return { error: d.error.issues[0]?.message ?? "Проверьте поля" };
  await db.update(s.vitrina).set(d.data).where(eq(s.vitrina.id, vitrinaId));
  await audit(me.id, "vitrina.update", "vitrina", vitrinaId, d.data);
  await refresh(vitrinaId);
  return { ok: "Сохранено" };
}

/** Новая витрина — например, для другого клуба. Свой адрес страницы и свой QR-код */
export async function createVitrina(_: R, form: FormData): Promise<R> {
  const me = await requireAdmin();
  const title = String(form.get("title") ?? "").trim().slice(0, 120);
  if (title.length < 2) return { error: "Напишите название, например «Кии в клубе на Красной»" };
  let slug = slugify(title).slice(0, 40) || "vitrina";
  for (let i = 2; await db.query.vitrina.findFirst({ where: eq(s.vitrina.slug, slug), columns: { id: true } }); i++) slug = `${slugify(title).slice(0, 36)}-${i}`;
  const [v] = await db.insert(s.vitrina).values({ title, slug }).returning({ id: s.vitrina.id });
  await audit(me.id, "vitrina.create", "vitrina", v.id, { title, slug });
  revalidatePath("/admin/catalog/vitrina");
  return { ok: `Витрина создана: /vitrina/${slug}` };
}
