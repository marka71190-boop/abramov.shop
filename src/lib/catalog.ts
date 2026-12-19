import "server-only";
import { siteStock } from "@/lib/site-stock";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { publicWhere, retailWhere } from "@/lib/visibility";
import { shopVariants } from "@/lib/variant-names";

export async function getPublicCategories() {
  return db.select().from(s.category).where(publicWhere(s.category)).orderBy(asc(s.category.sortOrder), asc(s.category.name));
}

/** Первые фото и остатки для списка товаров. */
export async function decorate(products: (typeof s.product.$inferSelect)[]) {
  if (!products.length) return [];
  const ids = products.map((p) => p.id);
  const [images, variants] = await Promise.all([
    db.select().from(s.productImage).where(inArray(s.productImage.productId, ids)).orderBy(asc(s.productImage.sortOrder)),
    db
      .select()
      .from(s.productVariant)
      .where(and(inArray(s.productVariant.productId, ids), eq(s.productVariant.isActive, true)))
      .orderBy(asc(s.productVariant.sortOrder)),
  ]);
  return products.map((p) => {
    // «Основной» рядом с настоящими вариантами покупателю не показываем
    const own = shopVariants(variants.filter((v) => v.productId === p.id));
    return {
      ...p,
      image: images.find((i) => i.productId === p.id && !i.variantId) ?? images.find((i) => i.productId === p.id) ?? null,
      // Фото для листания в карточке каталога: общие фото товара (не вариантов), до 6
      photos: images
        .filter((i) => i.productId === p.id && !i.variantId)
        .slice(0, 6)
        .map((i) => i.url),
      stock: own.reduce((a, v) => a + siteStock(v, p), 0),
      // Варианты для карточки: название, наличие, цена и своё фото — чтобы не заводить отдельную карточку на каждый
      variants: own.map((v) => ({
        id: v.id,
        name: v.name,
        stock: siteStock(v, p),
        price: v.price ?? p.price,
        image: images.find((i) => i.variantId === v.id)?.url ?? null,
      })),
    };
  });
}

export async function getPublicProductsByCategory(categoryId: string) {
  const rows = await db
    .select()
    .from(s.product)
    .where(and(retailWhere(s.product), eq(s.product.categoryId, categoryId)))
    .orderBy(asc(s.product.sortOrder), asc(s.product.name));
  return decorate(rows);
}

export async function getFeaturedLimited() {
  const rows = await db
    .select()
    .from(s.product)
    .where(and(retailWhere(s.product), eq(s.product.isLimited, true)))
    .orderBy(asc(s.product.sortOrder))
    .limit(1);
  const [p] = await decorate(rows);
  return p ?? null;
}

export async function getProductBySlug(slug: string) {
  const p = await db.query.product.findFirst({
    where: eq(s.product.slug, slug),
    with: {
      images: { orderBy: asc(s.productImage.sortOrder) },
      variants: { where: eq(s.productVariant.isActive, true), orderBy: asc(s.productVariant.sortOrder) },
      category: true,
    },
  });
  return p ? { ...p, variants: shopVariants(p.variants) } : null;
}

/** Открытые товары по списку id (для избранного), в том же порядке. */
export async function getPublicProductsByIds(ids: string[]) {
  if (!ids.length) return [];
  const rows = await db.select().from(s.product).where(and(retailWhere(s.product), inArray(s.product.id, ids)));
  const list = await decorate(rows);
  return ids.map((id) => list.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p);
}
