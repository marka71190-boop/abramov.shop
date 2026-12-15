"use client";

import Link from "next/link";
import { useState } from "react";
import type { DiskScan, GroupResult, PhotoGroup } from "@/lib/yadisk";
import { importPhotos, matchInCategory, photosDone, scanPhotos } from "./actions";

const CHUNK = 5; // фото за один запрос: не ждём долго и видим, как идёт

export function PhotoImport({ categories, link: link0, create: create0, categoryId: cat0 }: { categories: { id: string; name: string }[]; link: string; create: boolean; categoryId: string }) {
  const [link, setLink] = useState(link0);
  const [create, setCreate] = useState(create0);
  const [categoryId, setCategoryId] = useState(cat0);
  const [scan, setScan] = useState<DiskScan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "scan" | "load">("");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<GroupResult[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set()); // какие товары (папка + номер) выгружать
  const [matching, setMatching] = useState("");

  const can = (g: PhotoGroup) => g.fresh > 0 && (!!g.product || create);
  /** Сменили категорию папки — номера ищем уже в ней (кий №15 и аксессуар №15 — разные товары) */
  const setFolderCategory = async (folder: string, cat: string) => {
    if (!scan) return;
    setMatching(folder);
    const list = scan.groups.filter((g) => g.folder === folder);
    const found = await matchInCategory(
      list.map((g) => g.number),
      cat,
    ).catch(() => null);
    setMatching("");
    if (!found) return setError("Нет связи с сайтом — попробуйте ещё раз");
    setScan((sc) => (sc ? { ...sc, groups: sc.groups.map((g) => (g.folder === folder ? { ...g, categoryId: cat, product: found[g.number] ?? null } : g)) } : sc));
  };

  const look = async () => {
    setBusy("scan");
    setError("");
    setResults(null);
    const r = await scanPhotos(link, create, categoryId).catch(() => ({ error: "Нет связи с сайтом — попробуйте ещё раз" }));
    setBusy("");
    if ("scan" in r && r.scan) {
      const sc = r.scan;
      setScan(sc);
      // Сразу отмечено всё, где есть новые фото; снять ненужное — галочкой у папки или номера
      setPicked(new Set(sc.groups.filter((g) => g.fresh > 0).map((g) => g.key)));
    } else {
      setScan(null);
      setError(r.error ?? "Не получилось прочитать папку");
    }
  };

  const todo = scan ? scan.groups.filter((g) => can(g) && picked.has(g.key)) : [];
  const folders = scan ? [...new Set(scan.groups.map((g) => g.folder))] : [];
  const toggle = (nums: string[], on: boolean) =>
    setPicked((x) => {
      const n = new Set(x);
      for (const k of nums) {
        if (on) n.add(k);
        else n.delete(k);
      }
      return n;
    });
  const total = todo.reduce((a, g) => a + g.files.length, 0);

  const load = async () => {
    if (!scan) return;
    setBusy("load");
    setError("");
    setProgress({ done: 0, total });
    const out = new Map<string, GroupResult>();
    let done = 0;
    // Номер этой загрузки: её потом можно отменить целиком
    const batch = crypto.randomUUID();
    for (const g of todo) {
      for (let i = 0; i < g.files.length; i += CHUNK) {
        const part = g.files.slice(i, i + CHUNK);
        const r = await importPhotos({ link: scan.link, number: g.number, name: g.name, paths: part.map((f) => f.path), create, categoryId: g.categoryId, batch }).catch(() => ({
          error: "Нет связи с сайтом",
        }));
        if ("result" in r && r.result) {
          const prev = out.get(g.key);
          out.set(g.key, prev ? { ...prev, created: prev.created || r.result.created, added: prev.added + r.result.added, failed: prev.failed + r.result.failed } : r.result);
        } else {
          setError(`№${g.number}: ${r.error ?? "ошибка"}`);
          const prev = out.get(g.key);
          out.set(g.key, { number: g.number, productId: prev?.productId ?? null, productName: prev?.productName ?? "", created: prev?.created ?? false, added: prev?.added ?? 0, failed: (prev?.failed ?? 0) + part.length });
        }
        done += part.length;
        setProgress({ done, total });
      }
    }
    await photosDone().catch(() => {});
    setResults([...out.values()]);
    setScan(null);
    setBusy("");
  };

  return (
    <div className="stack">
      <div className="panel stack">
        <label className="field">
          Ссылка на папку
          <input className="input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://disk.yandex.ru/d/…" inputMode="url" />
        </label>
        <label className="check" style={{ margin: 0 }}>
          <input type="checkbox" checked={create} onChange={(e) => setCreate(e.target.checked)} />
          <span>Нет товара с таким номером — создать его черновиком</span>
        </label>
        <label className="field">
          Категория по умолчанию — для папок, которые не совпали с категорией
          <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Без категории</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="row">
          <button type="button" className="btn btn--line btn--sm" onClick={look} disabled={!!busy || !link.trim()}>
            {busy === "scan" ? "Смотрю папку…" : "Посмотреть, что в папке"}
          </button>
        </div>
        {error && <div className="form-error">{error}</div>}
      </div>

      {scan && (
        <div className="panel stack">
          <div>
            <b>{scan.title || "Папка"}</b>: номеров — {scan.groups.length}, фото — {scan.groups.reduce((a, g) => a + g.files.length, 0)}
          </div>
          {scan.groups.length ? (
            <>
              <div className="row small" style={{ gap: 12 }}>
                <button type="button" className="btn btn--line btn--sm" onClick={() => toggle(scan.groups.filter(can).map((g) => g.key), true)}>
                  Выбрать всё
                </button>
                <button type="button" className="btn btn--line btn--sm" onClick={() => setPicked(new Set())}>
                  Снять всё
                </button>
                <span className="muted">Отметьте папки и номера, которые нужно выгрузить</span>
              </div>
              {folders.map((f) => {
                const list = scan.groups.filter((g) => g.folder === f);
                const avail = list.filter(can).map((g) => g.key);
                const on = avail.filter((k) => picked.has(k)).length;
                return (
                  <div key={f || "/"} className="stack" style={{ gap: 8 }}>
                    <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                      <label className="check" style={{ margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={avail.length > 0 && on === avail.length}
                          ref={(el) => {
                            if (el) el.indeterminate = on > 0 && on < avail.length;
                          }}
                          disabled={!avail.length}
                          onChange={(e) => toggle(avail, e.target.checked)}
                          aria-label={`Папка ${f || scan.title || "общая"}`}
                        />
                        <b>Папка «{f || scan.title || "общая"}»</b>
                        <span className="muted small">
                          {" "}
                          · товаров {list.length}, выбрано {on}
                        </span>
                      </label>
                      <select
                        className="select"
                        style={{ width: "auto" }}
                        value={list[0]?.categoryId ?? ""}
                        disabled={matching === f || busy === "load"}
                        onChange={(e) => setFolderCategory(f, e.target.value)}
                        aria-label={`Категория папки: ${f || "общая папка"}`}
                      >
                        <option value="">Категория: без категории</option>
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            Категория: {c.name}
                          </option>
                        ))}
                      </select>
                      {matching === f && <span className="muted small">ищу товары…</span>}
                    </div>
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th style={{ width: 36 }} />
                            <th>Номер</th>
                            <th>Товар</th>
                            <th>Фото</th>
                          </tr>
                        </thead>
                        <tbody>
                          {list.map((g) => (
                            <tr key={g.key}>
                              <td>
                                <input
                                  type="checkbox"
                                  checked={can(g) && picked.has(g.key)}
                                  disabled={!can(g)}
                                  onChange={(e) => toggle([g.key], e.target.checked)}
                                  aria-label={`Выгрузить №${g.number}`}
                                />
                              </td>
                              <td>
                                <b>{g.number}</b>
                              </td>
                              <td>
                                {g.product ? (
                                  <Link href={`/admin/catalog/product/${g.product.id}`}>{g.product.name}</Link>
                                ) : create ? (
                                  <span className="pill">будет создан{g.name ? `: ${g.name}` : ""}</span>
                                ) : (
                                  <span className="muted">нет товара — пропустим</span>
                                )}
                              </td>
                              <td>
                                {g.fresh ? `новых ${g.fresh}` : <span className="muted">уже загружены</span>}
                                {g.fresh && g.fresh < g.files.length ? <span className="muted"> из {g.files.length}</span> : null}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </>
          ) : (
            <div className="notice notice--muted">В папке нет фото с номером в названии.</div>
          )}
          {scan.skipped.length > 0 && (
            <div className="small muted">
              Без номера в названии, пропускаем: {scan.skipped.slice(0, 10).join(", ")}
              {scan.skipped.length > 10 ? ` и ещё ${scan.skipped.length - 10}` : ""}
            </div>
          )}
          {busy === "load" ? (
            <div className="stack" style={{ gap: 6 }}>
              <div className="meter__bar">
                <div className="meter__fill" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
              </div>
              <div className="small muted">
                Загружено {progress.done} из {progress.total}. Фото скачиваются — не закрывайте страницу.
              </div>
            </div>
          ) : (
            <div className="row">
              <button type="button" className="btn btn--gold" onClick={load} disabled={!todo.length || !!busy}>
                {todo.length ? `Загрузить ${total} фото (товаров: ${todo.length})` : scan.groups.some(can) ? "Ничего не выбрано" : "Новых фото нет"}
              </button>
            </div>
          )}
        </div>
      )}

      {results && (
        <div className="panel stack">
          <div className="form-ok">
            Готово: фото добавлено — {results.reduce((a, r) => a + r.added, 0)}, новых товаров — {results.filter((r) => r.created).length}
            {results.some((r) => r.failed) ? `, не скачалось — ${results.reduce((a, r) => a + r.failed, 0)}` : ""}
          </div>
          <ul className="stack" style={{ gap: 4, margin: 0, paddingLeft: 18 }}>
            {results.map((r, k) => (
              <li key={k}>
                №{r.number} —{" "}
                {r.productId ? <Link href={`/admin/catalog/product/${r.productId}`}>{r.productName}</Link> : "без товара"}
                {r.created ? " (новый черновик: впишите цену и опубликуйте)" : ""}: +{r.added} фото
                {r.failed ? `, не скачалось ${r.failed}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
