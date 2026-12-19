import { fmtCurrency } from "@/lib/currency";
import { and, asc, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db, schema as s } from "@/db";
import { cdekEnabled, trackUrl } from "@/lib/cdek";
import { fmtDateTime, num, prettyPhone, rub } from "@/lib/format";
import { orderStatus, TONE_PILL } from "@/lib/order-status";
import { yookassaEnabled } from "@/lib/yookassa";
import { OrderControls } from "./OrderControls";
import { ProductionPanel } from "./ProductionPanel";
import { expectedReady, productionEvents } from "@/lib/production";
import { fmtDate } from "@/lib/format";
import { InspectionPanel } from "./InspectionPanel";
import { InvoicePanel } from "./InvoicePanel";
import { ForeignPanel } from "./ForeignPanel";
import { countryText } from "@/lib/foreign";
import { tinRule } from "@/lib/countries";
import { getSettings } from "@/lib/settings";
import { isDirector } from "@/lib/viewer";
import { MediaGallery } from "@/components/inspection/MediaGallery";
import { driveStatus } from "@/lib/gdrive";
import { CHECKLIST, loadInspection } from "@/lib/inspection";
import { requireAdmin } from "@/lib/viewer";

const PAY = { PENDING: "ожидает", WAITING_FOR_CAPTURE: "ждёт подтверждения", SUCCEEDED: "оплачен", CANCELED: "отменён", REFUNDED: "возвращён" } as const;
const EVENTS: Record<string, string> = {
  "order.cancel": "Отмена",
  "order.refund": "Возврат денег",
  "order.delivered": "Получен",
  "order.status": "Статус изменён",
  "order.cdek_create": "Создано отправление СДЭК",
  "order.late_payment": "Оплата после отмены",
};

export default async function AdminOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireAdmin();
  const { id } = await params;
  const o = await db.query.order.findFirst({
    where: eq(s.order.id, id),
    with: { items: { orderBy: asc(s.orderItem.name) }, payments: { orderBy: desc(s.payment.createdAt) }, user: true, promo: true },
  });
  if (!o) notFound();
  const passports = await import("@/lib/cue-passport").then((m) => m.passportsOfOrder(o.id));
  const events = await db.query.auditLog.findMany({
    where: and(eq(s.auditLog.entity, "order"), eq(s.auditLog.entityId, o.id)),
    orderBy: desc(s.auditLog.createdAt),
  });
  const actors = await db.query.user.findMany({ columns: { id: true, name: true }, where: (u, { inArray }) => inArray(u.id, events.map((e) => e.actorId).filter((x): x is string => !!x).concat("-")) });
  const [drive, inspection, giftUses] = await Promise.all([
    driveStatus(),
    loadInspection(o.id),
    o.giftCardAmount > 0 ? db.query.giftCardUse.findMany({ where: eq(s.giftCardUse.orderId, o.id), with: { giftCard: true } }) : Promise.resolve([]),
  ]);
  const st = orderStatus(o.status, o.deliveryType);
  // Откуда собирать: склад, клуб или «нет на остатке»
  const { clubNames, NO_STOCK } = await import("@/lib/site-stock");
  const srcNames = await clubNames(o.items.flatMap((i) => (i.sources ?? []).map((x) => x.clubId ?? "")));
  const whereFrom = (src: { clubId: string | null; qty: number }[] | null) =>
    (src ?? []).filter((x) => x.clubId).map((x) => ({ text: x.clubId === NO_STOCK ? "нет на остатке" : `забрать из клуба «${srcNames.get(x.clubId!) ?? "клуб"}»`, qty: x.qty, none: x.clubId === NO_STOCK }));
  const paid = ["PAID", "ASSEMBLING", "SHIPPED", "DELIVERED"].includes(o.status);

  return (
    <>
      <p className="small" style={{ margin: 0 }}>
        <Link href="/admin/orders">← Заказы</Link>
      </p>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>{o.number}</h1>
        <span className={`pill ${TONE_PILL[st.tone]}`} style={{ fontSize: 14 }}>
          {st.text}
        </span>
      </div>
      {o.cancelReason && <div className="notice notice--muted" style={{ margin: 0 }}>{o.cancelReason}</div>}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <span className="muted small">Печать:</span>
        <a className="btn btn--line btn--sm" href={`/print/orders?ids=${o.id}&doc=all&auto=1`} target="_blank" rel="noreferrer">
          Лист + листовка
        </a>
        <a className="btn btn--line btn--sm" href={`/print/orders?ids=${o.id}&doc=packing&auto=1`} target="_blank" rel="noreferrer">
          Сборочный лист
        </a>
        <a className="btn btn--line btn--sm" href={`/print/orders?ids=${o.id}&doc=insert&auto=1`} target="_blank" rel="noreferrer">
          Листовка в посылку
        </a>
        {o.deliveryType === "MANUAL" && (
          <a className="btn btn--line btn--sm" href={`/print/customs?ids=${o.id}`} target="_blank" rel="noreferrer">
            Инвойс для таможни
          </a>
        )}
        {o.cdekOrderUuid && (
          <a className="btn btn--line btn--sm" href={`/admin/waybills/pdf?kind=waybill&id=${o.id}`} target="_blank" rel="noreferrer">
            Накладная СДЭК
          </a>
        )}
      </div>

      <OrderControls
        id={o.id}
        status={o.status}
        track={o.trackNumber}
        cdek={{ enabled: cdekEnabled() && o.deliveryType !== "PICKUP" && o.deliveryType !== "MANUAL", uuid: o.cdekOrderUuid, canCreate: !!o.cdekCityCode }}
        pickup={o.deliveryType === "PICKUP"}
        testPay={!yookassaEnabled()}
        paid={paid}
        owner={me.role === "OWNER"}
        where={await (async () => {
          const { orderSources } = await import("@/lib/orders");
          const w = orderSources(o.items);
          const fromName = o.shipFromClubId ? ((await clubNames([o.shipFromClubId])).get(o.shipFromClubId) ?? "клуб") : null;
          return {
            clubs: w.clubs.map((c) => srcNames.get(c) ?? "клуб"),
            main: w.main,
            missing: w.missing,
            shipFrom: fromName ? { name: fromName, day: o.pickupDate ? o.pickupDate.split("-").reverse().join(".") : null, intake: !!o.cdekIntakeUuid } : null,
          };
        })()}
      />

      {o.country !== "RU" &&
        (await (async () => {
          const settings = await getSettings();
          return (
            <ForeignPanel
              id={o.id}
              country={await countryText(o.country, o.countryName)}
              method={o.paymentMethod}
              percent={o.foreignPercent}
              fee={rub(o.foreignFee)}
              pending={o.shippingPending}
              shipping={o.shippingCost}
              awaiting={o.status === "AWAITING_PAYMENT"}
              cancelled={o.status === "CANCELLED"}
              until={o.expiresAt ? fmtDate(o.expiresAt) : null}
              transferReady={!!settings.foreign.transferDetails.trim()}
              readonly={isDirector(me)}
              tin={tinRule(o.country) ? { label: tinRule(o.country)!.label, value: o.recipientTin ?? "" } : null}
            />
          );
        })())}

      {o.paymentMethod === "INVOICE" &&
        (await (async () => {
          const org = o.organizationId ? await db.query.organization.findFirst({ where: eq(s.organization.id, o.organizationId), columns: { name: true } }) : null;
          return (
            <InvoicePanel
              id={o.id}
              number={o.number}
              awaiting={o.status === "AWAITING_PAYMENT"}
              cancelled={o.status === "CANCELLED"}
              until={o.expiresAt ? fmtDate(o.expiresAt) : null}
              org={org?.name ?? null}
            />
          );
        })())}

      {o.items.some((i) => i.spec) &&
        (await (async () => {
          const [evs, ready] = await Promise.all([productionEvents(o.id), expectedReady(o.paidAt)]);
          return (
            <ProductionPanel
              orderId={o.id}
              events={evs.map((e) => ({ id: e.id, stage: e.stage, note: e.note, photo: e.photo, at: fmtDateTime(e.createdAt) }))}
              canEdit={o.status === "PAID" || o.status === "ASSEMBLING"}
              ready={ready ? fmtDate(ready) : null}
            />
          );
        })())}

      <div className="grid-2">
        <div className="panel stack" style={{ gap: 8 }}>
          <h2 style={{ marginBottom: 4 }}>Покупатель</h2>
          <div>
            {o.customerName}
            {o.user && (
              <>
                {" "}
                · <Link href={`/admin/customers/${o.user.id}`}>карточка клиента</Link>
              </>
            )}
          </div>
          <div>
            <a href={`tel:${o.phone}`}>{prettyPhone(o.phone)}</a> · <a href={`mailto:${o.email}`}>{o.email}</a>
          </div>
          {o.comment && (
            <div className="notice notice--muted" style={{ margin: 0 }}>
              «{o.comment}»
            </div>
          )}
          <div className="muted small">Создан {fmtDateTime(o.createdAt)}</div>
          {o.paidAt && <div className="muted small">Оплачен {fmtDateTime(o.paidAt)}</div>}
          {o.shippedAt && <div className="muted small">Отправлен {fmtDateTime(o.shippedAt)}</div>}
          {o.deliveredAt && <div className="muted small">Получен {fmtDateTime(o.deliveredAt)}</div>}
        </div>

        <div className="panel stack" style={{ gap: 8 }}>
          <h2 style={{ marginBottom: 4 }}>Доставка</h2>
          <div>
            {o.deliveryType === "PICKUP" ? (
              <b>Самовывоз из клуба</b>
            ) : o.deliveryType === "MANUAL" ? (
              <b>Почта России, за рубеж</b>
            ) : o.deliveryType === "COURIER" ? (
              "Курьер СДЭК"
            ) : (
              "Пункт выдачи СДЭК"
            )}
            {o.deliveryTariff ? <span className="muted"> · тариф {o.deliveryTariff}</span> : null}
          </div>
          <div>
            {o.country !== "RU" && `${await countryText(o.country, o.countryName)}, `}
            {o.deliveryType === "MANUAL" && o.postalCode ? `${o.postalCode}, ` : ""}
            {o.city}
            {o.address ? `, ${o.address}` : ""}
          </div>
          {o.cdekPvzCode && <div className="muted small">Код ПВЗ: {o.cdekPvzCode}</div>}
          {o.deliveryDays && <div className="muted small">Срок по расчёту: {o.deliveryDays} дн.</div>}
          {o.cdekOrderUuid && <div className="muted small">Отправление СДЭК: {o.cdekStatus ?? "создано"}</div>}
          {o.trackNumber && (
            <div>
              Трек:{" "}
              <a href={trackUrl(o.trackNumber)} target="_blank" rel="noreferrer">
                {o.trackNumber}
              </a>
            </div>
          )}
        </div>
      </div>

      <div className="panel stack">
        <h2 style={{ marginBottom: 0 }}>Состав и оплата</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Товар</th>
                <th>Цена</th>
                <th>Кол-во</th>
                <th>Сумма</th>
              </tr>
            </thead>
            <tbody>
              {o.items.map((i) => (
                <tr key={i.id}>
                  <td>
                    {i.name}
                    {i.wholesale && <span className="pill pill--warn" style={{ marginLeft: 6 }}>опт</span>}
                    {i.spec && <div className="small muted" style={{ whiteSpace: "pre-line" }}>{i.spec}</div>}
                    {whereFrom(i.sources).map((w) => (
                      <div key={w.text} className="small" data-source>
                        <span className={`pill ${w.none ? "pill--bad" : "pill--warn"}`}>
                          {w.text} — {w.qty} шт
                        </span>
                      </div>
                    ))}
                    {/* Паспорт кия: у кия на заказ и у киёв из каталога, когда заказ оплачен */}
                    {(i.spec || /(^|[\s«"])ки[йи]([\s»",]|$)/i.test(i.name)) &&
                      ["PAID", "ASSEMBLING", "SHIPPED", "DELIVERED"].includes(o.status) &&
                      (() => {
                        const pp = passports.find((x) => x.orderItemId === i.id && x.status === "ACTIVE");
                        return pp ? (
                          <div className="small" style={{ marginTop: 4 }}>
                            🎱 <Link href={`/admin/passports/${pp.id}`}>Паспорт {pp.serial}</Link>
                          </div>
                        ) : (
                          <div style={{ marginTop: 4 }}>
                            <Link className="btn btn--line btn--sm" href={`/admin/passports/new?order=${o.id}&item=${i.id}`}>
                              🎱 Выпустить паспорт кия
                            </Link>
                          </div>
                        );
                      })()}
                  </td>
                  <td>{rub(i.price)}</td>
                  <td>{i.quantity}</td>
                  <td>{rub(i.price * i.quantity)}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={3} className="muted">Товары</td>
                <td>{rub(o.subtotal)}</td>
              </tr>
              {o.bundleDiscount > 0 && (
                <tr>
                  <td colSpan={3} className="muted">Скидка за комплект</td>
                  <td>−{rub(o.bundleDiscount)}</td>
                </tr>
              )}
              {o.discount > 0 && (
                <tr>
                  <td colSpan={3} className="muted">Промокод {o.promo?.code}</td>
                  <td>−{rub(o.discount)}</td>
                </tr>
              )}
              {o.bonusSpent > 0 && (
                <tr>
                  <td colSpan={3} className="muted">Бонусами</td>
                  <td>−{rub(o.bonusSpent)}</td>
                </tr>
              )}
              <tr>
                <td colSpan={3} className="muted">Доставка</td>
                <td>{o.shippingPending ? "не посчитана" : rub(o.shippingCost)}</td>
              </tr>
              {o.foreignFee > 0 && (
                <tr>
                  <td colSpan={3} className="muted">Сбор за международный заказ {o.foreignPercent} %</td>
                  <td>{rub(o.foreignFee)}</td>
                </tr>
              )}
              <tr>
                <td colSpan={3}>
                  <strong>Итого</strong>
                </td>
                <td>
                  <strong>{rub(o.total)}</strong>
                </td>
              </tr>
              {o.giftCardAmount > 0 && (
                <>
                  <tr>
                    <td colSpan={3} className="muted">
                      Оплачено сертификатом{giftUses.length ? ` ${giftUses.map((u) => u.giftCard.code).join(", ")}` : ""}
                    </td>
                    <td>−{rub(o.giftCardAmount)}</td>
                  </tr>
                  <tr>
                    <td colSpan={3} className="muted">Онлайн</td>
                    <td>{rub(o.total - o.giftCardAmount)}</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
        <div className="muted small">
          Бонусов за заказ: {num(o.bonusAccrued / 100)} {o.bonusCredited ? "· начислены" : "· начислятся после получения"}
        </div>
        {o.payments.map((p) => (
          <div key={p.id} className="muted small">
            {p.provider === "robokassa" ? "Робокасса, счёт №" : "ЮKassa"} {p.externalId}: {PAY[p.status]}, {rub(p.amount)}
            {p.currency && p.currencyAmount ? ` (счёт ${fmtCurrency(p.currencyAmount, p.currency)} по курсу ЦБ)` : ""}
            {p.refundedAmount ? `, возвращено ${rub(p.refundedAmount)}` : ""} · {fmtDateTime(p.createdAt)}
          </div>
        ))}
        {!o.payments.length && !yookassaEnabled() && <div className="muted small">ЮKassa не подключена — платежей нет.</div>}
      </div>

      <InspectionPanel
        orderId={o.id}
        connected={drive.connected}
        checklistItems={CHECKLIST}
        initial={{
          serialNumber: inspection.insp?.serialNumber ?? "",
          sealNumber: inspection.insp?.sealNumber ?? "",
          note: inspection.insp?.note ?? "",
          checklist: inspection.insp?.checklist ?? [],
          checkedAt: inspection.insp?.checkedAt ? fmtDateTime(inspection.insp.checkedAt) : null,
          folderUrl: inspection.insp?.folderUrl ?? null,
        }}
        mediaCount={inspection.media.length}
      >
        <MediaGallery media={inspection.media} canDelete={!inspection.insp?.checkedAt} />
      </InspectionPanel>

      {events.length > 0 && (
        <div className="panel stack">
          <h2 style={{ marginBottom: 0 }}>История</h2>
          {events.map((e) => (
            <div key={e.id} className="row-line" style={{ padding: "10px 0" }}>
              <span>{EVENTS[e.action] ?? e.action}</span>
              <span className="muted small">
                {actors.find((a) => a.id === e.actorId)?.name ?? "система"} · {fmtDateTime(e.createdAt)}
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
