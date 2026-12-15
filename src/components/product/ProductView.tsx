"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AddToCart } from "@/components/cart/AddToCart";
import { useCart } from "@/components/cart/CartProvider";
import { goal } from "@/lib/track";
import { rub } from "@/lib/format";
import { ecommerce } from "@/lib/track";
import { Lightbox } from "./Lightbox";
import { usePreloaded, type Prep } from "./usePreloaded";
import { shortVariantNames } from "@/lib/variant-label";
import { sized, srcSetFor } from "@/lib/img";

export interface GalleryImage {
  url: string;
  alt: string;
  variantId: string | null;
  w: number | null;
  h: number | null;
}
interface Variant {
  id: string;
  name: string;
  price: number;
  stock: number;
  /** Своё описание варианта; пусто — показываем общее описание товара */
  description?: string;
}

/** Фото: сначала фото выбранного варианта, потом общие. Если у варианта своих нет — все фото товара. */
function photosFor(images: GalleryImage[], variantId: string | null, hasVariantPhotos: boolean) {
  if (!hasVariantPhotos || !variantId) return images.filter((i) => !i.variantId).length ? images.filter((i) => !i.variantId) : images;
  const own = images.filter((i) => i.variantId === variantId);
  const common = images.filter((i) => !i.variantId);
  return own.length ? [...own, ...common] : common.length ? common : images;
}

const SIZES = "(max-width: 900px) 100vw, 600px";
/** Так же, как главное фото галереи: тот же srcSet — подготовленное фото браузер покажет сразу из памяти */
const prepMain: Prep<GalleryImage> = (el, im) => {
  const set = srcSetFor(im.url, [640, 1200]);
  if (set) {
    el.sizes = SIZES;
    el.srcset = set;
  }
  el.src = sized(im.url, 1200);
};

export function Gallery({ images, badge }: { images: GalleryImage[]; badge?: string }) {
  const [i, setI] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => setI(0), [images]);
  // Новое фото появляется сразу целиком: пока грузится — остаётся прежнее, без анимации и пустого кадра
  const cur = usePreloaded(images, i, prepMain);
  const shownAt = cur ? Math.max(0, images.indexOf(cur)) : 0;
  const go = useCallback((d: number) => setI((x) => (x + d + images.length) % images.length), [images.length]);

  // Свайп пальцем: фото едет за пальцем, соседнее выезжает рядом; отпустили — плавно доезжает или возвращается
  const n = images.length;
  const frame = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; t: number; dir: "x" | "y" | null } | null>(null);
  const [dx, setDx] = useState(0);
  // Доезжаем к соседнему фото; done — анимация закончилась. Ленту сбрасываем, когда и доехали, и фото уже на месте
  const [slide, setSlide] = useState<{ from: number; to: number; dir: 1 | -1; done: boolean } | null>(null);
  const [snap, setSnap] = useState(false); // плавно возвращаемся на место
  const settling = !!slide && (!slide.done || shownAt !== slide.to);
  useEffect(() => {
    if (slide && slide.done && shownAt === slide.to) setSlide(null);
  }, [slide, shownAt]);
  useEffect(() => {
    if (!slide || slide.done) return;
    // Если браузер не прислал конец анимации (например, анимации отключены в телефоне) — всё равно заканчиваем
    const t = setTimeout(() => setSlide((x) => (x ? { ...x, done: true } : x)), 450);
    return () => clearTimeout(t);
  }, [slide]);
  const width = () => frame.current?.clientWidth || 1;
  const onTouchStart = (e: React.TouchEvent) => {
    if (n < 2 || slide || e.touches.length > 1) return;
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), dir: null };
    setSnap(false);
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const t = touch.current;
    if (!t || e.touches.length > 1) return;
    const mx = e.touches[0].clientX - t.x;
    const my = e.touches[0].clientY - t.y;
    if (!t.dir && Math.abs(mx) + Math.abs(my) > 8) t.dir = Math.abs(mx) > Math.abs(my) ? "x" : "y";
    if (t.dir === "x") setDx(mx);
  };
  const onTouchEnd = () => {
    const t = touch.current;
    touch.current = null;
    if (!t || t.dir !== "x") return setDx(0);
    const fast = Math.abs(dx) > 30 && Date.now() - t.t < 250;
    if (Math.abs(dx) > width() * 0.2 || fast) {
      const dir = dx < 0 ? 1 : -1;
      const to = (shownAt + dir + n) % n;
      setSlide({ from: shownAt, to, dir, done: false });
      setI(to);
    } else setSnap(true);
    setDx(0);
  };
  // Где сейчас лента «предыдущее · текущее · следующее»: в процентах ширины и пикселях от пальца
  const shift = settling ? -100 - slide!.dir * 100 : -100;
  const moving = settling || snap;
  // Пока лента едет — она держит фото, с которого начали, чтобы ничего не перескочило
  const at = settling ? slide!.from : shownAt;
  const base = images[at] ?? cur;

  if (!cur) return <div className="gallery__main" style={{ aspectRatio: "1" }} />;
  // Кий во весь рост — очень длинное фото: рамка не ниже 2,2:1, а фото рассматривают в увеличении
  const long = !!(base?.w && base.h && base.w / base.h > 2.2);
  const ratio = base?.w && base.h ? (long ? "2.2" : `${base.w} / ${base.h}`) : "1";

  return (
    <div className="gallery">
      <div
        className="gallery__main"
        style={{ aspectRatio: ratio }}
        ref={frame}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        tabIndex={images.length > 1 ? 0 : -1}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") go(1);
          if (e.key === "ArrowLeft") go(-1);
        }}
        aria-label={images.length > 1 ? `Фото ${shownAt + 1} из ${images.length}` : undefined}
      >
        {n > 1 ? (
          <div
            className="gallery__track"
            style={{ transform: `translateX(calc(${shift}% + ${dx}px))`, transition: moving ? "transform 0.3s cubic-bezier(0.22, 0.61, 0.36, 1)" : "none" }}
            onTransitionEnd={(e) => {
              if (e.target !== e.currentTarget) return;
              setSnap(false);
              setSlide((x) => (x ? { ...x, done: true } : x));
            }}
          >
            {[-1, 0, 1].map((d) => {
              const im = images[(at + d + n) % n] ?? cur;
              return (
                <img
                  key={d}
                  className={d === 0 ? "gallery__cur" : undefined}
                  src={sized(im.url, 1200)}
                  srcSet={srcSetFor(im.url, [640, 1200])}
                  sizes={SIZES}
                  alt={d === 0 ? im.alt : ""}
                  aria-hidden={d === 0 ? undefined : true}
                  draggable={false}
                  fetchPriority={d === 0 && at === 0 ? "high" : undefined}
                  onClick={d === 0 ? () => setOpen(true) : undefined}
                  style={d === 0 ? { cursor: "zoom-in" } : undefined}
                />
              );
            })}
          </div>
        ) : (
          <img
            src={sized(cur.url, 1200)}
            srcSet={srcSetFor(cur.url, [640, 1200])}
            sizes={SIZES}
            alt={cur.alt}
            fetchPriority={shownAt === 0 ? "high" : undefined}
            onClick={() => setOpen(true)}
            style={{ cursor: "zoom-in" }}
          />
        )}
        {badge && <span className="tag">{badge}</span>}
        {long && (
          <button type="button" className="gallery__long" onClick={() => setOpen(true)}>
            Рассмотреть кий целиком
          </button>
        )}
        <button type="button" className="gallery__zoom" aria-label="Открыть фото на весь экран" onClick={() => setOpen(true)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3M11 8v6M8 11h6" />
          </svg>
        </button>
        {images.length > 1 && (
          <>
            <button type="button" className="gallery__nav gallery__nav--prev" aria-label="Предыдущее фото" onClick={() => go(-1)}>
              ‹
            </button>
            <button type="button" className="gallery__nav gallery__nav--next" aria-label="Следующее фото" onClick={() => go(1)}>
              ›
            </button>
            <span className="gallery__count">
              {shownAt + 1} / {images.length}
            </span>
          </>
        )}
      </div>
      {images.length > 1 && (
        <div className="gallery__thumbs" role="tablist" aria-label="Фото товара">
          {images.map((im, n) => (
            <button key={im.url + n} type="button" role="tab" aria-selected={n === i} onClick={() => setI(n)}>
              <img src={sized(im.url, 160)} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {open && <Lightbox images={images} start={shownAt} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function ProductView({
  images,
  variants,
  initialVariantId,
  basePrice,
  oldPrice,
  maxPerItem,
  badge,
  head,
  buyFallback,
  extra,
  body,
  description = "",
  track,
}: {
  track: { id: string; name: string };
  images: GalleryImage[];
  variants: Variant[];
  initialVariantId: string | null;
  basePrice: number;
  oldPrice: number | null;
  maxPerItem: number;
  badge?: string;
  head: React.ReactNode;
  /** Что показать вместо кнопки покупки, если товара нет совсем */
  buyFallback: React.ReactNode | null;
  extra: React.ReactNode;
  body: React.ReactNode;
  /** Общее описание товара: показывается, если у выбранного варианта нет своего */
  description?: string;
}) {
  const [vid, setVid] = useState<string | null>(initialVariantId);
  const buyRef = useRef<HTMLDivElement>(null);
  const [sticky, setSticky] = useState(false);
  const hasVariantPhotos = images.some((i) => i.variantId);
  const shown = useMemo(() => photosFor(images, vid, hasVariantPhotos), [images, vid, hasVariantPhotos]);
  const v = variants.find((x) => x.id === vid) ?? variants[0];
  const multi = variants.length > 1;
  const labels = shortVariantNames(variants.map((x) => x.name));

  // Метрика: просмотр товара (и смена варианта)
  useEffect(() => {
    if (v) ecommerce("detail", [{ id: track.id, name: track.name, price: v.price / 100, variant: multi ? v.name : undefined }]);
  }, [v, track.id, track.name, multi]);

  // Кнопка покупки ушла вверх за экран — показываем полосу «В корзину» внизу (на телефоне)
  useEffect(() => {
    const el = buyRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setSticky(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const canBuy = !buyFallback && !!v && v.stock > 0;
  useEffect(() => {
    document.body.classList.toggle("has-buybar", sticky && canBuy);
    return () => document.body.classList.remove("has-buybar");
  }, [sticky, canBuy]);

  const pick = (id: string) => {
    setVid(id);
    // Ссылка на выбранный вариант — её можно скопировать и отправить
    const url = new URL(window.location.href);
    url.searchParams.set("v", id);
    window.history.replaceState(null, "", url);
  };

  return (
    <div className="pp">
      <Gallery images={shown} badge={badge} />
      <div className="pp__info">
        {head}
        <div className="price-big">
          {rub(v?.price ?? basePrice)}
          {oldPrice && (v?.price ?? basePrice) < oldPrice ? <span className="old-price">{rub(oldPrice)}</span> : null}
        </div>
        {multi && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="label">
              Вариант: <span style={{ color: "var(--c-text)" }}>{v ? labels[variants.indexOf(v)] : ""}</span>
            </div>
            <div className="variants" role="radiogroup" aria-label="Вариант">
              {variants.map((x, xi) => {
                const thumb = images.find((i) => i.variantId === x.id);
                return (
                  <button
                    key={x.id}
                    type="button"
                    role="radio"
                    aria-checked={x.id === v?.id}
                    className={`variant${thumb ? " variant--photo" : ""}`}
                    onClick={() => pick(x.id)}
                    title={x.stock <= 0 ? "Нет в наличии" : undefined}
                    data-out={x.stock <= 0 || undefined}
                  >
                    {thumb && <img src={sized(thumb.url, 160)} alt="" />}
                    <span>{labels[xi]}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div ref={buyRef}>
        {buyFallback ??
          (v && v.stock <= 0 ? (
            <button className="btn btn--line btn--block" disabled>
              Этого варианта нет в наличии
            </button>
          ) : (
            <AddToCart key={v?.id} variants={variants} selectedId={v?.id} showPicker={false} maxPerItem={maxPerItem} track={track} />
          ))}
        </div>
        {extra}
        {body}
        {(v?.description?.trim() || description) && (
          <div className="pp__desc">
            <div className="label">Описание</div>
            <p className="muted" style={{ whiteSpace: "pre-line", margin: "10px 0 0" }}>
              {v?.description?.trim() || description}
            </p>
          </div>
        )}
      </div>
      {canBuy && v && <BuyBar show={sticky} name={track.name} variant={multi ? v.name : null} price={v.price} variantId={v.id} stock={v.stock} maxPerItem={maxPerItem} track={track} multi={multi} />}
    </div>
  );
}

/** Полоса внизу экрана на телефоне: цена и «В корзину», когда основная кнопка уехала вверх */
function BuyBar({
  show,
  name,
  variant,
  price,
  variantId,
  stock,
  maxPerItem,
  track,
  multi,
}: {
  show: boolean;
  name: string;
  variant: string | null;
  price: number;
  variantId: string;
  stock: number;
  maxPerItem: number;
  track: { id: string; name: string };
  multi: boolean;
}) {
  const cart = useCart();
  const inCart = cart.items.find((i) => i.variantId === variantId)?.qty ?? 0;
  const left = Math.min(stock, maxPerItem) - inCart;
  return (
    <div className={`buybar${show ? " is-on" : ""}`} aria-hidden={!show}>
      <div className="buybar__info">
        <span className="buybar__name">{variant ? `${name} · ${variant}` : name}</span>
        <b className="buybar__price">{rub(price)}</b>
      </div>
      {inCart > 0 ? (
        <Link href="/cart" className="btn btn--gold btn--sm" tabIndex={show ? 0 : -1}>
          В корзине · оформить
        </Link>
      ) : (
        <button
          type="button"
          className="btn btn--gold btn--sm"
          tabIndex={show ? 0 : -1}
          disabled={left <= 0}
          onClick={() => {
            cart.add(variantId, 1);
            goal("add_to_cart");
            ecommerce("add", [{ id: track.id, name: track.name, price: price / 100, quantity: 1, variant: multi ? (variant ?? undefined) : undefined }]);
          }}
        >
          В корзину
        </button>
      )}
    </div>
  );
}
