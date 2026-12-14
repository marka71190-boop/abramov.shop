"use client";
import { useEffect, useState } from "react";

/** Подготовить картинку так же, как её покажет <img>: тот же адрес, srcSet и sizes — тогда браузер возьмёт её из памяти */
export type Prep<T> = (el: HTMLImageElement, im: T) => void;

function load<T>(im: T, prep: Prep<T>, done: () => void) {
  const el = new Image();
  el.decoding = "async";
  prep(el, im);
  if (el.complete && el.naturalWidth) return done();
  const ok = () => done();
  if (typeof el.decode === "function") el.decode().then(ok, ok);
  else el.onload = el.onerror = ok;
}

/**
 * Листание фото без пустого кадра: выбранное фото показываем, только когда оно уже загружено,
 * а до этого остаётся предыдущее. Соседние фото (следующее и предыдущее) грузим заранее.
 */
export function usePreloaded<T extends { url: string }>(images: T[], index: number, prep: Prep<T>): T | undefined {
  const want = images[Math.min(index, images.length - 1)];
  const [shown, setShown] = useState<T | undefined>(want);

  useEffect(() => {
    if (!want || want === shown) return;
    let alive = true;
    load(want, prep, () => alive && setShown(want));
    return () => {
      alive = false;
    };
  }, [want]);

  // Заранее — следующее и предыдущее: при листании они уже в памяти
  useEffect(() => {
    const n = images.length;
    if (n < 2 || !shown) return;
    const at = images.indexOf(shown);
    if (at < 0) return;
    for (const d of n > 2 ? [1, -1] : [1]) load(images[(at + d + n) % n], prep, () => {});
  }, [shown, images]);

  return shown ?? want;
}
