import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { isGroup } from "@/lib/attributes-pro";
import { requireAdmin } from "@/lib/viewer";
import { importHistory } from "@/lib/yadisk";
import { ImportHistory } from "./ImportHistory";
import { PhotoImport } from "./PhotoImport";

export const metadata: Metadata = { title: "Фото с Яндекс.Диска" };
export const dynamic = "force-dynamic";

export default async function PhotosPage() {
  await requireAdmin();
  const [categories, last, history] = await Promise.all([
    db.select({ id: s.category.id, name: s.category.name, slug: s.category.slug }).from(s.category).orderBy(asc(s.category.sortOrder), asc(s.category.name)),
    db.query.setting.findFirst({ where: eq(s.setting.key, "yadisk-photos") }),
    importHistory(),
  ]);
  const saved = (last?.value ?? {}) as { link?: string; create?: boolean; categoryId?: string };
  const cues = categories.find((c) => isGroup("cues", c));
  const categoryId = categories.some((c) => c.id === saved.categoryId) ? saved.categoryId! : (cues?.id ?? "");
  return (
    <>
      <p className="small" style={{ margin: 0 }}>
        <Link href="/admin/catalog">← Каталог</Link>
      </p>
      <h1>Фото с Яндекс.Диска</h1>
      <p className="muted" style={{ margin: 0 }}>
        Название фото начинается с номера товара: <b>15.jpg</b>, <b>15_2.jpg</b>, <b>15 (3).jpg</b> — или все фото лежат в папке <b>15</b>. Номер ищем в поле
        «Номер» товара, потом в артикуле. Можно сразу с названием: <b>15 Longoni Ego.jpg</b> или папка <b>15 Longoni Ego</b>.
      </p>
      <p className="muted" style={{ margin: 0 }}>
        Подходит для любых товаров. Можно разложить по папкам-разделам: <b>Кии</b>, <b>Мел</b>, <b>Наклейки</b> — сайт покажет папки, вы отметите, что выгрузить,
        а новые товары из папки «Мел» сами попадут в категорию «Мел». Номер ищется <b>только в категории своей папки</b>: фото
        аксессуара №15 не попадёт к кию №15.
      </p>
      <p className="muted small" style={{ margin: 0 }}>
        На Яндекс.Диске: папка → «Поделиться» → «Скопировать ссылку». Фото, которые уже загружали, второй раз не добавятся — можно дозагружать в ту же папку
        и снова нажимать «Загрузить».
      </p>
      <PhotoImport categories={categories.map(({ id, name }) => ({ id, name }))} link={saved.link ?? ""} create={saved.create ?? true} categoryId={categoryId} />
      <ImportHistory batches={history} />
    </>
  );
}
