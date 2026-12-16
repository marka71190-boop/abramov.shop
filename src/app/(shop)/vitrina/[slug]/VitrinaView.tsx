"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Lightbox } from "@/components/product/Lightbox";
import { rub } from "@/lib/format";
import { sized, srcSetFor } from "@/lib/img";

interface Cue {
  id: string;
  slug: string;
  name: string;
  price: number;
  oldPrice: number | null;
  stock: number;
  photos: { url: string; alt: string }[];
  specs: { name: string; value: string }[];
  description: string;
  isUnique: boolean;
  isExclusive: boolean;
  public?: boolean; // false — личный кий из коллекции: показываем, но не продаём
}

/** Кии витрины: крупные фото листаются пальцем, по нажатию — на весь экран; характеристики и описание тут же */
export function VitrinaView({ cues, stockNote = "Уточните наличие у администратора" }: { cues: Cue[]; stockNote?: string }) {
  const [open, setOpen] = useState<{ cue: Cue; at: number } | null>(null);
  return (
    <>
      <div className="vitrina-grid">
        {cues.map((c, i) => (
          <VitrinaCard key={c.id} c={c} n={i + 1} eager={i < 2} stockNote={stockNote} onPhoto={(at) => setOpen({ cue: c, at })} />
        ))}
      </div>
      {open && (
        <Lightbox images={open.cue.photos.map((p) => ({ url: p.url, alt: p.alt, w: null, h: null }))} start={open.at} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function VitrinaCard({ c, n, eager, stockNote, onPhoto }: { c: Cue; n: number; eager: boolean; stockNote: string; onPhoto: (at: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const [more, setMore] = useState(false);
  const long = c.description.length > 220;
  return (
    <article className={`vcard${c.isExclusive ? " vcard--exclusive" : ""}`} aria-label={c.name}>
      <div className="vcard__media">
        <div
          className="vcard__track"
          ref={track}
          onScroll={(e) => {
            const el = e.currentTarget;
            setAt(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
          }}
        >
          {c.photos.length ? (
            c.photos.map((p, i) => (
              <button key={p.url + i} type="button" className="vcard__slide" onClick={() => onPhoto(i)} aria-label={`Фото ${i + 1} из ${c.photos.length} на весь экран`}>
                <img
                  src={sized(p.url, 640)}
                  srcSet={srcSetFor(p.url, [320, 640, 1200])}
                  sizes="(max-width: 700px) 100vw, 50vw"
                  alt={p.alt}
                  loading={eager && i === 0 ? "eager" : "lazy"}
                  draggable={false}
                />
              </button>
            ))
          ) : (
            <div className="vcard__slide vcard__slide--empty">Фото скоро будет</div>
          )}
        </div>
        <span className="vcard__n">№ {String(n).padStart(2, "0")}</span>
        {c.isExclusive && <span className="vcard__badge">◆ Эксклюзив</span>}
        {c.photos.length > 1 && (
          <>
            <span className="vcard__count">
              {at + 1} / {c.photos.length}
            </span>
            <div className="vcard__dots" aria-hidden="true">
              {c.photos.map((p, i) => (
                <span key={p.url + i} data-on={i === at || undefined} />
              ))}
            </div>
            <button
              type="button"
              className="vcard__arrow vcard__arrow--prev"
              aria-label="Предыдущее фото"
              disabled={at === 0}
              onClick={() => track.current?.scrollBy({ left: -track.current.clientWidth, behavior: "smooth" })}
            >
              ‹
            </button>
            <button
              type="button"
              className="vcard__arrow vcard__arrow--next"
              aria-label="Следующее фото"
              disabled={at === c.photos.length - 1}
              onClick={() => track.current?.scrollBy({ left: track.current.clientWidth, behavior: "smooth" })}
            >
              ›
            </button>
          </>
        )}
      </div>
      <div className="vcard__body">
        <h2 className="vcard__name">{c.name}</h2>
        {c.isUnique && <div className="vcard__unique">Единственный экземпляр</div>}
        {c.specs.length > 0 && (
          <dl className="vcard__specs">
            {c.specs.map((s) => (
              <div key={s.name}>
                <dt>{s.name}</dt>
                <dd>{s.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {c.description && (
          <div className="vcard__desc">
            <p data-clamp={long && !more ? "" : undefined}>{c.description}</p>
            {long && (
              <button type="button" className="linklike small" onClick={() => setMore((x) => !x)}>
                {more ? "Свернуть" : "Читать описание полностью"}
              </button>
            )}
          </div>
        )}
        {c.public === false ? (
          <div className="vcard__foot">
            <div className="vcard__personal">Личный кий — не продаётся</div>
          </div>
        ) : (
        <div className="vcard__foot">
          <div className="vcard__price">
            {c.oldPrice && c.oldPrice > c.price && <s className="muted">{rub(c.oldPrice)}</s>}
            <b>{rub(c.price)}</b>
          </div>
          <Link className="btn btn--gold btn--sm" href={`/product/${c.slug}`}>
            Подробнее
          </Link>
        </div>
        )}
        {c.public !== false && c.stock <= 0 && <div className="muted small">{stockNote}</div>}
      </div>
    </article>
  );
}
