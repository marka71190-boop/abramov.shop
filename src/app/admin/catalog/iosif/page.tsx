import type { Metadata } from "next";
import Link from "next/link";
import { asc, sql } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { cueMatcher } from "@/lib/cue-products";
import { getIosifSettings } from "@/lib/iosif";
import { requireAdmin } from "@/lib/viewer";
import { isPublic } from "@/lib/visibility";
import { COLLECTION_SLUG, getVitrina, vitrinaCues } from "@/lib/vitrina";
import { VitrinaEditor } from "../vitrina/VitrinaEditor";
import { IosifForm } from "./IosifForm";

export const metadata: Metadata = { title: "Страница Иосифа Абрамова" };
export const dynamic = "force-dynamic";

export default async function IosifAdminPage() {
  await requireAdmin();
  const [settings, rows, isCue, col] = await Promise.all([
    getIosifSettings(),
    db
      .select({
        id: s.product.id,
        name: s.product.name,
        number: s.product.number,
        categoryId: s.product.categoryId,
        visibility: s.product.visibility,
        publishAt: s.product.publishAt,
        image: sql<string | null>`(select i.url from product_image i where i.product_id = "product"."id" order by i.sort_order limit 1)`,
        stock: sql<number>`(select coalesce(sum(${s.productVariant.stock}), 0)::int from ${s.productVariant} where ${s.productVariant.productId} = ${s.product.id} and ${s.productVariant.isActive})`,
      })
      .from(s.product)
      .orderBy(asc(s.product.name)),
    cueMatcher(),
    getVitrina({ slug: COLLECTION_SLUG }),
  ]);
  const candidates = rows
    .map((r) => ({ id: r.id, name: r.name, number: r.number, image: r.image, cue: isCue(r), public: isPublic(r) }))
    .sort((a, b) => Number(b.cue) - Number(a.cue));
  // В очередь — товары со словом «очеред» первыми
  const queue = rows
    .map((r) => ({ id: r.id, name: r.name, stock: r.stock, public: isPublic(r) }))
    .sort((a, b) => Number(/очеред/i.test(b.name)) - Number(/очеред/i.test(a.name)));
  const items = col ? await vitrinaCues(col.id, false) : [];
  return (
    <>
      <p className="small" style={{ margin: 0 }}>
        <Link href="/admin/catalog">← Каталог</Link>
      </p>
      <h1>Страница Иосифа Абрамова</h1>
      <p className="muted" style={{ margin: 0 }}>
        Страница на сайте:{" "}
        <a href="/iosif-abramov" target="_blank" rel="noreferrer">
          abramov.shop/iosif-abramov
        </a>
        . Здесь — очередь на кии Даниила Терзяна и коллекция киёв Иосифа.
      </p>
      <IosifForm products={queue} value={settings} />
      {col && (
        <div className="stack">
          <h2 style={{ margin: "8px 0 0" }}>Коллекция киёв Иосифа</h2>
          <p className="muted small" style={{ margin: 0 }}>
            Кии, открытые на сайте, показываются с ценой и кнопкой «Подробнее» — их можно купить. Чтобы показать личный кий Иосифа без продажи — поставьте
            товару видимость «Скрыто»: в каталоге его не будет, а в коллекции он появится с фото и характеристиками, без цены. Черновики не показываются.
          </p>
          <VitrinaEditor compact vitrina={col} url="" qr="" items={items} candidates={candidates} />
        </div>
      )}
    </>
  );
}
