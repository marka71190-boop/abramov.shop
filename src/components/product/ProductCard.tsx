"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { rub } from "@/lib/format";
import type { RatingInfo } from "@/lib/reviews";
import { FavoriteButton } from "./FavoriteButton";
import { Stars } from "./Stars";
import { sized, srcSetFor } from "@/lib/img";
import { shortVariantNames, variantsCount } from "@/lib/variant-label";

interface CardVariant {
  id: string;
  name: string;
  stock: number;
  price: number;
  image: string | null;
}

interface CardProduct {
  id: string;
  slug: string;
  name: string;
  price: number;
  oldPrice: number | null;
  stock: number;
  image: { url: string; alt: string } | null;
  /** Все общие фото товара — листаются в карточке пальцем или стрелками */
  photos?: string[];
  variants?: CardVariant[];
  /** Штучный экземпляр: «Единственный экземпляр» или «Продан» */
  isUnique?: boolean;
  isExclusive?: boolean;
}

const MAX_CHIPS = 5;

/** eager — карточка в первом ряду: фото грузим сразу, без отложенной загрузки */
export function ProductCard({ p, rating, favorite, eager }: { p: CardProduct; rating?: RatingInfo; favorite: boolean; eager?: boolean }) {
  const variants = p.variants ?? [];
  const multi = variants.length > 1;
  const [hover, setHover] = useState<CardVariant | null>(null);
  const prices = variants.map((v) => v.price);
  const min = prices.length ? Math.min(...prices) : p.price;
  const max = prices.length ? Math.max(...prices) : p.price;
  const shown = hover?.image ?? p.image?.url ?? null;
  // Листание фото: лента с прилипанием к кадру — пальцем плавно, как в галерее телефона
  const photos = p.photos?.length ? p.photos : [];
  const slides = useRef<HTMLAnchorElement>(null);
  const [at, setAt] = useState(0);
  const turn = (d: number) => {
    const el = slides.current;
    if (el) el.scrollBy({ left: d * el.clientWidth, behavior: "smooth" });
  };
  // Отмечен в админке «Эксклюзив» — золотая рамка и значок
  const exclusive = !!p.isExclusive;
  const href = (v?: CardVariant) => `/product/${p.slug}${v ? `?v=${v.id}` : ""}`;
  const inStock = variants.filter((v) => v.stock > 0).length;
  // «Биток … бордовый» → «Бордовый»: в карточке место только для различия
  const labels = shortVariantNames(variants.map((v) => v.name));
  // Есть фото вариантов — показываем их квадратиками без подписи (цвет видно и так)
  const swatches = variants.some((v) => v.image);

  return (
    <div className="pcard-wrap">
      <div className={`pcard${exclusive ? " pcard--exclusive" : ""}`}>
        {exclusive && <span className="pcard__ex">Эксклюзив</span>}
        {!hover?.image && photos.length > 1 ? (
          <div className="pcard__media">
            <Link
              href={href()}
              className="pcard__link pcard__slides"
              aria-label={p.name}
              ref={slides}
              onScroll={(e) => {
                const el = e.currentTarget;
                const k = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
                if (k !== at) setAt(k);
              }}
            >
              {photos.map((u, k) => (
                <img
                  key={u + k}
                  className="pcard__img"
                  src={sized(u, 640)}
                  srcSet={srcSetFor(u, [320, 640])}
                  sizes="(max-width: 700px) 50vw, 300px"
                  alt={k === 0 ? (p.image?.alt ?? p.name) : ""}
                  loading={eager && k === 0 ? undefined : "lazy"}
                  fetchPriority={eager && k === 0 ? "high" : undefined}
                  decoding="async"
                  draggable={false}
                />
              ))}
            </Link>
            <button type="button" className="pcard__arrow pcard__arrow--prev" aria-label="Предыдущее фото" disabled={at === 0} onClick={() => turn(-1)}>
              ‹
            </button>
            <button type="button" className="pcard__arrow pcard__arrow--next" aria-label="Следующее фото" disabled={at >= photos.length - 1} onClick={() => turn(1)}>
              ›
            </button>
            <div className="pcard__dots" aria-hidden="true">
              {photos.map((u, k) => (
                <span key={u + k} data-on={k === at || undefined} />
              ))}
            </div>
          </div>
        ) : (
          <Link href={href(hover ?? undefined)} className="pcard__link" aria-label={p.name}>
            {shown ? <img
                className="pcard__img"
                src={sized(shown, 640)}
                srcSet={srcSetFor(shown, [320, 640])}
                sizes="(max-width: 700px) 50vw, 300px"
                alt={p.image?.alt ?? p.name}
                loading={eager ? undefined : "lazy"}
                fetchPriority={eager ? "high" : undefined}
                decoding="async"
              /> : <div className="pcard__img" />}
          </Link>
        )}
        <div className="pcard__body">
          <Link href={href()} className="pcard__name">
            {p.name}
          </Link>
          {rating && (
            <div className="row small" style={{ gap: 6 }}>
              <Stars value={rating.avg} size={14} /> <span className="muted">{rating.count}</span>
            </div>
          )}
          <div className="pcard__price">
            {multi && min !== max ? `от ${rub(min)}` : rub(hover?.price ?? min)}
            {p.oldPrice && p.oldPrice > min ? <span className="old-price">{rub(p.oldPrice)}</span> : null}
          </div>
          {multi && (
            <div className="pcard__vcount muted small">{variantsCount(variants.length)}</div>
          )}
          {multi && (
            <div className={`pcard__variants${swatches ? " pcard__variants--swatch" : ""}`} onMouseLeave={() => setHover(null)}>
              {variants.slice(0, MAX_CHIPS).map((v, i) => (
                <Link
                  key={v.id}
                  href={href(v)}
                  className="vchip"
                  data-out={v.stock <= 0 || undefined}
                  title={v.stock <= 0 ? `${labels[i]} — нет в наличии` : labels[i]}
                  aria-label={labels[i]}
                  onMouseEnter={() => setHover(v)}
                  onFocus={() => setHover(v)}
                >
                  {v.image && <img src={sized(v.image, 160)} alt="" loading="lazy" />}
                  {!(swatches && v.image) && <span>{labels[i]}</span>}
                </Link>
              ))}
              {variants.length > MAX_CHIPS && (
                <Link href={href()} className="vchip vchip--more">
                  +{variants.length - MAX_CHIPS}
                </Link>
              )}
            </div>
          )}
          {p.isUnique && p.stock > 0 && <div className="pcard__unique">◆ Единственный экземпляр</div>}
          {p.stock <= 0 ? (
            <div className="muted small">{p.isUnique ? "Продан" : "Нет в наличии"}</div>
          ) : multi && inStock < variants.length ? (
            <div className="muted small">
              В наличии {inStock} из {variants.length} вариантов
            </div>
          ) : null}
        </div>
      </div>
      <FavoriteButton productId={p.id} initial={favorite} />
    </div>
  );
}
