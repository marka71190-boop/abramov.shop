import type { Metadata } from "next";
import Link from "next/link";
import { asc, sql } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { cueMatcher } from "@/lib/cue-products";
import { qrSvg } from "@/lib/qr";
import { requireAdmin } from "@/lib/viewer";
import { isPublic } from "@/lib/visibility";
import { listVitrinas, vitrinaCues, vitrinaUrl } from "@/lib/vitrina";
import { NewVitrina, VitrinaEditor } from "./VitrinaEditor";

export const metadata: Metadata = { title: "Витрина в клубе" };
export const dynamic = "force-dynamic";

export default async function VitrinaAdminPage() {
  await requireAdmin();
  const [vitrinas, rows, isCue] = await Promise.all([
    listVitrinas(),
    db
      .select({
        id: s.product.id,
        name: s.product.name,
        number: s.product.number,
        categoryId: s.product.categoryId,
        visibility: s.product.visibility,
        publishAt: s.product.publishAt,
        image: sql<string | null>`(select i.url from product_image i where i.product_id = "product"."id" order by i.sort_order limit 1)`,
      })
      .from(s.product)
      .orderBy(asc(s.product.name)),
    cueMatcher(),
  ]);
  // Кии — первыми: на витрину ставят их, но найти можно любой товар
  const candidates = rows
    .map((r) => ({ id: r.id, name: r.name, number: r.number, image: r.image, cue: isCue(r), public: isPublic(r) }))
    .sort((a, b) => Number(b.cue) - Number(a.cue));
  const boards = await Promise.all(
    vitrinas.map(async (v) => ({ v, url: vitrinaUrl(v.slug), qr: await qrSvg(vitrinaUrl(v.slug)), items: await vitrinaCues(v.id, false) })),
  );
  return (
    <>
      <p className="small" style={{ margin: 0 }}>
        <Link href="/admin/catalog">← Каталог</Link>
      </p>
      <h1>Витрина в клубе</h1>
      <p className="muted" style={{ margin: 0 }}>
        Кии, которые стоят на витрине в клубе. Гость наводит камеру на QR-код и видит их на телефоне: фото, характеристики, описание, цену. Добавляйте и убирайте кии
        здесь — карточки товаров в каталоге сайта от этого не меняются. Скрытые товары и черновики гостю не показываются.
      </p>
      {boards.map((b) => (
        <VitrinaEditor key={b.v.id} vitrina={b.v} url={b.url} qr={b.qr} items={b.items} candidates={candidates} />
      ))}
      <NewVitrina />
    </>
  );
}
