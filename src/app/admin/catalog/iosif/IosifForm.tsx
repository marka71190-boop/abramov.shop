"use client";

import { useActionState } from "react";
import { saveIosif } from "./actions";

type R = { ok?: string; error?: string };

export function IosifForm({
  products,
  value,
}: {
  products: { id: string; name: string; stock: number; public: boolean }[];
  value: { queueProductId: string; nextRoundAt: string; slots: number };
}) {
  const [r, act, busy] = useActionState(saveIosif, {} as R);
  return (
    <form action={act} className="panel stack">
      <h2 style={{ margin: 0 }}>Очередь на кии Даниила Терзяна</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Место в очереди — обычный товар каталога (например, «Место в очереди на кий Даниила Терзяна»). Остаток товара — это свободные места: купили место —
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
      <button className="btn btn--gold btn--sm" disabled={busy} style={{ alignSelf: "flex-start" }}>
        Сохранить
      </button>
    </form>
  );
}
