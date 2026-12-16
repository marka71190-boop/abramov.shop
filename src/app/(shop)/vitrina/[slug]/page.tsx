import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { og } from "@/lib/seo";
import { COLLECTION_SLUG, getVitrina, vitrinaCues } from "@/lib/vitrina";
import { VitrinaView } from "./VitrinaView";

export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { slug } = await params;
  const v = await getVitrina({ slug: String(slug).slice(0, 60) });
  if (!v) return { title: "Витрина не найдена" };
  const description = `${v.title}${v.address ? ` — ${v.address}` : ""}. Фото, характеристики и цены киёв, которые можно посмотреть и подержать в клубе.`;
  return { title: v.title, description, alternates: { canonical: `/vitrina/${v.slug}` }, openGraph: og({ url: `/vitrina/${v.slug}`, title: v.title, description }) };
}

/** Кии на витрине клуба: сюда ведёт QR-код на стекле витрины */
export default async function VitrinaPage({ params }: P) {
  const { slug } = await params;
  const v = await getVitrina({ slug: String(slug).slice(0, 60) });
  if (!v || v.slug === COLLECTION_SLUG) notFound(); // коллекция Иосифа — на его странице
  const cues = await vitrinaCues(v.id, true);
  const word = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? "кий" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "кия" : "киёв");
  return (
    <div className="vitrina">
      <section className="vitrina-hero">
        <div className="container vitrina-hero__in">
          <div className="vitrina-hero__kicker">
            <span aria-hidden="true">◆</span> Витрина клуба
          </div>
          <h1 className="vitrina-hero__title">{v.title}</h1>
          {v.address && (
            <div className="vitrina-hero__addr">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z" />
              </svg>
              {v.address}
            </div>
          )}
          <div className="vitrina-hero__count">
            <b>{cues.length}</b> {word(cues.length)} на витрине
          </div>
          {v.note && <p className="vitrina-hero__note">{v.note}</p>}
        </div>
      </section>
      <section className="container vitrina-body">
        {cues.length ? (
          <VitrinaView cues={cues} />
        ) : (
          <div className="notice notice--muted">Витрину сейчас обновляют — загляните чуть позже или посмотрите <Link href="/catalog">весь каталог</Link>.</div>
        )}
        <p className="muted small vitrina-foot">
          Цены — как на сайте. Купить можно у администратора клуба или на сайте с доставкой по всей России. <Link href="/podbor-kiya">Подобрать кий под себя →</Link>
        </p>
      </section>
    </div>
  );
}
