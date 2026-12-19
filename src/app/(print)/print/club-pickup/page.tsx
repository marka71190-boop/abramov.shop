import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db, schema as s } from "@/db";
import { clubTitle } from "@/lib/club-label";
import { fmtDateTime } from "@/lib/format";
import { NO_STOCK } from "@/lib/site-stock";
import { SELLER } from "@/lib/site";
import { requireAdmin } from "@/lib/viewer";
import { PrintButton } from "../labels/PrintButton";

export const metadata: Metadata = { title: "Накладная для клуба", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * Накладная для клуба: что отдать курьеру по заказу с сайта. ?order=<id>
 * Без имени, телефона и адреса покупателя — в клубе они не нужны (данные покупателя не разносим).
 */
export default async function ClubPickupPrint({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  await requireAdmin();
  const { order } = await searchParams;
  const o = order ? await db.query.order.findFirst({ where: eq(s.order.id, String(order).slice(0, 64)), with: { items: true } }) : null;
  if (!o) notFound();
  // Клуб: куда приедет курьер; если отправление ещё не создано — клуб из отметок товара
  const clubId = o.shipFromClubId ?? o.items.flatMap((i) => i.sources ?? []).find((x) => x.clubId && x.clubId !== NO_STOCK)?.clubId ?? null;
  const club = clubId ? await db.query.club.findFirst({ where: eq(s.club.id, clubId) }) : null;
  if (!club) notFound();
  const rows = o.items
    .map((i) => ({ name: i.name, qty: (i.sources ?? []).filter((x) => x.clubId === club.id).reduce((a, x) => a + x.qty, 0) }))
    .filter((r) => r.qty > 0);
  const total = rows.reduce((a, r) => a + r.qty, 0);
  const day = o.pickupDate ? o.pickupDate.split("-").reverse().join(".") : null;

  const sheet = (copy: string) => (
    <div className="cp">
      <div className="cp__head">
        <div>
          <div className="cp__brand">ABRAMOV · SHOP</div>
          <h1 className="cp__title">Накладная на выдачу курьеру</h1>
          <div>
            Заказ с сайта <b>№ {o.number}</b> от {fmtDateTime(o.createdAt)}
          </div>
        </div>
        <div className="cp__copy">{copy}</div>
      </div>
      <table className="cp__info">
        <tbody>
          <tr>
            <td>Откуда</td>
            <td>
              <b>{clubTitle(club)}</b>, {club.city}, {club.address}
            </td>
          </tr>
          <tr>
            <td>Кто забирает</td>
            <td>Курьер СДЭК{day ? `, ${day} с 11:00 до 20:00` : ""}</td>
          </tr>
          <tr>
            <td>Номер СДЭК</td>
            <td>{o.trackNumber ? <b>{o.trackNumber}</b> : "появится после создания отправления — сверьте с наклейкой на посылке"}</td>
          </tr>
        </tbody>
      </table>
      <table className="cp__items">
        <thead>
          <tr>
            <th style={{ width: "8mm" }}>№</th>
            <th>Товар</th>
            <th style={{ width: "22mm" }}>Кол-во</th>
            <th style={{ width: "22mm" }}>Отдано ✓</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, n) => (
            <tr key={r.name}>
              <td>{n + 1}</td>
              <td>{r.name}</td>
              <td style={{ textAlign: "center" }}>{r.qty} шт</td>
              <td />
            </tr>
          ))}
          <tr>
            <td />
            <td style={{ textAlign: "right" }}>
              <b>Всего мест товара</b>
            </td>
            <td style={{ textAlign: "center" }}>
              <b>{total} шт</b>
            </td>
            <td />
          </tr>
        </tbody>
      </table>
      <ol className="cp__steps">
        <li>Соберите товар по списку, упакуйте в коробку, вложите листок из заказа.</li>
        <li>Наклейте на коробку накладную СДЭК (её печатают в админке: «Накладные» → по номеру заказа).</li>
        <li>Отдайте курьеру, распишитесь оба. Один экземпляр — курьеру, второй остаётся в клубе.</li>
      </ol>
      <div className="cp__sign">
        <div>
          Передал (клуб): ____________________ / ______________
          <div className="cp__hint">подпись / фамилия</div>
        </div>
        <div>
          Принял (курьер СДЭК): ____________________ / ______________
          <div className="cp__hint">подпись / фамилия, дата</div>
        </div>
      </div>
      <div className="cp__foot">{SELLER.name} · {SELLER.email}</div>
    </div>
  );

  return (
    <>
      <style>{`
        @page { size: A4; margin: 0; }
        body { background: #fff; margin: 0; color: #000; font-family: Arial, sans-serif; }
        .cp { width: 210mm; height: 148.5mm; box-sizing: border-box; padding: 8mm 12mm; font-size: 9.5pt; display: flex; flex-direction: column; gap: 2.5mm; break-inside: avoid; }
        .cp + .cp { border-top: 0.2mm dashed #000; }
        .cp__head { display: flex; justify-content: space-between; gap: 6mm; }
        .cp__brand { font-size: 7.5pt; letter-spacing: .35em; }
        .cp__title { font-size: 14pt; margin: 1mm 0; text-transform: uppercase; letter-spacing: .02em; }
        .cp__copy { font-size: 8pt; border: 0.3mm solid #000; padding: 1mm 2mm; height: fit-content; }
        .cp table { border-collapse: collapse; width: 100%; }
        .cp__info td { padding: 0.6mm 0; vertical-align: top; }
        .cp__info td:first-child { width: 30mm; color: #000; }
        .cp__items th, .cp__items td { border: 0.25mm solid #000; padding: 1mm 1.5mm; text-align: left; }
        .cp__steps { margin: 0; padding-left: 5mm; font-size: 8.5pt; }
        .cp__sign { display: flex; flex-direction: column; gap: 2.5mm; margin-top: auto; }
        .cp__hint { font-size: 7pt; padding-left: 40mm; }
        .cp__foot { font-size: 7pt; text-align: right; }
        @media screen { body { background: #e9e9e9; } .cp-sheet { width: 210mm; background: #fff; margin: 16px auto; box-shadow: 0 2px 12px rgba(0,0,0,.15); } .cp-bar { max-width: 210mm; margin: 16px auto 0; } }
        @media print { .cp-bar { display: none; } }
      `}</style>
      <div className="cp-bar">
        <PrintButton count={2} hint="Бумага A4, масштаб 100 %. Два экземпляра на листе: разрежьте по пунктиру — один курьеру, второй остаётся в клубе." />
      </div>
      <div className="cp-sheet">
        {sheet("Экземпляр клуба")}
        {sheet("Экземпляр курьера")}
      </div>
    </>
  );
}
