"use client";
import { useState, useTransition } from "react";
import { sellAnywayAction } from "./actions";

/** Переключатель «Продавать без учёта остатков» — пока заполняют склад */
export function SellAnyway({ on, owner }: { on: boolean; owner: boolean }) {
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [pending, start] = useTransition();
  return (
    <div className="panel stack" style={{ gap: 8, borderColor: on ? "var(--c-gold)" : undefined }}>
      <div className="row" style={{ alignItems: "center", gap: 12 }}>
        <button
          type="button"
          className="toggle"
          aria-pressed={on}
          aria-label="Продавать без учёта остатков"
          disabled={pending || !owner}
          onClick={() => {
            if (!on && !confirm("Продавать без учёта остатков? На сайте можно будет купить любой опубликованный товар, даже если на складе и в клубах его нет.")) return;
            start(async () => setMsg(await sellAnywayAction(!on)));
          }}
        >
          <span />
        </button>
        <b>Продавать без учёта остатков</b>
        {on && <span className="pill pill--warn">включено</span>}
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Пока заполняете склад и клубы: покупатель может заказать любой опубликованный товар. Что есть — спишется со склада или клуба, чего нет — в заказе будет
        пометка «нет на остатке». Остатки в минус не уходят. Уникальный кий всё равно продаётся один раз, лимитированные серии и очередь — только по остатку.
        {owner ? "" : " Включает и выключает владелец."}
      </p>
      {msg.error && <div className="form-error">{msg.error}</div>}
      {msg.ok && <div className="form-ok">{msg.ok}</div>}
    </div>
  );
}
