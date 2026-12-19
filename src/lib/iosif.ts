/**
 * Страница Иосифа Абрамова: очередь на кии Данила Терзяна (набор раз в два месяца) и коллекция киёв Иосифа.
 * Место в очереди — обычный товар каталога: остаток = свободные места, оплата — как у любого заказа.
 */
import "server-only";
import { realStock } from "@/lib/site-stock";
import { and, asc, eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { isPublic } from "@/lib/visibility";
import { shopVariants } from "@/lib/variant-names";

const KEY = "iosif-page";

export interface IosifSettings {
  queueProductId: string; // товар «Место в очереди на кий Данила Терзяна»
  nextRoundAt: string; // YYYY-MM-DD — когда следующий набор; пусто — не показываем
  slots: number; // мест в наборе — для «осталось 3 из 10»; 0 — не показываем «из»
  photos: string[]; // фото Иосифа для галереи на странице (первое главное фото — постоянное, из /images)
}

export const IOSIF_DEFAULTS: IosifSettings = { queueProductId: "", nextRoundAt: "", slots: 0, photos: [] };

export async function getIosifSettings(): Promise<IosifSettings> {
  const row = await db.query.setting.findFirst({ where: eq(s.setting.key, KEY) });
  return { ...IOSIF_DEFAULTS, ...((row?.value ?? {}) as Partial<IosifSettings>) };
}

export async function saveIosifSettings(v: IosifSettings) {
  await db
    .insert(s.setting)
    .values({ key: KEY, value: v })
    .onConflictDoUpdate({ target: s.setting.key, set: { value: v, updatedAt: new Date() } });
}

export interface QueueOffer {
  slug: string;
  name: string;
  price: number;
  left: number; // свободных мест
  photo: string | null;
  description: string;
}

/** Текущий набор в очередь — если товар открыт на сайте */
export async function queueOffer(productId: string): Promise<QueueOffer | null> {
  if (!productId) return null;
  const p = await db.query.product.findFirst({
    where: eq(s.product.id, productId),
    with: {
      images: { orderBy: asc(s.productImage.sortOrder), limit: 1 },
      variants: { where: and(eq(s.productVariant.isActive, true)) },
    },
  });
  if (!p || !isPublic(p) || p.channel === "WHOLESALE") return null;
  const own = shopVariants(p.variants);
  const inStock = own.filter((v) => realStock(v) > 0);
  return {
    slug: p.slug,
    name: p.name,
    price: inStock.length ? Math.min(...inStock.map((v) => v.price ?? p.price)) : p.price,
    left: own.reduce((a, v) => a + realStock(v), 0),
    photo: p.images[0]?.url ?? null,
    description: p.description ?? "",
  };
}
