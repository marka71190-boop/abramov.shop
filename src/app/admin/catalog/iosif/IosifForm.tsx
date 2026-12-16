"use client";

import { useActionState, useRef, useState } from "react";
import { uploadPhotos } from "@/components/admin/upload-photos";
import { sized } from "@/lib/img";
import { saveIosif } from "./actions";

type R = { ok?: string; error?: string };

export function IosifForm({
  products,
  value,
}: {
  products: { id: string; name: string; stock: number; public: boolean }[];
  value: { queueProductId: string; nextRoundAt: string; slots: number; photos: string[] };
}) {
  const [r, act, busy] = useActionState(saveIosif, {} as R);
  const [photos, setPhotos] = useState<string[]>(value.photos);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setErr("");
    const res = await uploadPhotos(files, (d, t) => setProgress(d < t ? `Загружаем ${d} из ${t}…` : ""));
    setPhotos((p) => [...p, ...res.urls].slice(0, 24));
    if (res.errors.length) setErr(res.errors.join("; "));
    if (fileRef.current) fileRef.current.value = "";
  };
  const move = (i: number, d: number) =>
    setPhotos((p) => {
      const a = [...p];
      const j = i + d;
      if (j < 0 || j >= a.length) return a;
      [a[i], a[j]] = [a[j], a[i]];
      return a;
    });
  return (
    <form action={act} className="panel stack">
      <input type="hidden" name="photos" value={JSON.stringify(photos)} />
      <h2 style={{ margin: 0 }}>Фото Иосифа</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Галерея на странице: фото с турниров, награждений, за работой. До 24 штук, порядок — как здесь. Главное фото вверху страницы остаётся.
      </p>
      <div className="showcase-photos">
        {photos.map((u, i) => (
          <div key={u + i} className="showcase-photos__item">
            <img src={sized(u, 320)} alt="" />
            <div className="row" style={{ gap: 4 }}>
              <button type="button" className="btn btn--line btn--sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Левее">
                ←
              </button>
              <button type="button" className="btn btn--line btn--sm" onClick={() => move(i, 1)} disabled={i === photos.length - 1} aria-label="Правее">
                →
              </button>
              <button type="button" className="btn btn--line btn--sm" onClick={() => setPhotos((p) => p.filter((_, j) => j !== i))} aria-label={`Убрать фото ${i + 1}`}>
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="row" style={{ gap: 10, alignItems: "center" }}>
        <button type="button" className="btn btn--line btn--sm" onClick={() => fileRef.current?.click()} disabled={!!progress || photos.length >= 24}>
          + Добавить фото
        </button>
        <input ref={fileRef} type="file" accept="image/*,.heic,.heif" multiple hidden onChange={(e) => upload(e.target.files)} aria-label="Фото Иосифа" />
        {progress && <span className="muted small">{progress}</span>}
      </div>
      {err && <div className="form-error">{err}</div>}
      <hr style={{ border: 0, borderTop: "1px solid var(--c-line)", width: "100%" }} />
      <h2 style={{ margin: 0 }}>Очередь на кии Данила Терзяна</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Место в очереди — обычный товар каталога (например, «Место в очереди на кий Данила Терзяна»). Остаток товара — это свободные места: купили место —
        остаток уменьшился. Когда места кончились, на странице появится «Все места заняты» и дата следующего набора. Новый набор раз в два месяца: поставьте
        товару новый остаток и дату следующего набора.
      </p>
      <label className="field">
        Товар «Место в очереди»
        <select className="select" name="queueProductId" defaultValue={value.queueProductId}>
          <option value="">— не выбран: блок очереди не показывается —</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · мест: {p.stock}
              {p.public ? "" : " · скрыт на сайте"}
            </option>
          ))}
        </select>
      </label>
      <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
        <label className="field" style={{ flex: 1, minWidth: 180 }}>
          Следующий набор
          <input className="input" type="date" name="nextRoundAt" defaultValue={value.nextRoundAt} />
        </label>
        <label className="field" style={{ flex: 1, minWidth: 180 }}>
          Мест в наборе
          <input className="input" type="number" name="slots" min={0} max={1000} defaultValue={value.slots || ""} placeholder="например, 10" />
        </label>
      </div>
      {r.ok && <div className="form-ok">{r.ok}</div>}
      {r.error && <div className="form-error">{r.error}</div>}
      <button className="btn btn--gold btn--sm" disabled={busy || !!progress} style={{ alignSelf: "flex-start" }}>
        Сохранить
      </button>
    </form>
  );
}
