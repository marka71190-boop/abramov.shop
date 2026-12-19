/**
 * Витрина в клубе: страница «Кии на витрине» и QR-код на неё.
 * Кии добавляют и убирают в админке; карточки товаров остаются в каталоге как были.
 */
import "server-only";
import { siteStock } from "@/lib/site-stock";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { attrValues, formatAttr, listAttributes } from "@/lib/attributes";
import { SITE } from "@/lib/site";
import { isPublic } from "@/lib/visibility";
import { shopVariants } from "@/lib/variant-names";

export type Vitrina = typeof s.vitrina.$inferSelect;

/** Коллекция киёв Иосифа Абрамова — тот же список киёв, но показывается на его странице, а не как витрина клуба */
export const COLLECTION_SLUG = "kollekciya-iosifa-abramova";

export const vitrinaUrl = (slug: string) => `${SITE.url}/vitrina/${slug}`;

export interface VitrinaCue {
  id: string;
  slug: string;
  name: string;
  price: number;
  oldPrice: number | null;
  stock: number;
  photos: { url: string; alt: string }[];
  specs: { name: string; value: string }[]; // длина, вес, конструкция — коротко под названием
  description: string;
  isUnique: boolean;
  isExclusive: boolean;
  public: boolean; // открыт на сайте — гость увидит; скрытый и черновик на витрине не показываются
}

// Главное о кие на витрине: мастер, турняк и шафт, потом размеры
const SPEC_KEYS = ["brand", "butt", "shaft", "length", "weight", "construction", "inlays", "tip"];

export async function listVitrinas() {
  return db.select().from(s.vitrina).where(ne(s.vitrina.slug, COLLECTION_SLUG)).orderBy(asc(s.vitrina.createdAt));
}

export async function getVitrina(by: { slug: string } | { id: string }) {
  const [sc] = await db
    .select()
    .from(s.vitrina)
    .where("slug" in by ? eq(s.vitrina.slug, by.slug) : eq(s.vitrina.id, by.id))
    .limit(1);
  return sc ?? null;
}

/**
 * Кии витрины по порядку. publicOnly — только открытые на сайте (для гостя);
 * "collection" — ещё и скрытые: личные кии коллекции, которые показываем, но не продаём (черновики — нет)
 */
export async function vitrinaCues(vitrinaId: string, publicOnly: boolean | "collection"): Promise<VitrinaCue[]> {
  const rows = await db
    .select({ p: s.product })
    .from(s.vitrinaItem)
    .innerJoin(s.product, eq(s.product.id, s.vitrinaItem.productId))
    .where(eq(s.vitrinaItem.vitrinaId, vitrinaId))
    .orderBy(asc(s.vitrinaItem.sortOrder), asc(s.vitrinaItem.addedAt));
  const sellable = (p: typeof s.product.$inferSelect) => isPublic(p) && p.channel !== "WHOLESALE";
  const list = rows
    .map((r) => r.p)
    .filter((p) => !publicOnly || sellable(p) || (publicOnly === "collection" && p.visibility === "HIDDEN"));
  if (!list.length) return [];
  const ids = list.map((p) => p.id);
  const [images, variants, attrs, vals] = await Promise.all([
    db.select().from(s.productImage).where(inArray(s.productImage.productId, ids)).orderBy(asc(s.productImage.sortOrder)),
    db
      .select()
      .from(s.productVariant)
      .where(and(inArray(s.productVariant.productId, ids), eq(s.productVariant.isActive, true))),
    listAttributes(),
    attrValues(ids),
  ]);
  const specAttrs = SPEC_KEYS.map((k) => attrs.find((a) => a.key === k)).filter((a): a is NonNullable<typeof a> => !!a);
  return list.map((p) => {
    const own = shopVariants(variants.filter((v) => v.productId === p.id));
    const inStock = own.filter((v) => siteStock(v, p) > 0);
    const general = images.filter((i) => i.productId === p.id && !i.variantId);
    const photos = (general.length ? general : images.filter((i) => i.productId === p.id)).map((i) => ({ url: i.url, alt: i.alt || p.name }));
    const v = vals.get(p.id);
    return {
      id: p.id,
      slug: p.slug,
      name: p.name,
      price: inStock.length ? Math.min(...inStock.map((x) => x.price ?? p.price)) : p.price,
      oldPrice: p.oldPrice,
      stock: own.reduce((a, x) => a + siteStock(x, p), 0),
      photos,
      specs: specAttrs.filter((a) => v?.has(a.id)).map((a) => ({ name: a.name, value: formatAttr(a, v!.get(a.id)!) })),
      description: p.description ?? "",
      isUnique: p.isUnique,
      isExclusive: p.isExclusive,
      public: isPublic(p) && p.channel !== "WHOLESALE",
    };
  });
}
