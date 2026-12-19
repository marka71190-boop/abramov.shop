/**
 * СДЭК (API v2): https://api-docs.cdek.ru/
 *
 * Включается, когда заданы CDEK_CLIENT_ID и CDEK_CLIENT_SECRET.
 * Учебная среда: CDEK_TEST_MODE=true (api.edu.cdek.ru).
 * Город отправки, ПВЗ сдачи посылок и тарифы — в админке → «Настройки» → «Доставка».
 */
import "server-only";
import { SELLER } from "@/lib/site";

const BASE = () =>
  process.env.CDEK_API_URL || (process.env.CDEK_TEST_MODE === "true" ? "https://api.edu.cdek.ru/v2" : "https://api.cdek.ru/v2");

export const cdekEnabled = () => !!(process.env.CDEK_CLIENT_ID && process.env.CDEK_CLIENT_SECRET);

let token: { value: string; expiresAt: number } | null = null;

async function getToken(): Promise<string> {
  if (token && token.expiresAt > Date.now() + 60_000) return token.value;
  const id = process.env.CDEK_CLIENT_ID;
  const secret = process.env.CDEK_CLIENT_SECRET;
  if (!id || !secret) throw new Error("СДЭК не настроен: нет CDEK_CLIENT_ID / CDEK_CLIENT_SECRET");
  const res = await fetch(`${BASE()}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!res.ok || !data.access_token) throw new Error(`СДЭК: не удалось авторизоваться (HTTP ${res.status})`);
  token = { value: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return token.value;
}

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(BASE() + path, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as T & { errors?: { message: string }[]; requests?: { errors?: { message: string }[] }[] };
  if (!res.ok) {
    const msg = data.errors?.map((e) => e.message).join("; ") || data.requests?.[0]?.errors?.map((e) => e.message).join("; ");
    throw new Error(`СДЭК ${res.status}: ${msg || "ошибка"}`);
  }
  return data;
}

/** Сторож сайта: СДЭК пускает по ключам и отвечает */
export async function pingCdek() {
  await api<unknown>(`/location/cities?${new URLSearchParams({ country_codes: "RU", size: "1" })}`);
}

// ---------------- Города и пункты выдачи ----------------

export interface CdekCity {
  code: number;
  name: string; // «Краснодар, Краснодарский край»
}

/** Города СДЭК по началу названия. country — код страны (RU, BY, KZ…) */
export async function findCities(query: string, country = "RU"): Promise<CdekCity[]> {
  try {
    const q = new URLSearchParams({ name: query, country_code: country });
    const list = await api<Array<{ code: number; full_name: string }>>(`/location/suggest/cities?${q}`);
    return list.slice(0, 10).map((c) => ({ code: c.code, name: c.full_name.replace(/, Россия$/, "") }));
  } catch {
    // Старый способ поиска — на случай, если подсказки недоступны
    const q = new URLSearchParams({ city: query, country_codes: country, size: "10" });
    const list = await api<Array<{ code: number; city: string; region?: string }>>(`/location/cities?${q}`);
    return list.map((c) => ({ code: c.code, name: c.region ? `${c.city}, ${c.region}` : c.city }));
  }
}

export interface CdekPoint {
  code: string;
  name: string;
  address: string;
  workTime: string;
  postalCode: string | null;
  /** Координаты — для карты */
  lat: number | null;
  lon: number | null;
}

const pointsCache = new Map<number, { at: number; points: CdekPoint[] }>();

export async function getPickupPoints(cityCode: number): Promise<CdekPoint[]> {
  const hit = pointsCache.get(cityCode);
  if (hit && Date.now() - hit.at < 3600_000) return hit.points;
  const q = new URLSearchParams({ city_code: String(cityCode), type: "PVZ", is_handout: "true" });
  const list = await api<
    Array<{
      code: string;
      name: string;
      work_time?: string;
      location: { address_full?: string; address?: string; postal_code?: string; latitude?: number; longitude?: number };
    }>
  >(`/deliverypoints?${q}`);
  const points = list
    .map((p) => ({
      code: p.code,
      name: p.name,
      address: p.location.address ?? p.location.address_full ?? "",
      workTime: p.work_time ?? "",
      postalCode: p.location.postal_code ?? null,
      lat: typeof p.location.latitude === "number" ? p.location.latitude : null,
      lon: typeof p.location.longitude === "number" ? p.location.longitude : null,
    }))
    .sort((a, b) => a.address.localeCompare(b.address, "ru"));
  pointsCache.set(cityCode, { at: Date.now(), points });
  return points;
}

// ---------------- Расчёт доставки ----------------

export interface Parcel {
  weight: number; // г
  length: number; // см
  width: number;
  height: number;
}

/** Одна коробка на заказ: вес — сумма, длина и ширина — по самому крупному товару, высота — сумма. */
export function parcelFor(items: { weightGrams: number; lengthCm: number; widthCm: number; heightCm: number; quantity: number }[]): Parcel {
  let weight = 100; // упаковка
  let length = 1;
  let width = 1;
  let height = 0;
  for (const i of items) {
    weight += i.weightGrams * i.quantity;
    length = Math.max(length, i.lengthCm);
    width = Math.max(width, i.widthCm);
    height += i.heightCm * i.quantity;
  }
  return { weight, length, width, height: Math.max(1, Math.min(height, 150)) };
}

export interface CdekQuote {
  cost: number; // копейки: тариф + страховка — сколько доставка стоит магазину
  tariffCost?: number; // копейки: только тариф
  insurance?: number; // копейки: страховка по объявленной стоимости
  periodMin: number;
  periodMax: number;
}

/**
 * Цена доставки для покупателя: (тариф + страховка) + наценка в процентах, округляем до рубля вверх,
 * плюс фиксированная наценка в рублях (упаковка). cost — копейки.
 */
export function shippingPrice(cost: number, percent: number, fixedRub = 0) {
  const withPercent = Math.ceil((cost * (1 + Math.max(0, percent) / 100)) / 100) * 100;
  return withPercent + Math.max(0, fixedRub) * 100;
}

const quoteCache = new Map<string, { at: number; quote: CdekQuote }>();

/**
 * declared — объявленная стоимость посылки, копейки: при отправке СДЭК страхует товары на их цену
 * и берёт за это плату, поэтому страховку считаем сразу (услуга INSURANCE).
 */
export async function calculate(p: { fromCityCode: number; toCityCode: number; tariff: number; parcel: Parcel; declared?: number }): Promise<CdekQuote> {
  const key = JSON.stringify(p);
  const hit = quoteCache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.quote;
  const declaredRub = p.declared && p.declared > 0 ? Math.ceil(p.declared / 100) : 0;
  const data = await api<{ delivery_sum?: number; total_sum: number; period_min: number; period_max: number; services?: { code: string; sum: number }[] }>("/calculator/tariff", {
    method: "POST",
    body: {
      tariff_code: p.tariff,
      from_location: { code: p.fromCityCode },
      to_location: { code: p.toCityCode },
      packages: [p.parcel],
      ...(declaredRub ? { services: [{ code: "INSURANCE", parameter: String(declaredRub) }] } : {}),
    },
  });
  const insurance = Math.round((data.services ?? []).filter((x) => x.code === "INSURANCE").reduce((a, x) => a + (Number(x.sum) || 0), 0) * 100);
  const total = Math.ceil(data.total_sum * 100);
  const quote = {
    cost: Math.ceil(total / 100) * 100,
    tariffCost: data.delivery_sum != null ? Math.round(data.delivery_sum * 100) : total - insurance,
    insurance,
    periodMin: data.period_min,
    periodMax: data.period_max,
  };
  quoteCache.set(key, { at: Date.now(), quote });
  if (quoteCache.size > 2000) quoteCache.clear();
  return quote;
}

/**
 * Самый дешёвый тариф СДЭК для направления — когда основной тариф туда не работает (заказы за рубеж).
 * mode: 4 — склад-склад (пункт выдачи), 3 — склад-дверь (курьер); из клуба курьером: 2 — дверь-склад, 1 — дверь-дверь.
 */
export async function calculateBest(p: { fromCityCode: number; toCityCode: number; mode: 1 | 2 | 3 | 4; parcel: Parcel; declared?: number }): Promise<CdekQuote & { tariff: number }> {
  const key = "best:" + JSON.stringify(p);
  const hit = quoteCache.get(key) as { at: number; quote: CdekQuote & { tariff: number } } | undefined;
  if (hit && Date.now() - hit.at < 600_000) return hit.quote;
  const data = await api<{ tariff_codes?: Array<{ tariff_code: number; delivery_mode: number; delivery_sum: number; period_min: number; period_max: number }> }>(
    "/calculator/tarifflist",
    { method: "POST", body: { from_location: { code: p.fromCityCode }, to_location: { code: p.toCityCode }, packages: [p.parcel] } },
  );
  const best = (data.tariff_codes ?? []).filter((x) => x.delivery_mode === p.mode).sort((a, b) => a.delivery_sum - b.delivery_sum)[0];
  if (!best) throw new Error("СДЭК: нет тарифа для этого направления");
  // Список тарифов страховку не считает — пересчитываем выбранный тариф со страховкой
  const full = p.declared
    ? await calculate({ fromCityCode: p.fromCityCode, toCityCode: p.toCityCode, tariff: best.tariff_code, parcel: p.parcel, declared: p.declared }).catch(() => null)
    : null;
  const quote = full
    ? { ...full, tariff: best.tariff_code }
    : { cost: Math.ceil(best.delivery_sum) * 100, tariffCost: Math.ceil(best.delivery_sum) * 100, insurance: 0, periodMin: best.period_min, periodMax: best.period_max, tariff: best.tariff_code };
  quoteCache.set(key, { at: Date.now(), quote });
  return quote;
}

// ---------------- Отправления ----------------

export async function createShipment(p: {
  number: string;
  tariff: number;
  shipmentPoint: string;
  pvzCode?: string | null;
  toCityCode?: number | null;
  address?: string | null;
  /** tin — ИИН / ПИН получателя (Казахстан, Киргизия) */
  recipient: { name: string; email: string; phone: string; tin?: string | null };
  /** Комментарий для курьера/ПВЗ (заметка покупателя к адресу) */
  comment?: string | null;
  parcel: Parcel;
  items: { name: string; sku: string; price: number; weight: number; quantity: number; nameEn?: string | null; country?: string | null }[];
  /** Международное отправление: данные для таможни */
  international?: boolean;
  /** Забор курьером СДЭК с адреса (клуба) вместо сдачи в ПВЗ: тариф должен быть «от двери» */
  from?: { cityCode: number; address: string; contact: string; phone: string } | null;
}): Promise<string> {
  const body: Record<string, unknown> = {
    type: 1, // интернет-магазин
    number: p.number,
    tariff_code: p.tariff,
    ...(p.from
      ? { from_location: { code: p.from.cityCode, address: p.from.address.slice(0, 255) }, sender: { company: SELLER.name, name: p.from.contact.slice(0, 255), phones: [{ number: p.from.phone.replace(/[^\d+]/g, "") }] } }
      : { shipment_point: p.shipmentPoint, sender: { company: SELLER.name } }),
    recipient: {
      name: p.recipient.name,
      email: p.recipient.email,
      phones: [{ number: p.recipient.phone.replace(/[^\d+]/g, "") }],
      ...(p.recipient.tin ? { tin: p.recipient.tin } : {}),
    },
    packages: [
      {
        number: "1",
        ...p.parcel,
        items: p.items.map((i) => ({
          name: i.name.slice(0, 255),
          ware_key: i.sku.slice(0, 50),
          payment: { value: 0 }, // заказ оплачен онлайн
          cost: i.price / 100,
          weight: i.weight,
          amount: i.quantity,
          ...(i.nameEn ? { name_i18n: i.nameEn.slice(0, 255) } : {}),
          ...(i.country ? { country_code: i.country } : {}),
        })),
      },
    ],
  };
  if (p.comment) body.comment = p.comment.slice(0, 255);
  if (p.international) {
    // Для международного заказа СДЭК просит дату инвойса и грузоотправителя
    body.date_invoice = new Date().toISOString().slice(0, 10);
    body.shipper_name = SELLER.name;
    body.shipper_address = SELLER.actualAddress;
    body.seller = { name: SELLER.name, inn: SELLER.inn, address: SELLER.actualAddress };
  }
  if (p.pvzCode) body.delivery_point = p.pvzCode;
  else body.to_location = { code: p.toCityCode, address: p.address };
  const data = await api<{ entity?: { uuid: string } }>("/orders", { method: "POST", body });
  if (!data.entity?.uuid) throw new Error("СДЭК не вернул номер отправления");
  return data.entity.uuid;
}

/**
 * Заявка на курьера: СДЭК приедет за посылкой по адресу (клуб). date — ГГГГ-ММ-ДД.
 * Возвращает номер заявки.
 */
export async function createIntake(p: {
  orderUuid: string;
  date: string;
  from: { cityCode: number; address: string; contact: string; phone: string };
  weight: number;
  comment?: string;
}): Promise<string> {
  const data = await api<{ entity?: { uuid: string } }>("/intakes", {
    method: "POST",
    body: {
      order_uuid: p.orderUuid,
      intake_date: p.date,
      intake_time_from: "11:00",
      intake_time_to: "20:00",
      name: "Бильярдные товары",
      weight: p.weight,
      comment: (p.comment ?? "").slice(0, 255),
      need_call: false,
      sender: { company: SELLER.name, name: p.from.contact.slice(0, 255), phones: [{ number: p.from.phone.replace(/[^\d+]/g, "") }] },
      from_location: { code: p.from.cityCode, address: p.from.address.slice(0, 255) },
    },
  });
  if (!data.entity?.uuid) throw new Error("СДЭК не принял заявку на курьера");
  return data.entity.uuid;
}

// ---------------- Печать: накладные и штрихкоды ----------------

export type PrintKind = "waybill" | "barcode";
export type BarcodeFormat = "A4" | "A5" | "A6" | "A7";

/**
 * PDF из СДЭК: накладные (orders) или штрихкоды-наклейки (barcodes) сразу для нескольких отправлений.
 * СДЭК готовит файл несколько секунд — ждём до ~25 секунд.
 */
export async function printPdf(kind: PrintKind, orderUuids: string[], opts: { copies?: number; format?: BarcodeFormat } = {}): Promise<ArrayBuffer> {
  const path = kind === "waybill" ? "/print/orders" : "/print/barcodes";
  const body: Record<string, unknown> = { orders: orderUuids.slice(0, 100).map((order_uuid) => ({ order_uuid })), copy_count: Math.min(4, Math.max(1, opts.copies ?? (kind === "waybill" ? 2 : 1))) };
  if (kind === "barcode") body.format = opts.format ?? "A6";
  const created = await api<{ entity?: { uuid: string } }>(path, { method: "POST", body });
  const uuid = created.entity?.uuid;
  if (!uuid) throw new Error("СДЭК не принял запрос на печать");
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 700 : 1000));
    const st = await api<{ entity?: { url?: string; statuses?: { code: string }[] }; requests?: { state: string; errors?: { message: string }[] }[] }>(`${path}/${uuid}`);
    const failed = st.requests?.find((r) => r.state === "INVALID");
    if (failed) throw new Error(`СДЭК: ${failed.errors?.map((e) => e.message).join("; ") || "не удалось подготовить файл"}`);
    const codes = st.entity?.statuses?.map((s) => s.code) ?? [];
    if (codes.includes("INVALID") || codes.includes("REMOVED")) throw new Error("СДЭК не смог подготовить файл — проверьте, что отправления созданы");
    if (codes.includes("READY") || st.entity?.url) {
      const res = await fetch(`${BASE()}${path}/${uuid}.pdf`, { headers: { Authorization: `Bearer ${await getToken()}` }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`СДЭК: файл не скачался (HTTP ${res.status})`);
      return res.arrayBuffer();
    }
  }
  throw new Error("СДЭК долго готовит файл — попробуйте ещё раз через минуту");
}

export interface CdekOrderInfo {
  cdekNumber: string | null;
  status: string | null; // код последнего статуса
  statusName: string | null;
}

export async function getShipment(uuid: string): Promise<CdekOrderInfo> {
  const data = await api<{
    entity?: { cdek_number?: string; statuses?: { code: string; name: string; date_time: string }[] };
    requests?: { state: string; errors?: { message: string }[] }[];
  }>(`/orders/${encodeURIComponent(uuid)}`);
  const failed = data.requests?.find((r) => r.state === "INVALID");
  if (failed) throw new Error(`СДЭК отклонил отправление: ${failed.errors?.map((e) => e.message).join("; ") ?? ""}`);
  const statuses = [...(data.entity?.statuses ?? [])].sort((a, b) => +new Date(b.date_time) - +new Date(a.date_time));
  return { cdekNumber: data.entity?.cdek_number ?? null, status: statuses[0]?.code ?? null, statusName: statuses[0]?.name ?? null };
}

/** Статусы, после которых посылка уже у СДЭК (заказ — «В пути»). */
export const CDEK_IN_TRANSIT = new Set([
  "RECEIVED_AT_SHIPMENT_WAREHOUSE",
  "READY_TO_SHIP_AT_SENDING_OFFICE",
  "READY_FOR_SHIPMENT_IN_TRANSIT_CITY",
  "READY_FOR_SHIPMENT_IN_SENDER_CITY",
  "RETURNED_TO_SENDER_CITY_WAREHOUSE",
  "TAKEN_BY_TRANSPORTER_FROM_SENDER_CITY",
  "SENT_TO_TRANSIT_CITY",
  "ACCEPTED_IN_TRANSIT_CITY",
  "ACCEPTED_AT_TRANSIT_WAREHOUSE",
  "TAKEN_BY_TRANSPORTER_FROM_TRANSIT_CITY",
  "SENT_TO_RECIPIENT_CITY",
  "ACCEPTED_IN_RECIPIENT_CITY",
  "ACCEPTED_AT_RECIPIENT_CITY_WAREHOUSE",
  "ACCEPTED_AT_PICK_UP_POINT",
  "TAKEN_BY_COURIER",
]);

/** Трек Почты России: международный RA123456789RU или внутренний из 14 цифр */
export const isPochtaTrack = (track: string) => /^[A-Z]{2}\d{9}[A-Z]{2}$/i.test(track.trim()) || /^\d{14}$/.test(track.trim());

/** Ссылка на отслеживание: СДЭК или Почта России (заказы за рубеж, которые отправляем почтой) */
export const trackUrl = (track: string) =>
  isPochtaTrack(track)
    ? `https://www.pochta.ru/tracking?barcode=${encodeURIComponent(track.trim().toUpperCase())}`
    : `https://www.cdek.ru/ru/tracking/?order_id=${encodeURIComponent(track)}`;
