"use server";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema as s } from "@/db";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/viewer";

const Ids = z.array(z.string().regex(/^[\w-]{8,64}$/)).min(1).max(1000);

/**
 * Перенести товары в другую категорию. Номер товара свой в каждой категории:
 * если в новой категории такой номер уже занят — этот товар не переносим и говорим, какой.
 */
export async function moveProducts(ids: string[], categoryId: string): Promise<{ ok?: string; error?: string; moved: string[] }> {
  const me = await requireAdmin();
  const list = Ids.safeParse(ids);
  if (!list.success) return { error: "Выберите товары", moved: [] };
  const target = categoryId ? await db.query.category.findFirst({ where: eq(s.category.id, categoryId), columns: { id: true, name: true } }) : null;
  if (categoryId && !target) return { error: "Нет такой категории", moved: [] };
  const rows = await db.select({ id: s.product.id, name: s.product.name, number: s.product.number }).from(s.product).where(inArray(s.product.id, list.data));
  const moved: string[] = [];
  const busy: string[] = [];
  for (const p of rows) {
    if (p.number) {
      const taken = await db.query.product.findFirst({
        where: and(eq(s.product.number, p.number), target ? eq(s.product.categoryId, target.id) : isNull(s.product.categoryId), ne(s.product.id, p.id)),
        columns: { name: true },
      });
      if (taken) {
        busy.push(`«${p.name}» — №${p.number} уже есть у «${taken.name}»`);
        continue;
      }
    }
    await db.update(s.product).set({ categoryId: target?.id ?? null, updatedAt: new Date() }).where(eq(s.product.id, p.id));
    moved.push(p.id);
  }
  if (moved.length) await audit(me.id, "product.move", "product", null, { ids: moved, categoryId: target?.id ?? null });
  revalidatePath("/", "layout");
  const where = target ? `в «${target.name}»` : "в «Без категории»";
  return {
    ok: moved.length ? `Перенесено ${where}: ${moved.length}` : undefined,
    error: busy.length ? `Не перенесены (номер уже занят в этой категории): ${busy.join("; ")}` : undefined,
    moved,
  };
}

/** Открыть или скрыть сразу несколько товаров */
export async function setProductsVisibility(ids: string[], visibility: string): Promise<{ ok?: string; error?: string }> {
  const me = await requireAdmin();
  const list = Ids.safeParse(ids);
  const v = z.enum(["PUBLISHED", "HIDDEN", "DRAFT"]).safeParse(visibility);
  if (!list.success || !v.success) return { error: "Выберите товары" };
  await db.update(s.product).set({ visibility: v.data, updatedAt: new Date() }).where(inArray(s.product.id, list.data));
  await audit(me.id, "product.visibility_bulk", "product", null, { ids: list.data, visibility: v.data });
  revalidatePath("/", "layout");
  return { ok: `Готово: ${list.data.length}` };
}

/** Отметить товар «Эксклюзив» (или снять отметку): золотое оформление карточки и значок в каталоге */
export async function setExclusive(id: string, on: boolean): Promise<{ ok?: string; error?: string }> {
  const me = await requireAdmin();
  const ok = Ids.safeParse([id]);
  if (!ok.success) return { error: "Нет такого товара" };
  const [p] = await db
    .update(s.product)
    .set({ isExclusive: !!on, updatedAt: new Date() })
    .where(eq(s.product.id, id))
    .returning({ name: s.product.name });
  if (!p) return { error: "Нет такого товара" };
  await audit(me.id, "product.exclusive", "product", id, { on: !!on });
  revalidatePath("/", "layout");
  return { ok: on ? `«${p.name}» — теперь «Эксклюзив»` : `С «${p.name}» снята отметка «Эксклюзив»` };
}
