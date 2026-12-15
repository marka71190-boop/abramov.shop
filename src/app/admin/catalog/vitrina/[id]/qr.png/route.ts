import QRCode from "qrcode";
import { getVitrina, vitrinaUrl } from "@/lib/vitrina";
import { requireAdmin } from "@/lib/viewer";

/** QR-код витрины картинкой — для таблички, наклейки на стекло или печати в типографии */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const v = await getVitrina({ id: String(id).slice(0, 64) });
  if (!v) return new Response("Не найдена", { status: 404 });
  const png = await QRCode.toBuffer(vitrinaUrl(v.slug), { type: "png", width: 1200, margin: 2, errorCorrectionLevel: "M" });
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Content-Disposition": `attachment; filename="vitrina-${v.slug}.png"`, "Cache-Control": "private, no-store" },
  });
}
