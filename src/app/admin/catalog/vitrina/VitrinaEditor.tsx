"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { rub } from "@/lib/format";
import { sized } from "@/lib/img";
import { addToVitrina, createVitrina, moveInVitrina, removeFromVitrina, saveVitrina } from "./actions";

interface Item {
  id: string;
  slug: string;
  name: string;
  price: number;
  stock: number;
  photos: { url: string }[];
  public: boolean;
}
interface Candidate {
  id: string;
  name: string;
  number: string | null;
  image: string | null;
  cue: boolean;
  public: boolean;
}
type R = { ok?: string; error?: string };

/** Одна витрина: QR-код, список киёв (добавить, убрать, порядок), название и подпись для гостя */
export function VitrinaEditor({
  vitrina,
  url,
  qr,
  items,
  candidates,
  compact,
}: {
  compact?: boolean; // без QR-кода и настроек — для коллекции на странице Иосифа
  vitrina: { id: string; slug: string; title: string; address: string; note: string };
  url: string;
  qr: string;
  items: Item[];
  candidates: Candidate[];
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<R>({});
  const [pending, start] = useTransition();
  const [saved, save, saving] = useActionState(saveVitrina.bind(null, vitrina.id), {} as R);

  const run = (f: () => Promise<R>) =>
    start(async () => {
      const r: R = await f().catch(() => ({ error: "Нет связи с сайтом" }));
      if (r.ok || r.error) setMsg(r);
      router.refresh();
    });

  const inList = new Set(items.map((i) => i.id));
  const needle = q.trim().toLowerCase().replace(/^№\s*/, "");
  const found = needle
    ? candidates.filter((c) => !inList.has(c.id) && (c.name.toLowerCase().includes(needle) || (c.number ?? "").toLowerCase() === needle)).slice(0, 12)
    : candidates.filter((c) => c.cue && c.public && !inList.has(c.id)).slice(0, 12);

  return (
    <div className="panel stack vitrina-admin" data-vitrina={vitrina.slug}>
      {!compact && (
      <div className="vitrina-admin__head">
        <div className="vitrina-admin__qr" dangerouslySetInnerHTML={{ __html: qr }} aria-label="QR-код витрины" />
        <div className="stack" style={{ gap: 8, minWidth: 0 }}>
          <h2 style={{ margin: 0 }}>{vitrina.title}</h2>
          <div className="muted small">{vitrina.address}</div>
          <a href={url} target="_blank" rel="noreferrer" className="small" style={{ wordBreak: "break-all" }}>
            {url}
          </a>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <a className="btn btn--gold btn--sm" href={`/print/vitrina?id=${vitrina.id}`} target="_blank" rel="noreferrer">
              Распечатать табличку с QR
            </a>
            <a className="btn btn--line btn--sm" href={`/admin/catalog/vitrina/${vitrina.id}/qr.png`}>
              Скачать QR-код (картинка)
            </a>
            <a className="btn btn--line btn--sm" href={url} target="_blank" rel="noreferrer">
              Открыть страницу
            </a>
          </div>
        </div>
      </div>
      )}

      {msg.ok && <div className="form-ok">{msg.ok}</div>}
      {msg.error && <div className="form-error">{msg.error}</div>}

      <h3 style={{ margin: "8px 0 0" }}>
        {compact ? "В коллекции" : "На витрине"}: {items.length}
      </h3>
      {items.length === 0 && <div className="notice notice--muted">Пока пусто — добавьте кии ниже.</div>}
      <ol className="vitrina-admin__list">
        {items.map((it, i) => (
          <li key={it.id} className="vitrina-admin__item">
            {it.photos[0] ? <img src={sized(it.photos[0].url, 160)} alt="" className="admin-thumb" /> : <span className="admin-thumb" />}
            <div style={{ minWidth: 0, flex: 1 }}>
              <Link href={`/admin/catalog/product/${it.id}`}>{it.name}</Link>
              <div className="muted small">
                {rub(it.price)} · фото: {it.photos.length}
                {!it.public && <span className="pill pill--warn" style={{ marginLeft: 6 }}>{compact ? "скрыт в каталоге — показан как личный, без цены" : "скрыт на сайте — гость не увидит"}</span>}
                {it.stock <= 0 && <span className="pill pill--warn" style={{ marginLeft: 6 }}>нет в наличии</span>}
              </div>
            </div>
            <div className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
              <button type="button" className="btn btn--line btn--sm" disabled={pending || i === 0} onClick={() => run(() => moveInVitrina(vitrina.id, it.id, -1))} aria-label={`Выше: ${it.name}`}>
                ↑
              </button>
              <button
                type="button"
                className="btn btn--line btn--sm"
                disabled={pending || i === items.length - 1}
                onClick={() => run(() => moveInVitrina(vitrina.id, it.id, 1))}
                aria-label={`Ниже: ${it.name}`}
              >
                ↓
              </button>
              <button type="button" className="btn btn--line btn--sm" disabled={pending} onClick={() => run(() => removeFromVitrina(vitrina.id, it.id))} aria-label={`Убрать с витрины: ${it.name}`}>
                Убрать
              </button>
            </div>
          </li>
        ))}
      </ol>

      <h3 style={{ margin: "8px 0 0" }}>{compact ? "Добавить в коллекцию" : "Добавить на витрину"}</h3>
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Название кия или номер" aria-label={`Найти кий для витрины «${vitrina.title}»`} />
      {!needle && found.length > 0 && <div className="muted small">Кии из каталога, которых ещё нет на витрине:</div>}
      <ul className="vitrina-admin__list">
        {found.map((c) => (
          <li key={c.id} className="vitrina-admin__item">
            {c.image ? <img src={sized(c.image, 160)} alt="" className="admin-thumb" /> : <span className="admin-thumb" />}
            <div style={{ minWidth: 0, flex: 1 }}>
              {c.name}
              <div className="muted small">
                {c.number ? `№${c.number}` : ""}
                {!c.public && <span className="pill pill--warn" style={{ marginLeft: 6 }}>скрыт на сайте</span>}
              </div>
            </div>
            <button type="button" className="btn btn--gold btn--sm" disabled={pending} onClick={() => run(() => addToVitrina(vitrina.id, c.id))} aria-label={`На витрину: ${c.name}`}>
              + На витрину
            </button>
          </li>
        ))}
      </ul>
      {needle && !found.length && <div className="muted small">Ничего не нашлось.</div>}

      {!compact && (
      <details>
        <summary style={{ cursor: "pointer" }}>Название, адрес и подпись для гостя</summary>
        <form action={save} className="stack" style={{ marginTop: 12 }}>
          <label className="field">
            Название страницы
            <input className="input" name="title" defaultValue={vitrina.title} required maxLength={120} />
          </label>
          <label className="field">
            Адрес клуба
            <input className="input" name="address" defaultValue={vitrina.address} maxLength={200} />
          </label>
          <label className="field">
            Подпись для гостя
            <textarea className="input" name="note" defaultValue={vitrina.note} maxLength={400} style={{ minHeight: 70, paddingTop: 10 }} />
          </label>
          {saved.ok && <div className="form-ok">{saved.ok}</div>}
          {saved.error && <div className="form-error">{saved.error}</div>}
          <button className="btn btn--gold btn--sm" disabled={saving} style={{ alignSelf: "flex-start" }}>
            Сохранить
          </button>
        </form>
      </details>
      )}
    </div>
  );
}

/** Ещё одна витрина — для другого клуба */
export function NewVitrina() {
  const [r, act, busy] = useActionState(createVitrina, {} as R);
  return (
    <details className="panel">
      <summary style={{ cursor: "pointer" }}>Добавить витрину для другого клуба</summary>
      <form action={act} className="row" style={{ gap: 8, marginTop: 12, alignItems: "flex-end" }}>
        <label className="field" style={{ flex: 1, minWidth: 220 }}>
          Название
          <input className="input" name="title" placeholder="Кии на витрине клуба на Красной" maxLength={120} />
        </label>
        <button className="btn btn--gold btn--sm" disabled={busy}>
          Создать
        </button>
      </form>
      {r.ok && <div className="form-ok">{r.ok}</div>}
      {r.error && <div className="form-error">{r.error}</div>}
    </details>
  );
}
