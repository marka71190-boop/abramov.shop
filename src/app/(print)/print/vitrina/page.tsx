import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { qrSvg } from "@/lib/qr";
import { requireAdmin } from "@/lib/viewer";
import { getVitrina, vitrinaUrl } from "@/lib/vitrina";
import { PrintButton } from "../labels/PrintButton";

export const metadata: Metadata = { title: "Табличка на витрину", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Табличка с QR-кодом на витрину: лист A4, две таблички A5 — одна на стекло, вторая про запас. ?id=<витрина> */
export default async function VitrinaPrint({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  await requireAdmin();
  const { id } = await searchParams;
  const v = id ? await getVitrina({ id: String(id).slice(0, 64) }) : null;
  if (!v) notFound();
  const url = vitrinaUrl(v.slug);
  const qr = await qrSvg(url);
  const card = (
    <div className="vt">
      <div className="vt__brand">ABRAMOV · SHOP</div>
      <div className="vt__kicker">◆ Витрина клуба ◆</div>
      <div className="vt__title">Кии на витрине</div>
      <div className="vt__qr" dangerouslySetInnerHTML={{ __html: qr }} />
      <div className="vt__lead">Наведите камеру телефона</div>
      <div className="vt__sub">фото каждого кия, характеристики, описание и цены</div>
      <div className="vt__url">{url.replace(/^https?:\/\//, "")}</div>
    </div>
  );
  return (
    <>
      <style>{`
        @page { size: A4; margin: 0; }
        body { background: #fff; margin: 0; }
        .vt-sheet { width: 210mm; }
        .vt { -webkit-print-color-adjust: exact; print-color-adjust: exact; width: 210mm; height: 148.5mm; box-sizing: border-box; padding: 9mm 14mm; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; color: #111; font-family: Arial, sans-serif; position: relative; break-inside: avoid; }
        .vt::before { content: ""; position: absolute; inset: 6mm; border: 0.8mm solid #000; border-radius: 3mm; }
        .vt::after { content: ""; position: absolute; inset: 7.8mm; border: 0.25mm solid #000; border-radius: 2mm; }
        .vt + .vt { border-top: 0.2mm dashed #000; }
        .vt__brand { font-size: 9pt; letter-spacing: .4em; color: #000; }
        .vt__kicker { margin-top: 3mm; font-size: 10pt; letter-spacing: .25em; text-transform: uppercase; color: #000; font-weight: 700; }
        .vt__title { font-size: 30pt; font-weight: 700; letter-spacing: .02em; margin: 1.5mm 0 4mm; text-transform: uppercase; }
        .vt__qr { width: 60mm; height: 60mm; padding: 3mm; background: #fff; }
        .vt__qr svg { width: 100%; height: 100%; display: block; }
        .vt__lead { margin-top: 4mm; font-size: 15pt; font-weight: 700; }
        .vt__sub { margin-top: 1mm; font-size: 10.5pt; color: #000; }
        .vt__url { margin-top: 3mm; font-size: 9pt; color: #000; letter-spacing: .04em; }
        @media screen { body { background: #e9e9e9; } .vt-sheet { background: #fff; margin: 16px auto; box-shadow: 0 2px 12px rgba(0,0,0,.15); } .vt-bar { max-width: 210mm; margin: 16px auto 0; } }
        @media print { .vt-bar { display: none; } }
      `}</style>
      <div className="vt-bar">
        <PrintButton count={2} hint="Бумага A4, масштаб 100 %, без полей. Разрежьте по пунктиру — две таблички A5: в рамку на витрину или на стекло." />
      </div>
      <div className="vt-sheet">
        {card}
        {card}
      </div>
    </>
  );
}
