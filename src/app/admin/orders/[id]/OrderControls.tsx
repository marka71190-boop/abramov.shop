"use client";
import { useActionState, useState } from "react";
import { orderAction } from "../../shop-actions";

interface Props {
  id: string;
  status: string;
  track: string | null;
  cdek: { enabled: boolean; uuid: string | null; canCreate: boolean };
  testPay: boolean;
  paid: boolean;
  /** Возврат денег и тестовая оплата — только владелец */
  owner: boolean;
  /** Самовывоз из клуба: вместо отправки — «Готов к выдаче» */
  pickup?: boolean;
  /** Где лежит товар: клубы (названия), основной склад, «нет на остатке»; откуда уже отправили */
  where?: { clubs: string[]; main: boolean; missing: number; shipFrom: { name: string; day: string | null; intake: boolean } | null };
}

function Op({ op, label, tone = "line", confirmText, extra }: { op: string; label: string; tone?: "gold" | "line" | "danger"; confirmText?: string; extra?: React.ReactNode }) {
  return (
    <>
      <input type="hidden" name="op" value={op} />
      {extra}
      <button
        className={`btn btn--${tone} btn--sm`}
        onClick={(e) => {
          if (confirmText && !confirm(confirmText)) e.preventDefault();
        }}
      >
        {label}
      </button>
    </>
  );
}

export function OrderControls({ id, status, track, cdek, testPay, paid, owner, pickup = false, where }: Props) {
  const [state, action, pending] = useActionState(orderAction, {});
  const [refundOpen, setRefundOpen] = useState(false);
  const form = (children: React.ReactNode, key: string) => (
    <form key={key} action={action} className="row" style={{ alignItems: "flex-end" }}>
      <input type="hidden" name="id" value={id} />
      <fieldset disabled={pending} className="row" style={{ border: 0, padding: 0, margin: 0, alignItems: "flex-end" }}>
        {children}
      </fieldset>
    </form>
  );

  return (
    <div className="panel stack">
      <h2 style={{ marginBottom: 0 }}>Действия</h2>

      {status === "AWAITING_PAYMENT" && (
        <div className="row">
          {testPay && owner && form(<Op op="testpay" label="Отметить оплаченным (тест)" tone="gold" />, "tp")}
          {form(<Op op="cancel" label="Отменить заказ" tone="danger" confirmText="Отменить заказ? Товар и бонусы вернутся." />, "c")}
        </div>
      )}

      {(status === "PAID" || status === "ASSEMBLING") && (
        <div className="stack" style={{ gap: 12 }}>
          {where && <WhereFrom id={id} where={where} cdekReady={cdek.enabled && !cdek.uuid && cdek.canCreate} form={form} />}
          {cdek.enabled && !cdek.uuid && cdek.canCreate && !(where && (where.clubs.length > 0 || where.missing > 0)) && (
            <div className="row">
              {form(<Op op="cdek" label="Создать отправление в СДЭК" tone="gold" />, "cd")}
              <span className="muted small">Заказ появится в кабинете СДЭК, трек подтянется сам</span>
            </div>
          )}
          {pickup ? (
            <div className="row">
              {status === "PAID" && form(<Op op="assembling" label="Собираем" />, "as")}
              {form(<Op op="shipped" label="Готов к выдаче в клубе" tone="gold" confirmText="Заказ лежит в клубе? Покупателю придёт письмо, что можно забирать." />, "rp")}
            </div>
          ) : (
          <div className="row">
            {status === "PAID" && form(<Op op="assembling" label="Собираем" />, "as")}
            {form(
              <Op
                op="shipped"
                label="Отправлен"
                extra={
                  <label className="field">
                    Трек-номер (если отправили не через кнопку СДЭК)
                    <input className="input" name="track" defaultValue={track ?? ""} style={{ minHeight: 40 }} />
                  </label>
                }
              />,
              "sh",
            )}
          </div>
          )}
        </div>
      )}

      {status === "SHIPPED" && (
        <div className="row">
          {cdek.uuid && form(<Op op="cdek-sync" label="Обновить статус из СДЭК" />, "cs")}
          {form(
            <Op
              op="delivered"
              label={pickup ? "Выдан в клубе — начислить бонусы" : "Получен — начислить бонусы"}
              tone="gold"
              confirmText="Отметить заказ полученным? Клиенту начислятся бонусы."
            />,
            "dl",
          )}
          {form(
            <Op
              op="unship"
              label={pickup ? "Отменить «Готов к выдаче»" : "Отменить «В пути» — ещё не отправили"}
              confirmText="Вернуть заказ в «Собираем»? Нажмите, если отметили отправку по ошибке."
            />,
            "us",
          )}
        </div>
      )}
      {(status === "PAID" || status === "ASSEMBLING") && cdek.uuid && <div className="row">{form(<Op op="cdek-sync" label="Обновить из СДЭК" />, "cs2")}</div>}
      {(status === "PAID" || status === "ASSEMBLING") && (
        <div className="row">{form(<Op op="delivered" label={pickup ? "Выдан сразу (уже был в клубе)" : "Клиент получил (самовывоз)"} confirmText="Отметить заказ полученным? Клиенту начислятся бонусы." />, "dl2")}</div>
      )}

      {paid && !owner && <p className="muted small" style={{ margin: 0 }}>Вернуть деньги может только владелец магазина.</p>}
      {paid && owner && (
        <div className="stack" style={{ gap: 10, borderTop: "1px solid var(--c-line)", paddingTop: 16 }}>
          {!refundOpen ? (
            <div>
              <button type="button" className="btn btn--danger btn--sm" onClick={() => setRefundOpen(true)}>
                Вернуть деньги…
              </button>
            </div>
          ) : (
            form(
              <>
                <label className="field" style={{ flex: "1 1 260px" }}>
                  Причина возврата
                  <input className="input" name="reason" required placeholder="Клиент передумал" style={{ minHeight: 40 }} />
                </label>
                <label className="check" style={{ alignSelf: "center" }}>
                  <input type="checkbox" name="restock" defaultChecked={status === "PAID" || status === "ASSEMBLING"} />
                  <span>Вернуть товар на склад</span>
                </label>
                <Op op="refund" label="Вернуть всю сумму" tone="danger" confirmText="Вернуть клиенту всю сумму через ЮKassa? Отменить это нельзя." />
              </>,
              "rf",
            )
          )}
        </div>
      )}

      {status === "DELIVERED" && <p className="muted" style={{ margin: 0 }}>Заказ получен, бонусы начислены. Если клиент вернул товар — оформите возврат денег.</p>}
      {(status === "CANCELLED" || status === "REFUNDED") && <p className="muted" style={{ margin: 0 }}>Заказ закрыт.</p>}

      {state.error && <div className="form-error">{state.error}</div>}
      {state.ok && <div className="form-ok">{state.ok}</div>}
    </div>
  );
}

/** Откуда собирать заказ: склад, клуб («СДЭК заберёт из клуба») или «нет на остатке» */
function WhereFrom({
  id,
  where,
  cdekReady,
  form,
}: {
  id: string;
  where: NonNullable<Props["where"]>;
  cdekReady: boolean;
  form: (children: React.ReactNode, key: string) => React.ReactNode;
}) {
  if (where.shipFrom)
    return (
      <div className="notice stack" style={{ gap: 6 }} data-where>
        <b>
          {where.shipFrom.intake
            ? `Курьер СДЭК заберёт посылку из клуба «${where.shipFrom.name}»${where.shipFrom.day ? ` ${where.shipFrom.day}, с 11 до 20` : ""}`
            : `Отправление из клуба «${where.shipFrom.name}» создано — вызовите курьера в клуб в кабинете СДЭК`}
        </b>
        <div className="row" style={{ gap: 8 }}>
          <a className="btn btn--line btn--sm" href={`/print/club-pickup?order=${id}`} target="_blank" rel="noopener">
            Накладная для клуба
          </a>
          <a className="btn btn--line btn--sm" href={`/admin/waybills/pdf?kind=waybill&id=${id}`} target="_blank" rel="noopener">
            Накладная СДЭК (наклеить на коробку)
          </a>
        </div>
      </div>
    );
  if (!where.clubs.length && !where.missing) return null;
  const one = where.clubs.length === 1 && !where.main;
  return (
    <div className="notice stack" style={{ gap: 8 }} data-where>
      {where.missing > 0 && (
        <div>
          <span className="pill pill--bad">нет на остатке: {where.missing} шт</span> — заказ оформлен, пока сайт продавал без учёта остатков. Найдите товар (склад или клуб),
          поправьте остатки и отметьте, откуда берёте: «Соберём на основном складе».
        </div>
      )}
      {where.clubs.length > 0 && (
        <div>
          {one ? (
            <>
              Товар лежит в клубе <b>«{where.clubs[0]}»</b>, на основном складе его нет.
            </>
          ) : (
            <>
              Товар лежит в разных местах: {where.main ? "основной склад, " : ""}
              {where.clubs.map((c) => `«${c}»`).join(", ")}. Привезите всё на основной склад — потом создайте отправление.
            </>
          )}
        </div>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {one && !where.missing && cdekReady && form(<Op op="cdek" label={`СДЭК заберёт из клуба «${where.clubs[0]}»`} tone="gold" confirmText={`Создать отправление и вызвать курьера СДЭК в клуб «${where.clubs[0]}» на завтра?`} />, "cdc")}
        {where.clubs.length > 0 && (
          <a className="btn btn--line btn--sm" href={`/print/club-pickup?order=${id}`} target="_blank" rel="noopener">
            Накладная для клуба
          </a>
        )}
        {form(<Op op="to-main" label="Соберём на основном складе" confirmText="Привезёте товар из клуба на основной склад сами? Заказ будет собираться на складе." />, "tm")}
      </div>
      {one && !where.missing && cdekReady && (
        <p className="muted small" style={{ margin: 0 }}>
          Курьер приедет в клуб на следующий день (в воскресенье не ездит). Доставка «от двери» стоит чуть дороже, чем сдать в пункт СДЭК, — разницу платит магазин.
        </p>
      )}
    </div>
  );
}
