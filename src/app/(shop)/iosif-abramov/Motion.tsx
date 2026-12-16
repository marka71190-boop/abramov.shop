"use client";

import { useEffect, useState } from "react";
import { Lightbox } from "@/components/product/Lightbox";
import { sized, srcSetFor } from "@/lib/img";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Анимации страницы: блоки с [data-reveal] плавно появляются при прокрутке, числа [data-count] «набегают»,
 * фото [data-parallax] чуть отстают при прокрутке. Без JS и при «уменьшить движение» — всё сразу видно.
 */
export function Motion() {
  useEffect(() => {
    const root = document.documentElement;
    if (reduced()) return;
    root.dataset.motion = "on";
    const shown = new IntersectionObserver(
      (list) => {
        for (const e of list) {
          if (!e.isIntersecting) continue;
          const el = e.target as HTMLElement;
          el.dataset.shown = "";
          shown.unobserve(el);
          el.querySelectorAll<HTMLElement>("[data-count]").forEach(count);
          if (el.hasAttribute("data-count")) count(el);
        }
      },
      { threshold: 0.18, rootMargin: "0px 0px -6% 0px" },
    );
    document.querySelectorAll("[data-reveal]").forEach((el) => shown.observe(el));

    // Параллакс фото: лёгкое смещение и увеличение при прокрутке
    const items = [...document.querySelectorAll<HTMLElement>("[data-parallax]")];
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const vh = window.innerHeight;
        for (const el of items) {
          const r = el.getBoundingClientRect();
          if (r.bottom < 0 || r.top > vh) continue;
          const k = Number(el.dataset.parallax) || 0.12;
          const mid = (r.top + r.height / 2 - vh / 2) / vh; // −1…1
          el.style.setProperty("--py", `${(-mid * k * 100).toFixed(1)}px`);
        }
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      shown.disconnect();
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
      delete root.dataset.motion;
    };
  }, []);
  return null;
}

/** «Набегающее» число: от data-from до data-count за ~1,6 с, с замедлением в конце */
function count(el: HTMLElement) {
  if (el.dataset.counted) return;
  el.dataset.counted = "1";
  const to = Number(el.dataset.count);
  const from = Number(el.dataset.from ?? 0);
  const fmt = (n: number) => (el.dataset.group ? n.toLocaleString("ru-RU") : String(n));
  const t0 = performance.now();
  const dur = Number(el.dataset.dur ?? 1600);
  const step = (t: number) => {
    const p = Math.min(1, (t - t0) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (p < 1) requestAnimationFrame(step);
  };
  el.textContent = fmt(from);
  requestAnimationFrame(step);
}

/** Галерея фото Иосифа: плитка с появлением, по нажатию — на весь экран */
export function PhotoWall({ photos }: { photos: string[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <div className="iosif-wall">
        {photos.map((u, i) => (
          <button key={u + i} type="button" className="iosif-wall__item" data-reveal="" style={{ ["--d" as string]: `${(i % 4) * 80}ms` }} onClick={() => setOpen(i)} aria-label={`Фото ${i + 1} из ${photos.length}`}>
            <img src={sized(u, 640)} srcSet={srcSetFor(u, [320, 640, 1200])} sizes="(max-width: 700px) 50vw, 25vw" alt={`Иосиф Абрамов, фото ${i + 1}`} loading="lazy" />
          </button>
        ))}
      </div>
      {open != null && <Lightbox images={photos.map((url, i) => ({ url, alt: `Иосиф Абрамов, фото ${i + 1}`, w: null, h: null }))} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}
