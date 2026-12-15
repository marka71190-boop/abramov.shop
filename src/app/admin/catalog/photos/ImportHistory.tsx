"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ImportBatch } from "@/lib/yadisk";
import { undoPhotos } from "./actions";

const when = (d: Date, key: string) =>
  key.startsWith("day:")
    ? new Date(d).toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "long" })
    : new Date(d).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/** Что и когда загружали с Диска; лишнее можно убрать — целиком или у одного товара */
export function ImportHistory({ batches }: { batches: ImportBatch[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  if (!batches.length) return null;

  const undo = async (key: string, productId: string | undefined, text: string) => {
    if (!confirm(text)) return;
    setBusy(key + (productId ?? ""));
    const r = await undoPhotos(key, productId).catch(() => ({ error: "Нет связи с сайтом" }));
    setBusy("");
    setMsg(r);
    router.refresh();
  };

  return (
    <div className="panel stack">
      <h2 style={{ margin: 0 }}>История загрузок</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Фото попали не к тому товару — уберите их здесь и загрузите заново. Пустые черновики, которые создала загрузка, удалятся вместе с фото.
      </p>
      {msg.ok && <div className="form-ok">{msg.ok}</div>}
      {msg.error && <div className="form-error">{msg.error}</div>}
      {batches.map((b) => (
        <details key={b.key} className="stack" style={{ gap: 8 }}>
          <summary style={{ cursor: "pointer" }}>
            <b>{when(b.at, b.key)}</b>
            <span className="muted">
              {" "}
              · фото {b.photos}, товаров {b.products.length}
            </span>
          </summary>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {b.products.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                        {p.thumbs.map((u) => (
                          <img key={u} src={`${u}?w=160`} alt="" className="admin-thumb" loading="lazy" />
                        ))}
                      </div>
                    </td>
                    <td>
                      <Link href={`/admin/catalog/product/${p.id}`}>{p.name}</Link>
                      <div className="muted small">{[p.category ?? "без категории", p.number ? `№${p.number}` : null].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="small">фото: {p.photos}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--line btn--sm"
                        disabled={!!busy}
                        onClick={() => undo(b.key, p.id, `Убрать у «${p.name}» фото из этой загрузки (${p.photos} шт.)?`)}
                      >
                        {busy === b.key + p.id ? "Убираю…" : "Убрать эти фото"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn--line btn--sm"
              disabled={!!busy}
              onClick={() => undo(b.key, undefined, `Отменить всю загрузку: убрать ${b.photos} фото у ${b.products.length} товаров?`)}
            >
              {busy === b.key ? "Отменяю…" : "Отменить всю загрузку"}
            </button>
          </div>
        </details>
      ))}
    </div>
  );
}
