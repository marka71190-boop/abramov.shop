/**
 * «Клуб под ключ»: геометрия зала и автоматическая расстановка столов.
 * Общий для сервера и браузера. Все размеры — в миллиметрах.
 *
 * Правила расстановки:
 *   • от борта стола до стены, колонны или служебной зоны — не меньше wall (по умолчанию 1,5 м — длина кия);
 *   • между бортами соседних столов — не меньше table (зона удара общая: игроки за соседними столами
 *     редко бьют одновременно с одной стороны, поэтому меньше двух длин кия);
 *   • диваны со столиком для гостей стола — за зоной удара: от борта любого стола не ближе wall, как стена;
 *   • VIP-зал — отдельная комната со своими столами; столы общего зала держат от его стен отступ wall.
 */

export interface Pt {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type ZoneKind = "BAR" | "ENTRANCE" | "LOUNGE" | "OTHER" | "VIP" | "WC" | "HOOKAH" | "DARTS" | "RESTROOM";
export interface Zone extends Rect {
  id: string;
  kind: ZoneKind;
  /** Зону поставила программа (VIP-зал и всё, что в нём): при новой расстановке она пересоздаётся */
  auto?: boolean;
  /** Дверь VIP-зала или туалета: на какой стене (0 — сверху, 1 — справа, 2 — снизу, 3 — слева) */
  door?: 0 | 1 | 2 | 3;
  /** Туалет: сколько унитазов (кабинок) */
  units?: number;
}
export interface Column extends Rect {
  id: string;
}
export interface Plan {
  points: Pt[];
  columns: Column[];
  zones: Zone[];
  ceiling: number;
}

export type TableKind = "RB12" | "RB11" | "RB10" | "POOL9" | "POOL8" | "SNOOKER12";
export interface TableModel {
  id: string;
  kind: TableKind;
  name: string;
  length: number; // габарит по длине, мм
  width: number; // габарит по ширине, мм
  price: number; // копейки; 0 — цена по запросу
  cloth: string; // цвет сукна для 3D
  frame: string; // цвет корпуса
  note: string;
  active: boolean;
}
export interface Placed {
  id: string;
  modelId: string;
  x: number; // центр
  y: number;
  rot: 0 | 90; // 0 — длинной стороной вдоль X
  /** Гостевые места у стола: диван(ы) и столик. 0 или нет — без мест */
  seats?: number;
  /** С какой стороны стола диваны: 0 — сверху, 1 — справа, 2 — снизу, 3 — слева (на плане) */
  seatSide?: 0 | 1 | 2 | 3;
  /** Стол стоит в VIP-зале */
  vip?: boolean;
}
export interface Gaps {
  wall: number;
  table: number;
}

export const ZONE_KIND: Record<ZoneKind, { label: string; color: string; w: number; h: number }> = {
  BAR: { label: "Бар", color: "#b88a3e", w: 5000, h: 2500 },
  ENTRANCE: { label: "Вход", color: "#5b8bd9", w: 2000, h: 2000 },
  LOUNGE: { label: "Зона отдыха", color: "#7a9a5b", w: 4000, h: 3000 },
  OTHER: { label: "Служебная зона", color: "#8a8a92", w: 3000, h: 2000 },
  VIP: { label: "VIP-зал", color: "#dcbf83", w: 8000, h: 8000 },
  WC: { label: "Санузел", color: "#6f9fb8", w: 1500, h: 2200 },
  HOOKAH: { label: "Кальянная", color: "#a46bb8", w: 2000, h: 2500 },
  DARTS: { label: "Дартс", color: "#c0574f", w: 3500, h: 1600 },
  RESTROOM: { label: "Туалет", color: "#5f8fb0", w: 3000, h: 2800 },
};

/** Название зоны; у туалета — с числом унитазов: «Туалет · 3 унитаза» */
export function zoneLabel(z: Pick<Zone, "kind" | "units">) {
  const base = ZONE_KIND[z.kind].label;
  if (z.kind !== "RESTROOM" || !z.units) return base;
  const n = z.units;
  const word = n % 10 === 1 && n % 100 !== 11 ? "унитаз" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "унитаза" : "унитазов";
  return `${base} · ${n} ${word}`;
}

/** Площадь зоны, м² — с одним знаком после запятой: «12,5» */
export const zoneM2 = (z: Pick<Rect, "w" | "h">) => (Math.round((z.w * z.h) / 1e5) / 10).toLocaleString("ru-RU");

/**
 * Площади зон для списка: каждая зона, внутри VIP-зала и зоны отдыха — с отступом (они входят в площадь «родителя»),
 * и сколько остаётся под столы: площадь зала минус зоны верхнего уровня и колонны. м² × 10 — целые, чтобы не копить ошибку.
 */
export function zoneAreas(plan: Pick<Plan, "points" | "zones" | "columns">) {
  const contains = (o: Rect, z: Rect) => o !== z && o.x <= z.x && o.y <= z.y && o.x + o.w >= z.x + z.w && o.y + o.h >= z.y + z.h;
  const rows = plan.zones.map((z) => {
    const parents = plan.zones.filter((o) => contains(o, z)).length;
    return { id: z.id, kind: z.kind, label: zoneLabel(z), m2: zoneM2(z), level: parents, area: z.w * z.h };
  });
  const occupied = rows.filter((r) => r.level === 0).reduce((a, r) => a + r.area, 0) + plan.columns.reduce((a, c) => a + c.w * c.h, 0);
  const total = polygonArea(plan.points);
  return { rows, total, free: Math.max(0, total - occupied) };
}

/** Игровое поле и габариты типовых столов (габарит — по внешнему краю бортов) */
export const TABLE_KINDS: Record<TableKind, { label: string; field: string; length: number; width: number; cloth: string; pockets: "narrow" | "wide" }> = {
  RB12: { label: "Русский бильярд 12 футов", field: "3550 × 1775 мм", length: 3830, width: 2060, cloth: "#1f6b45", pockets: "narrow" },
  RB11: { label: "Русский бильярд 11 футов", field: "3200 × 1600 мм", length: 3480, width: 1880, cloth: "#1f6b45", pockets: "narrow" },
  RB10: { label: "Русский бильярд 10 футов", field: "2840 × 1420 мм", length: 3120, width: 1700, cloth: "#1f6b45", pockets: "narrow" },
  POOL9: { label: "Пул 9 футов", field: "2540 × 1270 мм", length: 2810, width: 1550, cloth: "#2a5c9a", pockets: "wide" },
  POOL8: { label: "Пул 8 футов", field: "2240 × 1120 мм", length: 2510, width: 1400, cloth: "#2a5c9a", pockets: "wide" },
  SNOOKER12: { label: "Снукер 12 футов", field: "3569 × 1778 мм", length: 3820, width: 2030, cloth: "#2c7a3f", pockets: "narrow" },
};

/** Между столами — не меньше 1,8 м: так решил магазин, клиент может выбрать и больше */
export const TABLE_GAP_MIN = 1800;
export const DEFAULT_GAPS: Gaps = { wall: 1500, table: TABLE_GAP_MIN };

// ---------------- Геометрия

export function polygonArea(p: Pt[]) {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

export function bbox(p: Pt[]): Rect {
  const xs = p.map((q) => q.x);
  const ys = p.map((q) => q.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function pointInPolygon(pt: Pt, poly: Pt[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Пересекает ли отрезок внутренность прямоугольника (Лианг — Барски) */
function segmentHitsRect(a: Pt, b: Pt, r: Rect) {
  const eps = 0.5;
  const x0 = r.x + eps;
  const y0 = r.y + eps;
  const x1 = r.x + r.w - eps;
  const y1 = r.y + r.h - eps;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return clip(-dx, a.x - x0) && clip(dx, x1 - a.x) && clip(-dy, a.y - y0) && clip(dy, y1 - a.y) && t0 < t1;
}

/** Прямоугольник целиком внутри многоугольника (подходит и для невыпуклых залов) */
export function rectInPolygon(r: Rect, poly: Pt[]) {
  const corners = [
    { x: r.x + 1, y: r.y + 1 },
    { x: r.x + r.w - 1, y: r.y + 1 },
    { x: r.x + r.w - 1, y: r.y + r.h - 1 },
    { x: r.x + 1, y: r.y + r.h - 1 },
  ];
  if (!corners.every((c) => pointInPolygon(c, poly))) return false;
  for (let i = 0; i < poly.length; i++) if (segmentHitsRect(poly[i], poly[(i + 1) % poly.length], r)) return false;
  return true;
}

/** Расстояние между прямоугольниками (0 — касаются или пересекаются) */
export function rectDist(a: Rect, b: Rect) {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
  return Math.hypot(dx, dy);
}
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const expand = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });

/** Габарит поставленного стола */
export function footprint(t: Pick<Placed, "x" | "y" | "rot">, m: Pick<TableModel, "length" | "width">): Rect {
  const w = t.rot === 0 ? m.length : m.width;
  const h = t.rot === 0 ? m.width : m.length;
  return { x: t.x - w / 2, y: t.y - h / 2, w, h };
}

export type Problem = "wall" | "table" | "obstacle" | "seat" | null;

const inside = (a: Rect, b: Rect) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;

/**
 * Почему стол стоит неправильно (null — всё хорошо).
 * seats — диваны гостей других столов: стол держит от них отступ wall, как от стены.
 * vip — стол стоит в VIP-зале: должен быть внутри его стен с отступом wall; остальные держат отступ от стен VIP.
 */
export function tableProblem(r: Rect, plan: Plan, others: Rect[], gaps: Gaps, box?: Rect, seats: Rect[] = [], vip = false): Problem {
  // Сначала дешёвые проверки, многоугольник — в конце
  const z = expand(r, gaps.wall);
  if (box && (z.x < box.x || z.y < box.y || z.x + z.w > box.x + box.w || z.y + z.h > box.y + box.h)) return "wall";
  for (const o of others) if (rectDist(r, o) < gaps.table) return "table";
  for (const o of seats) if (overlaps(r, o) || rectDist(r, o) < gaps.wall - 1) return "obstacle";
  for (const o of plan.columns) if (overlaps(r, o) || rectDist(r, o) < gaps.wall) return "obstacle";
  let inVip = false;
  for (const o of plan.zones) {
    if (o.kind === "VIP") {
      if (vip && inside(z, o)) inVip = true;
      else if (overlaps(r, o) || rectDist(r, o) < gaps.wall) return "obstacle";
      continue;
    }
    if (overlaps(r, o) || rectDist(r, o) < gaps.wall) return "obstacle";
  }
  if (vip && !inVip) return "wall";
  if (!rectInPolygon(r, plan.points)) return "wall";
  if (!rectInPolygon(z, plan.points)) return "wall";
  return null;
}

export const PROBLEM_TEXT: Record<Exclude<Problem, null>, string> = {
  wall: "мало места до стены",
  table: "слишком близко к другому столу",
  obstacle: "мешает колонна, зона или диваны",
  seat: "диванам для гостей не хватает места",
};

// ---------------- Места для гостей: диваны и столик у стола

const SOFA_D = 850; // глубина дивана, мм
const COFFEE_D = 550; // столик
const SEAT_PER = 650; // мм дивана на одного гостя

/**
 * Габарит группы мест: len — вдоль стороны стола, depth — от стола.
 * До 4 гостей — диван и столик перед ним, больше — два дивана друг напротив друга со столиком между ними.
 */
export function seatSize(n: number) {
  const k = Math.max(2, Math.min(12, Math.round(n)));
  const row = k <= 4 ? k : Math.ceil(k / 2);
  const len = Math.max(1600, row * SEAT_PER + 300);
  const depth = k <= 4 ? SOFA_D + 200 + COFFEE_D : SOFA_D * 2 + 300 * 2 + COFFEE_D;
  return { len, depth, sofas: k <= 4 ? 1 : 2, sofaDepth: SOFA_D, coffeeDepth: COFFEE_D };
}

/** Где стоят диваны стола: прямоугольник группы — за зоной удара, через wall от борта */
export function seatRect(t: Pick<Placed, "x" | "y" | "rot" | "seats" | "seatSide">, m: Pick<TableModel, "length" | "width">, gaps: Pick<Gaps, "wall">): Rect | null {
  if (!t.seats || t.seats < 2) return null;
  const r = footprint(t, m);
  const { len, depth } = seatSize(t.seats);
  const side = t.seatSide ?? (t.rot === 0 ? 2 : 1);
  const c = gaps.wall;
  if (side === 0) return { x: t.x - len / 2, y: r.y - c - depth, w: len, h: depth };
  if (side === 2) return { x: t.x - len / 2, y: r.y + r.h + c, w: len, h: depth };
  if (side === 1) return { x: r.x + r.w + c, y: t.y - len / 2, w: depth, h: len };
  return { x: r.x - c - depth, y: t.y - len / 2, w: depth, h: len };
}

/** Нельзя поставить диваны здесь: вне зала, на колонне, зоне, чужих диванах или в зоне удара столов */
export function seatProblem(s: Rect, plan: Plan, tableRects: Rect[], otherSeats: Rect[], gaps: Gaps, vip = false): boolean {
  for (const o of otherSeats) if (overlaps(s, o)) return true;
  for (const o of tableRects) if (overlaps(s, o) || rectDist(s, o) < gaps.wall - 1) return true;
  for (const o of plan.columns) if (overlaps(s, o)) return true;
  let inVip = false;
  for (const z of plan.zones) {
    if (z.kind === "VIP") {
      if (vip && inside(s, z)) inVip = true;
      else if (overlaps(s, z)) return true;
      continue;
    }
    if (overlaps(s, z)) return true;
  }
  if (vip && !inVip) return true;
  return !rectInPolygon(s, plan.points);
}

/** Стороны, с которых пробуем поставить диваны: сначала длинные стороны стола */
const sidesFor = (rot: 0 | 90): (0 | 1 | 2 | 3)[] => (rot === 0 ? [2, 0, 1, 3] : [1, 3, 2, 0]);

/** Подобрать сторону для диванов стола; null — места нет ни с одной стороны */
export function fitSeat(t: Placed, m: TableModel, plan: Plan, tableRects: Rect[], seatRects: Rect[], gaps: Gaps): { side: 0 | 1 | 2 | 3; rect: Rect } | null {
  const sides = [t.seatSide, ...sidesFor(t.rot)].filter((x, i, a): x is 0 | 1 | 2 | 3 => x != null && a.indexOf(x) === i);
  for (const side of sides) {
    const rect = seatRect({ ...t, seatSide: side }, m, gaps);
    if (rect && !seatProblem(rect, plan, tableRects, seatRects, gaps, !!t.vip)) return { side, rect };
  }
  return null;
}

export function checkLayout(plan: Plan, tables: Placed[], models: TableModel[], gaps: Gaps) {
  const rects = tables.map((t) => {
    const m = models.find((x) => x.id === t.modelId);
    return m ? footprint(t, m) : null;
  });
  const seats = tables.map((t) => {
    const m = models.find((x) => x.id === t.modelId);
    return m ? seatRect(t, m, gaps) : null;
  });
  const but = <T,>(list: (T | null)[], i: number) => list.filter((x, j): x is T => !!x && j !== i);
  return tables.map((t, i): Problem => {
    const r = rects[i];
    if (!r) return "wall";
    const p = tableProblem(r, plan, but(rects, i), gaps, undefined, but(seats, i), !!t.vip);
    if (p) return p;
    const s = seats[i];
    if (s && seatProblem(s, plan, but(rects, i), but(seats, i), gaps, !!t.vip)) return "seat";
    return null;
  });
}

// ---------------- Автоматическая расстановка

export interface Want {
  modelId: string;
  count: number | "max";
}

/** Что ещё учесть при расстановке: гостей у каждого стола и уже стоящие столы (VIP-зал) */
export interface LayoutOpts {
  seats?: number;
  fixed?: Placed[];
  /** Только этот поворот столов — «вдоль зала» (alongRot). Не задан — пробуем оба */
  rot?: 0 | 90;
}

/** Поворот «вдоль зала»: длинной стороной стола — вдоль длинной стороны зала (по габариту контура) */
export function alongRot(plan: Pick<Plan, "points">): 0 | 90 {
  const b = bbox(plan.points);
  return b.w >= b.h ? 0 : 90;
}
const rots = (opts: LayoutOpts): (0 | 90)[] => (opts.rot != null ? [opts.rot] : [0, 90]);

interface Strategy {
  rot: 0 | 90;
  cols: boolean; // обход по колонкам, а не по строкам
  flipX: boolean;
  flipY: boolean;
}

const STEP = 100;

/** Общее для обоих способов: стоящие столы и их диваны, попытка поставить стол вместе с диванами */
function board(plan: Plan, models: TableModel[], gaps: Gaps, opts: LayoutOpts) {
  const rects: Rect[] = [];
  const seats: Rect[] = [];
  for (const f of opts.fixed ?? []) {
    const m = models.find((x) => x.id === f.modelId);
    if (!m) continue;
    rects.push(footprint(f, m));
    const s = seatRect(f, m, gaps);
    if (s) seats.push(s);
  }
  const n = opts.seats && opts.seats >= 2 ? opts.seats : 0;
  /** Поставить стол (и его диваны), если можно; вернуть стол или null */
  const tryPut = (m: TableModel, x: number, y: number, rot: 0 | 90, box: Rect, extraRects: Rect[] = [], extraSeats: Rect[] = []): { t: Placed; r: Rect; s: Rect | null } | null => {
    const t: Placed = { id: "", modelId: m.id, x, y, rot };
    const r = footprint(t, m);
    const allRects = extraRects.length ? [...rects, ...extraRects] : rects;
    const allSeats = extraSeats.length ? [...seats, ...extraSeats] : seats;
    if (tableProblem(r, plan, allRects, gaps, box, allSeats)) return null;
    if (!n) return { t, r, s: null };
    const fit = fitSeat({ ...t, seats: n }, m, plan, [...allRects, r], allSeats, gaps);
    if (!fit) return null;
    return { t: { ...t, seats: n, seatSide: fit.side }, r, s: fit.rect };
  };
  return { rects, seats, tryPut, n };
}

function greedy(plan: Plan, want: Want[], models: TableModel[], gaps: Gaps, s: Strategy, opts: LayoutOpts = {}) {
  const box = bbox(plan.points);
  const placed: Placed[] = [];
  const b = board(plan, models, gaps, opts);
  const left = new Map(want.map((w) => [w.modelId, w.count === "max" ? Infinity : w.count]));
  // Сначала точные количества, потом «сколько влезет»; внутри — большие столы первыми
  const order = [...want].sort((a, b2) => {
    const ma = models.find((m) => m.id === a.modelId)!;
    const mb = models.find((m) => m.id === b2.modelId)!;
    return (a.count === "max" ? 1 : 0) - (b2.count === "max" ? 1 : 0) || mb.length * mb.width - ma.length * ma.width;
  });
  const xs: number[] = [];
  const ys: number[] = [];
  for (let x = box.x; x <= box.x + box.w; x += STEP) xs.push(x);
  for (let y = box.y; y <= box.y + box.h; y += STEP) ys.push(y);
  if (s.flipX) xs.reverse();
  if (s.flipY) ys.reverse();
  const outer = s.cols ? xs : ys;
  const inner = s.cols ? ys : xs;
  let id = 0;
  for (const w of order) {
    const m = models.find((x) => x.id === w.modelId);
    if (!m) continue;
    for (const a of outer) {
      if ((left.get(w.modelId) ?? 0) <= 0) break;
      for (const c of inner) {
        if ((left.get(w.modelId) ?? 0) <= 0) break;
        const got = b.tryPut(m, s.cols ? a : c, s.cols ? c : a, s.rot, box);
        if (!got) continue;
        placed.push({ ...got.t, id: `t${++id}` });
        b.rects.push(got.r);
        if (got.s) b.seats.push(got.s);
        left.set(w.modelId, (left.get(w.modelId) ?? 0) - 1);
      }
    }
  }
  return placed;
}

/**
 * Расстановка «сеткой»: столы одного типа стоят рядами с одинаковым шагом — так выглядят настоящие клубы.
 * Подбираем сдвиг сетки, при котором влезает больше всего столов. С диванами шаг между рядами больше:
 * зона удара, диваны, ещё одна зона удара.
 */
function lattice(plan: Plan, want: Want[], models: TableModel[], gaps: Gaps, rot: 0 | 90, opts: LayoutOpts = {}) {
  const box = bbox(plan.points);
  const placed: Placed[] = [];
  const b = board(plan, models, gaps, opts);
  // Сначала точные количества, потом «сколько влезет»; внутри — крупные первыми
  const area = (w: Want) => {
    const m = models.find((x) => x.id === w.modelId);
    return m ? m.length * m.width : 0;
  };
  const order = [...want].sort((a, c) => (a.count === "max" ? 1 : 0) - (c.count === "max" ? 1 : 0) || area(c) - area(a));
  const seatGap = b.n ? 2 * gaps.wall + seatSize(b.n).depth : 0;
  let id = 0;
  for (const w of order) {
    const m = models.find((x) => x.id === w.modelId);
    if (!m) continue;
    const need = w.count === "max" ? Infinity : w.count;
    const tw = rot === 0 ? m.length : m.width;
    const th = rot === 0 ? m.width : m.length;
    // Диваны стоят у длинной стороны: между рядами (rot 0) или между колонками (rot 90)
    const px = tw + Math.max(gaps.table, rot === 90 ? seatGap : 0);
    const py = th + Math.max(gaps.table, rot === 0 ? seatGap : 0);
    let best: { t: Placed; r: Rect; s: Rect | null }[] = [];
    for (let ox = 0; ox < px; ox += STEP)
      for (let oy = 0; oy < py; oy += STEP) {
        const got: { t: Placed; r: Rect; s: Rect | null }[] = [];
        for (let y = box.y + oy + th / 2; y <= box.y + box.h; y += py) {
          for (let x = box.x + ox + tw / 2; x <= box.x + box.w; x += px) {
            if (got.length >= need) break;
            const one = b.tryPut(
              m,
              x,
              y,
              rot,
              box,
              got.map((g) => g.r),
              got.map((g) => g.s).filter((q): q is Rect => !!q),
            );
            if (one) got.push(one);
          }
          if (got.length >= need) break;
        }
        if (got.length > best.length) {
          best = got;
          if (best.length >= need) break;
        }
      }
    for (const g of best) {
      placed.push({ ...g.t, id: `t${++id}` });
      b.rects.push(g.r);
      if (g.s) b.seats.push(g.s);
    }
  }
  return placed;
}

/** Сдвинуть расстановку к центру свободного места — так красивее и ровнее проходы (столы VIP не трогаем) */
function centerLayout(plan: Plan, tables: Placed[], models: TableModel[], gaps: Gaps, fixed: Placed[] = []) {
  if (!tables.length) return tables;
  const ok = (dx: number, dy: number) => {
    const moved = tables.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy }));
    return checkLayout(plan, [...fixed, ...moved], models, gaps).every((p) => !p);
  };
  const reach = (sx: number, sy: number) => {
    let hi = 0;
    for (let d = STEP; d <= 20000; d += STEP) {
      if (!ok(sx * d, sy * d)) break;
      hi = d;
    }
    return hi;
  };
  const dx = Math.round((reach(1, 0) - reach(-1, 0)) / 2 / 50) * 50;
  const dy = Math.round((reach(0, 1) - reach(0, -1)) / 2 / 50) * 50;
  if (ok(dx, dy)) return tables.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy }));
  if (ok(dx, 0)) return tables.map((t) => ({ ...t, x: t.x + dx }));
  if (ok(0, dy)) return tables.map((t) => ({ ...t, y: t.y + dy }));
  return tables;
}

/** Быстрая оценка: сколько столов войдёт (один проход) — для выбора места под VIP-зал */
export function quickCount(plan: Plan, want: Want[], models: TableModel[], gaps: Gaps, opts: LayoutOpts = {}) {
  return Math.max(...rots(opts).map((rot) => greedy(plan, want, models, gaps, { rot, cols: false, flipX: false, flipY: false }, opts).length));
}

/** Несколько вариантов расстановки — лучшие сверху, без повторов по количеству и ориентации */
export function autoLayouts(plan: Plan, want: Want[], models: TableModel[], gaps: Gaps, limit = 3, opts: LayoutOpts = {}) {
  if (plan.points.length < 3 || !want.length) return [];
  const results: { tables: Placed[]; rot: 0 | 90; score: number }[] = [];
  const score = (tables: Placed[], bonus = 0) =>
    tables.reduce((a, t) => {
      const m = models.find((x) => x.id === t.modelId)!;
      return a + 1_000_000 + (m.length * m.width) / 1000;
    }, 0) + bonus;
  // Ровная сетка — предпочтительнее при том же числе столов
  for (const rot of rots(opts)) {
    const tables = lattice(plan, want, models, gaps, rot, opts);
    results.push({ tables, rot, score: score(tables, 500) });
  }
  for (const rot of rots(opts))
    for (const cols of [false, true])
      for (const flipX of [false, true])
        for (const flipY of [false, true]) {
          const tables = greedy(plan, want, models, gaps, { rot, cols, flipX, flipY }, opts);
          // Больше столов — лучше; при равенстве — больше крупных столов
          results.push({ tables, rot, score: score(tables) });
        }
  results.sort((a, b) => b.score - a.score);
  const out: { tables: Placed[]; count: number; rot: 0 | 90 }[] = [];
  for (const r of results) {
    if (out.length >= limit) break;
    const key = `${r.tables.length}-${r.rot}`;
    if (out.some((o) => `${o.count}-${o.rot}` === key)) continue;
    out.push({ tables: centerLayout(plan, r.tables, models, gaps, opts.fixed), count: r.tables.length, rot: r.rot });
  }
  return out;
}

/** Найти свободное место для ещё одного стола (seats — сразу с диванами для гостей) */
export function findSpot(plan: Plan, tables: Placed[], model: TableModel, models: TableModel[], gaps: Gaps, seats = 0): Placed | null {
  const box = bbox(plan.points);
  const b = board(plan, models, gaps, { seats, fixed: tables });
  // Сначала — вдоль зала, и только если так места нет — поперёк
  const along = alongRot(plan);
  for (const rot of [along, along === 0 ? 90 : 0] as const)
    for (let y = box.y; y <= box.y + box.h; y += STEP)
      for (let x = box.x; x <= box.x + box.w; x += STEP) {
        const got = b.tryPut(model, x, y, rot, box);
        if (got) return { ...got.t, id: `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}` };
      }
  return null;
}

// ---------------- Шаблоны зала

export const rectRoom = (L: number, W: number): Pt[] => [
  { x: 0, y: 0 },
  { x: L, y: 0 },
  { x: L, y: W },
  { x: 0, y: W },
];

/** Г-образный зал: общий габарит L × W, вырезан угол a × b справа снизу */
export const lRoom = (L: number, W: number, a: number, b: number): Pt[] => [
  { x: 0, y: 0 },
  { x: L, y: 0 },
  { x: L, y: W - b },
  { x: L - a, y: W - b },
  { x: L - a, y: W },
  { x: 0, y: W },
];

/** Проверка плана, пришедшего из браузера */
export function sanePlan(raw: unknown): Plan | null {
  const p = raw as Partial<Plan> | null;
  if (!p || !Array.isArray(p.points) || p.points.length < 3 || p.points.length > 200) return null;
  const num = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  const pts = p.points.filter((q) => num(q?.x, -1e6, 1e6) && num(q?.y, -1e6, 1e6)).map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) }));
  if (pts.length !== p.points.length) return null;
  const rect = <T extends Rect>(r: T) => num(r?.x, -1e6, 1e6) && num(r?.y, -1e6, 1e6) && num(r?.w, 100, 1e5) && num(r?.h, 100, 1e5);
  const columns = (Array.isArray(p.columns) ? p.columns : []).filter(rect).slice(0, 100).map((c, i) => ({ id: `c${i}`, x: c.x, y: c.y, w: c.w, h: c.h }));
  const zones = (Array.isArray(p.zones) ? p.zones : [])
    .filter((z) => rect(z) && z.kind in ZONE_KIND)
    .slice(0, 50)
    .map((z, i) => ({
      id: `z${i}`,
      kind: z.kind,
      x: z.x,
      y: z.y,
      w: z.w,
      h: z.h,
      ...(z.auto === true ? { auto: true } : {}),
      ...(z.door === 0 || z.door === 1 || z.door === 2 || z.door === 3 ? { door: z.door } : {}),
      ...(typeof z.units === "number" && Number.isFinite(z.units) ? { units: Math.max(1, Math.min(20, Math.round(z.units))) } : {}),
    }));
  return { points: pts, columns, zones, ceiling: num(p.ceiling, 2000, 10000) ? Math.round(p.ceiling!) : 3000 };
}
