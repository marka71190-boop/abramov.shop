"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { rub } from "@/lib/format";
import { VisibilitySelect } from "../VisibilitySelect";
import { duplicateProduct } from "./cue-actions";
import { moveProducts, setExclusive, setProductsVisibility } from "./list-actions";

export interface AdminProductRow {
  id: string;
  name: string;
  slug: string;
  sku: string | null;
  number: string | null;
  price: number;
  channel: string;
  visibility: "DRAFT" | "HIDDEN" | "PUBLISHED";
  previewToken: string;
  categoryId: string | null;
  isExclusive: boolean;
  image: string | null;
  stock: number;
}

const NONE = "__none";

/**
 * Товары в админке: вкладки по категориям, поиск, галочки.
 * Отмеченные товары переносятся в другую категорию одной кнопкой; у каждого товара категорию можно сменить прямо в строке.
 */
export function ProductTable({ products, categories }: { products: AdminProductRow[]; categories: { id: string; name: string }[] }) {
  const router = useRouter();
  const [cat, setCat] = useState<string>(""); // "" — все, NONE — без категории
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState("");
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [pending, start] = useTransition();
  // Категории в строках меняем сразу на экране, не дожидаясь перезагрузки списка
  const [local, setLocal] = useState<Record<string, string | null>>({});
  const catOf = (p: AdminProductRow) => (p.id in local ? local[p.id] : p.categoryId);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) {
      const k = catOf(p) ?? NONE;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [products, local]);

  const needle = q.trim().toLowerCase();
  const shown = products.filter((p) => {
    const c = catOf(p);
    if (cat === NONE ? c !== null : cat && c !== cat) return false;
    if (!needle) return true;
    return [p.name, p.sku ?? "", p.number ? `№${p.number}` : "", p.number ?? ""].some((x) => x.toLowerCase().includes(needle));
  });
  const shownPicked = shown.filter((p) => picked.has(p.id));
  const allOn = shown.length > 0 && shownPicked.length === shown.length;

  const toggle = (ids: string[], on: boolean) =>
    setPicked((x) => {
      const n = new Set(x);
      for (const id of ids) {
        if (on) n.add(id);
        else n.delete(id);
      }
      return n;
    });

  const move = (ids: string[], to: string) =>
    start(async () => {
      const r = await moveProducts(ids, to === NONE ? "" : to).catch(() => ({ error: "Нет связи с сайтом", moved: [] as string[], ok: undefined }));
      setMsg({ ok: r.ok, error: r.error });
      if (r.moved.length) {
        setLocal((x) => ({ ...x, ...Object.fromEntries(r.moved.map((id) => [id, to === NONE ? null : to])) }));
        toggle(r.moved, false);
        router.refresh();
      }
    });

  const visibility = (v: string) =>
    start(async () => {
      const r = await setProductsVisibility([...picked], v).catch(() => ({ error: "Нет связи с сайтом" }));
      setMsg(r);
      router.refresh();
    });

  // «Эксклюзив» — кнопкой в строке, сразу на экране
  const [exOn, setExOn] = useState<Record<string, boolean>>({});
  const exOf = (p: AdminProductRow) => (p.id in exOn ? exOn[p.id] : p.isExclusive);
  const exclusive = (p: AdminProductRow) =>
    start(async () => {
      const on = !exOf(p);
      const r = await setExclusive(p.id, on).catch(() => ({ error: "Нет связи с сайтом" }) as { ok?: string; error?: string });
      setMsg(r);
      if (!r.error) setExOn((x) => ({ ...x, [p.id]: on }));
      router.refresh();
    });

  const catName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? "без категории";

  return (
    <div className="stack">
      <div className="admin-cats" role="tablist" aria-label="Категории">
        <button type="button" role="tab" aria-selected={cat === ""} className="vchip" onClick={() => setCat("")}>
          Все <span className="muted">{products.length}</span>
        </button>
        {categories.map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} className="vchip" onClick={() => setCat(c.id)}>
            {c.name} <span className="muted">{counts.get(c.id) ?? 0}</span>
          </button>
        ))}
        {(counts.get(NONE) ?? 0) > 0 && (
          <button type="button" role="tab" aria-selected={cat === NONE} className="vchip" onClick={() => setCat(NONE)}>
            Без категории <span className="muted">{counts.get(NONE)}</span>
          </button>
        )}
      </div>
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск: название, артикул или №" aria-label="Поиск товара" />

      {picked.size > 0 && (
        <div className="admin-bulk" role="region" aria-label="Отмеченные товары">
          <b>Отмечено: {picked.size}</b>
          <select className="select" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Перенести в категорию" style={{ width: "auto" }}>
            <option value="">Перенести в…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value={NONE}>Без категории</option>
          </select>
          <button type="button" className="btn btn--gold btn--sm" disabled={!target || pending} onClick={() => move([...picked], target)}>
            Перенести
          </button>
          <span className="admin-bulk__sep" />
          <button type="button" className="btn btn--line btn--sm" disabled={pending} onClick={() => visibility("PUBLISHED")}>
            Опубликовать
          </button>
          <button type="button" className="btn btn--line btn--sm" disabled={pending} onClick={() => visibility("HIDDEN")}>
            Скрыть
          </button>
          <button type="button" className="linklike small" onClick={() => setPicked(new Set())}>
            Снять отметку
          </button>
        </div>
      )}
      {msg.ok && <div className="form-ok">{msg.ok}</div>}
      {msg.error && <div className="form-error">{msg.error}</div>}

      <div className="table-wrap">
        <table className="table" data-products>
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input type="checkbox" checked={allOn} onChange={(e) => toggle(shown.map((p) => p.id), e.target.checked)} aria-label="Отметить все на экране" />
              </th>
              <th>Товар</th>
              <th>Категория</th>
              <th>Цена</th>
              <th>Остаток</th>
              <th>Видимость</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} data-picked={picked.has(p.id) || undefined}>
                <td>
                  <input type="checkbox" checked={picked.has(p.id)} onChange={(e) => toggle([p.id], e.target.checked)} aria-label={`Отметить «${p.name}»`} />
                </td>
                <td>
                  <div className="row" style={{ gap: 10, flexWrap: "nowrap", alignItems: "center" }}>
                    {p.image ? <img src={p.image} alt="" className="admin-thumb" loading="lazy" /> : <span className="admin-thumb" />}
                    <div>
                      <Link href={`/admin/catalog/product/${p.id}`}>{p.name}</Link>
                      {p.channel !== "RETAIL" && (
                        <span className="pill pill--warn" style={{ marginLeft: 6 }}>
                          {p.channel === "WHOLESALE" ? "только опт" : "+ опт"}
                        </span>
                      )}
                      <div className="muted small">{[p.sku, p.number ? `№${p.number}` : null].filter(Boolean).join(" · ") || "—"}</div>
                    </div>
                  </div>
                </td>
                <td>
                  <select
                    className="select"
                    style={{ minHeight: 36, width: "auto", maxWidth: 200 }}
                    value={catOf(p) ?? NONE}
                    disabled={pending}
                    onChange={(e) => move([p.id], e.target.value)}
                    aria-label={`Категория «${p.name}»: ${catName(catOf(p))}`}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    <option value={NONE}>Без категории</option>
                  </select>
                </td>
                <td>{rub(p.price)}</td>
                <td style={{ color: p.stock === 0 ? "var(--c-danger)" : undefined }}>{p.stock}</td>
                <td>
                  <VisibilitySelect key={p.visibility} entity="product" id={p.id} value={p.visibility} />
                </td>
                <td>
                  <div className="row small" style={{ gap: 12, flexWrap: "nowrap" }}>
                    <button
                      type="button"
                      className={`vchip admin-ex${exOf(p) ? " admin-ex--on" : ""}`}
                      aria-pressed={exOf(p)}
                      disabled={pending}
                      onClick={() => exclusive(p)}
                      title="Золотое оформление карточки и значок «Эксклюзив» в каталоге"
                    >
                      ◆ Эксклюзив
                    </button>
                    <a href={`/product/${p.slug}?preview=${p.previewToken}`} target="_blank" rel="noreferrer">
                      Предпросмотр
                    </a>
                    <form action={duplicateProduct.bind(null, p.id)}>
                      <button className="linklike small" title="Копия со всеми характеристиками — черновиком">
                        Похожий
                      </button>
                    </form>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!shown.length && <div className="notice notice--muted">Ничего не нашлось.</div>}
    </div>
  );
}
