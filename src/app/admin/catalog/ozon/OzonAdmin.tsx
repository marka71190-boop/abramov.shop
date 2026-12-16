"use client";

import { useRouter } from "next/navigation";
import { useActionState, useMemo, useState, useTransition } from "react";
import { rub } from "@/lib/format";
import type { OzonCategory } from "@/lib/ozon";
import { checkOzon, chooseWarehouse, exportToOzon, listWarehouses, mapCategory, refreshTree, saveOzonKeys, searchOzonCategories, syncOzon } from "./actions";

type R = { ok?: string; error?: string };
interface Variant {
  id: string;
  name: string;
  price: number;
  ozonPrice: number;
  stock: number;
  offerId: string;
  status: string;
  errors: string[];
}
interface Row {
  productId: string;
  name: string;
  categoryId: string | null;
  photos: number;
  variants: Variant[];
}

const STATUS: Record<string, [string, string]> = {
  none: ["не выгружен", "pill"],
  new: ["не выгружен", "pill"],
  processing: ["Ozon проверяет", "pill pill--warn"],
  imported: ["на Ozon", "pill pill--ok"],
  failed: ["ошибка", "pill pill--bad"],
};

function Msg({ r }: { r: R }) {
  return (
    <>
      {r.ok && <div className="form-ok">{r.ok}</div>}
      {r.error && <div className="form-error">{r.error}</div>}
    </>
  );
}

export function OzonAdmin({
  config,
  tree,
  categories,
  rows,
}: {
  config: {
    clientId: string;
    keyTail: string;
    connected: boolean;
    markup: number;
    vat: string;
    autoSync: boolean;
    warehouseId: string;
    warehouseName: string;
    categories: Record<string, OzonCategory>;
  };
  tree: { at: string | null; count: number };
  categories: { id: string; name: string }[];
  rows: Row[];
}) {
  const router = useRouter();
  const [keys, saveKeys, savingKeys] = useActionState(async (p: R, f: FormData) => {
    const r = await saveOzonKeys(p, f);
    router.refresh();
    return r;
  }, {} as R);
  const [msg, setMsg] = useState<R>({});
  const [pending, start] = useTransition();
  const [whs, setWhs] = useState<{ id: string; name: string }[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [onlyMapped, setOnlyMapped] = useState(true);

  const run = (f: () => Promise<R>) =>
    start(async () => {
      const r: R = await f().catch(() => ({ error: "Нет связи с сайтом" }));
      setMsg(r);
      router.refresh();
    });

  const shown = useMemo(() => rows.filter((r) => !onlyMapped || (r.categoryId && config.categories[r.categoryId])), [rows, onlyMapped, config.categories]);
  const allOn = shown.length > 0 && shown.every((r) => picked.has(r.productId));
  const toggle = (ids: string[], on: boolean) =>
    setPicked((x) => {
      const n = new Set(x);
      ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
      return n;
    });
  const counts = rows.flatMap((r) => r.variants).reduce<Record<string, number>>((a, v) => ((a[v.status] = (a[v.status] ?? 0) + 1), a), {});

  return (
    <div className="stack">
      {/* 1. Подключение */}
      <form action={saveKeys} className="panel stack">
        <h2 style={{ margin: 0 }}>1. Подключение</h2>
        <p className="muted small" style={{ margin: 0 }}>
          В кабинете Ozon: <b>Настройки → API-ключи (Seller API) → Сгенерировать ключ</b>, роль «Admin». Скопируйте Client-Id и сам ключ сюда. Ключ хранится
          зашифрованным, показываем только последние 4 знака.
        </p>
        <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
          <label className="field" style={{ flex: 1, minWidth: 160 }}>
            Client-Id
            <input className="input" name="clientId" defaultValue={config.clientId} inputMode="numeric" required placeholder="123456" />
          </label>
          <label className="field" style={{ flex: 2, minWidth: 240 }}>
            API-ключ
            <input
              className="input"
              name="apiKey"
              type="password"
              autoComplete="off"
              placeholder={config.keyTail ? `сохранён ••••${config.keyTail} — вставьте новый, чтобы заменить` : "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"}
            />
          </label>
        </div>
        <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
          <label className="field" style={{ flex: 1, minWidth: 160 }}>
            Наценка для Ozon, %
            <input className="input" name="markup" type="number" min={0} max={300} step="0.5" defaultValue={config.markup} />
          </label>
          <label className="field" style={{ flex: 1, minWidth: 160 }}>
            НДС
            <select className="select" name="vat" defaultValue={config.vat}>
              <option value="0">Без НДС</option>
              <option value="0.05">5 %</option>
              <option value="0.07">7 %</option>
              <option value="0.1">10 %</option>
              <option value="0.2">20 %</option>
              <option value="0.22">22 %</option>
            </select>
          </label>
        </div>
        <label className="check">
          <input type="checkbox" name="autoSync" defaultChecked={config.autoSync} />
          <span>Раз в час отправлять на Ozon цены и остатки</span>
        </label>
        <p className="muted small" style={{ margin: 0 }}>
          Цена на Ozon = цена на сайте + наценка, округляем вверх до 10 ₽. Наценка покрывает комиссию Ozon и доставку — обычно 25–40 %.
        </p>
        <Msg r={keys} />
        <button className="btn btn--gold btn--sm" disabled={savingKeys} style={{ alignSelf: "flex-start" }}>
          Сохранить и проверить
        </button>
      </form>

      {config.connected && (
        <>
          {/* 2. Склад */}
          <div className="panel stack">
            <h2 style={{ margin: 0 }}>2. Склад</h2>
            <p className="muted small" style={{ margin: 0 }}>
              Склад FBS в кабинете Ozon — откуда вы отправляете заказы. На него уходят остатки с нашего центрального склада.
            </p>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <span>{config.warehouseName ? <b>{config.warehouseName}</b> : <span className="muted">склад не выбран</span>}</span>
              <button
                type="button"
                className="btn btn--line btn--sm"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await listWarehouses();
                    if (r.list) setWhs(r.list);
                    setMsg(r.error ? { error: r.error } : r.list?.length ? {} : { error: "На Ozon нет складов — создайте склад FBS в кабинете" });
                  })
                }
              >
                {config.warehouseName ? "Сменить склад" : "Выбрать склад"}
              </button>
            </div>
            {whs && whs.length > 0 && (
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                {whs.map((w) => (
                  <button key={w.id} type="button" className="vchip" aria-pressed={w.id === config.warehouseId} onClick={() => run(() => chooseWarehouse(w.id, w.name))}>
                    {w.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 3. Категории */}
          <div className="panel stack">
            <h2 style={{ margin: 0 }}>3. Категории</h2>
            <p className="muted small" style={{ margin: 0 }}>
              У Ozon свои категории. Выберите для каждой нашей категории подходящую на Ozon — например, «Кии» → «Кий для бильярда». Поиск по словам.
            </p>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <span className="muted small">
                {tree.count ? `Категорий Ozon загружено: ${tree.count}` : "Категории Ozon ещё не загружены"}
                {tree.at ? ` · ${new Date(tree.at).toLocaleDateString("ru-RU")}` : ""}
              </span>
              <button type="button" className="btn btn--line btn--sm" disabled={pending} onClick={() => run(refreshTree)}>
                {tree.count ? "Обновить категории Ozon" : "Загрузить категории Ozon"}
              </button>
            </div>
            {tree.count > 0 &&
              categories.map((c) => <CategoryMap key={c.id} cat={c} value={config.categories[c.id] ?? null} onDone={(r) => (setMsg(r), router.refresh())} />)}
          </div>

          {/* 4. Товары */}
          <div className="panel stack">
            <h2 style={{ margin: 0 }}>4. Товары</h2>
            <div className="muted small">
              На Ozon: {counts.imported ?? 0} · проверяются: {counts.processing ?? 0} · с ошибками: {counts.failed ?? 0}
            </div>
            <Msg r={msg} />
            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button type="button" className="btn btn--gold btn--sm" disabled={pending || !picked.size} onClick={() => run(() => exportToOzon([...picked]))}>
                Выгрузить на Ozon{picked.size ? ` (${picked.size})` : ""}
              </button>
              <button type="button" className="btn btn--line btn--sm" disabled={pending} onClick={() => run(checkOzon)}>
                Проверить статус
              </button>
              <button type="button" className="btn btn--line btn--sm" disabled={pending} onClick={() => run(syncOzon)}>
                Обновить цены и остатки
              </button>
              <label className="check small" style={{ marginLeft: "auto" }}>
                <input type="checkbox" checked={onlyMapped} onChange={(e) => setOnlyMapped(e.target.checked)} />
                <span>Только с выбранной категорией Ozon</span>
              </label>
            </div>
            <div className="table-wrap">
              <table className="table" data-ozon>
                <thead>
                  <tr>
                    <th style={{ width: 36 }}>
                      <input type="checkbox" checked={allOn} onChange={(e) => toggle(shown.map((r) => r.productId), e.target.checked)} aria-label="Отметить все" />
                    </th>
                    <th>Товар</th>
                    <th>Цена на сайте → на Ozon</th>
                    <th>Остаток</th>
                    <th>На Ozon</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) =>
                    r.variants.map((v, i) => (
                      <tr key={v.id}>
                        {i === 0 && (
                          <td rowSpan={r.variants.length}>
                            <input type="checkbox" checked={picked.has(r.productId)} onChange={(e) => toggle([r.productId], e.target.checked)} aria-label={`Отметить «${r.name}»`} />
                          </td>
                        )}
                        <td>
                          {i === 0 && <div>{r.name}</div>}
                          <div className="muted small">
                            {r.variants.length > 1 ? `${v.name} · ` : ""}артикул Ozon: {v.offerId}
                            {i === 0 && !r.photos && <span className="pill pill--warn" style={{ marginLeft: 6 }}>нет фото</span>}
                            {i === 0 && !(r.categoryId && config.categories[r.categoryId]) && (
                              <span className="pill pill--warn" style={{ marginLeft: 6 }}>
                                нет категории Ozon
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          {rub(v.price)} → <b>{rub(v.ozonPrice)}</b>
                        </td>
                        <td>{v.stock}</td>
                        <td>
                          <span className={(STATUS[v.status] ?? STATUS.none)[1]}>{(STATUS[v.status] ?? STATUS.none)[0]}</span>
                          {v.errors.length > 0 && (
                            <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18, color: "var(--c-danger)" }}>
                              {v.errors.map((e, j) => (
                                <li key={j}>{e}</li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
            {!shown.length && <div className="notice notice--muted">{onlyMapped ? "Выберите категории Ozon выше — товары из них появятся здесь." : "Нет товаров."}</div>}
          </div>
        </>
      )}
    </div>
  );
}

/** Наша категория → категория Ozon: поиск по словам и выбор из списка */
function CategoryMap({ cat, value, onDone }: { cat: { id: string; name: string }; value: OzonCategory | null; onDone: (r: R) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<OzonCategory[]>([]);
  const [pending, start] = useTransition();
  const search = (v: string) => {
    setQ(v);
    if (v.trim().length < 2) return setFound([]);
    start(async () => setFound(await searchOzonCategories(v)));
  };
  return (
    <div className="stack ozon-cat" style={{ gap: 6, padding: "10px 0", borderTop: "1px solid var(--c-line)" }}>
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <b style={{ minWidth: 140 }}>{cat.name}</b>
        <span className={value ? "" : "muted"}>→ {value ? value.path : "не выбрано"}</span>
        {value && (
          <button type="button" className="linklike small" onClick={() => mapCategory(cat.id, null).then(onDone)}>
            убрать
          </button>
        )}
      </div>
      <input className="input" value={q} onChange={(e) => search(e.target.value)} placeholder="Найти категорию Ozon: например, «кий бильярд»" aria-label={`Категория Ozon для «${cat.name}»`} />
      {pending && <span className="muted small">ищу…</span>}
      {found.length > 0 && (
        <div className="stack" style={{ gap: 4 }}>
          {found.map((c) => (
            <button
              key={`${c.dcId}-${c.typeId}`}
              type="button"
              className="linklike small"
              style={{ textAlign: "left" }}
              onClick={() => (setQ(""), setFound([]), mapCategory(cat.id, c).then(onDone))}
            >
              {c.path}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
