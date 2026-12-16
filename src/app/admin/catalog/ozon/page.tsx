import type { Metadata } from "next";
import Link from "next/link";
import { asc } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { getOzonConfig, ozonConnected, ozonPrice, ozonRows, ozonTree } from "@/lib/ozon";
import { requireAdmin } from "@/lib/viewer";
import { OzonAdmin } from "./OzonAdmin";

export const metadata: Metadata = { title: "Ozon" };
export const dynamic = "force-dynamic";

export default async function OzonPage() {
  await requireAdmin();
  const [cfg, tree, rows, cats] = await Promise.all([
    getOzonConfig(),
    ozonTree(),
    ozonRows(),
    db.select({ id: s.category.id, name: s.category.name }).from(s.category).orderBy(asc(s.category.sortOrder), asc(s.category.name)),
  ]);
  const used = new Set(rows.map((r) => r.categoryId));
  return (
    <>
      <p className="small" style={{ margin: 0 }}>
        <Link href="/admin/catalog">← Каталог</Link>
      </p>
      <h1>Ozon</h1>
      <p className="muted" style={{ margin: 0 }}>
        Товары с сайта — на Ozon: карточки с фото, описанием и характеристиками, цена с вашей наценкой и остаток со склада. Цены и остатки обновляются на Ozon
        сами раз в час. Заказы с Ozon собираете в кабинете Ozon.
      </p>
      <OzonAdmin
        config={{
          clientId: cfg.clientId,
          keyTail: cfg.keyTail,
          connected: ozonConnected(cfg),
          markup: cfg.markup,
          vat: cfg.vat,
          autoSync: cfg.autoSync,
          warehouseId: cfg.warehouseId,
          warehouseName: cfg.warehouseName,
          categories: cfg.categories,
        }}
        tree={{ at: tree.at, count: tree.list.length }}
        categories={cats.filter((c) => used.has(c.id))}
        rows={rows.map((r) => ({ ...r, variants: r.variants.map((v) => ({ ...v, ozonPrice: ozonPrice(v.price, cfg.markup) })) }))}
      />
    </>
  );
}
