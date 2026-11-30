/**
 * «Клуб под ключ»: VIP-зал. Общий для сервера и браузера, размеры — мм.
 *
 * VIP-зал — отдельная комната: свои столы (с диванами для гостей), по желанию санузел и зона отдыха,
 * а в зоне отдыха — кальянная и дартс. Программа собирает комнату по нормам (зона удара от стен и зон —
 * как в общем зале), примеряет её к углам зала в разных поворотах и берёт место, где в общем зале
 * остаётся больше столов.
 */
import {
  alongRot,
  bbox,
  expand,
  footprint,
  quickCount,
  rectDist,
  rectInPolygon,
  seatRect,
  seatSize,
  type Gaps,
  type Placed,
  type Plan,
  type Rect,
  type TableModel,
  type Want,
  type Zone,
} from "@/lib/turnkey-geom";

export interface VipOpts {
  enabled: boolean;
  modelId: string;
  tables: number; // 1–3
  wc: boolean;
  lounge: boolean;
  hookah: boolean; // только вместе с зоной отдыха
  darts: boolean; // только вместе с зоной отдыха
  area?: number; // желаемая площадь VIP-зала, м² (0 — минимальная)
}

export const VIP_DEFAULT: VipOpts = { enabled: false, modelId: "", tables: 1, wc: true, lounge: true, hookah: false, darts: false };

/** Размеры помещений VIP, мм: санузел, зона отдыха (диван, кресла, столик), кальянная, дартс (бросок 2,37 м + мишень) */
export const VIP_SIZES = { wc: { w: 1500, h: 2200 }, lounge: { w: 3000, h: 2500 }, hookah: { w: 2000, h: 2500 }, darts: { w: 3500, h: 1600 } };

interface Local {
  w: number;
  h: number;
  zones: Omit<Zone, "id">[];
  tables: Omit<Placed, "id">[];
}

/** Собрать VIP-зал в своих координатах: столы в ряд вдоль X, диваны над ними, ниже — полоса санузла и зоны отдыха */
export function buildVip(o: VipOpts, m: TableModel, gaps: Gaps, seats: number): Local {
  const n = Math.max(1, Math.min(3, Math.round(o.tables)));
  const wall = gaps.wall;
  const seat = seats >= 2 ? seatSize(seats) : null;
  const playW = n * m.length + (n - 1) * gaps.table + 2 * wall;
  const topY = seat ? seat.depth : 0; // диваны вдоль верхней стены
  let playH = topY + wall + m.width + wall;

  // Полоса помещений под столами: санузел, зона отдыха (с кальянной и дартсом внутри)
  const strip: { kind: Zone["kind"]; w: number; h: number; inner?: { kind: Zone["kind"]; w: number; h: number }[] }[] = [];
  if (o.wc) strip.push({ kind: "WC", ...VIP_SIZES.wc });
  if (o.lounge) {
    const inner = [o.hookah ? { kind: "HOOKAH" as const, ...VIP_SIZES.hookah } : null, o.darts ? { kind: "DARTS" as const, ...VIP_SIZES.darts } : null].filter((x): x is NonNullable<typeof x> => !!x);
    strip.push({ kind: "LOUNGE", w: VIP_SIZES.lounge.w + inner.reduce((a, x) => a + x.w, 0), h: VIP_SIZES.lounge.h, inner });
  }
  const stripW = strip.reduce((a, x) => a + x.w, 0);
  const stripH = strip.length ? Math.max(...strip.map((x) => x.h)) : 0;
  let w = Math.max(playW, stripW);
  let h = playH + stripH;
  // Площадь задана больше минимальной — растягиваем зал (по сторонам пропорционально)
  const target = (o.area ?? 0) * 1e6;
  if (target > w * h) {
    const f = Math.sqrt(target / (w * h));
    const W = Math.ceil((w * f) / 100) * 100;
    const H = Math.ceil(target / W / 100) * 100;
    playH = H - stripH;
    w = W;
    h = H;
  }

  const zones: Omit<Zone, "id">[] = [{ kind: "VIP", x: 0, y: 0, w, h, auto: true }];
  let x = 0;
  for (const it of strip) {
    zones.push({ kind: it.kind, x, y: playH, w: it.w, h: it.h, auto: true });
    // Внутри зоны отдыха: сначала диваны (базовая часть), правее — кальянная и дартс
    let ix = x + VIP_SIZES.lounge.w;
    for (const sub of it.inner ?? []) {
      zones.push({ kind: sub.kind, x: ix, y: playH + (it.h - sub.h), w: sub.w, h: sub.h, auto: true });
      ix += sub.w;
    }
    x += it.w;
  }
  const x0 = (w - playW) / 2 + wall;
  const tables: Omit<Placed, "id">[] = Array.from({ length: n }, (_, i) => ({
    modelId: m.id,
    x: x0 + i * (m.length + gaps.table) + m.length / 2,
    y: topY + wall + m.width / 2,
    rot: 0 as const,
    vip: true,
    ...(seat ? { seats, seatSide: 0 as const } : {}),
  }));
  return { w, h, zones, tables };
}

/** Минимальная площадь VIP-зала (м²) для выбранных столов и помещений */
export function vipMinArea(o: VipOpts, m: TableModel, gaps: Gaps, seats: number): number {
  const l = buildVip({ ...o, area: 0 }, m, gaps, seats);
  return Math.ceil((l.w * l.h) / 1e6);
}

type Side = 0 | 1 | 2 | 3;
/** Повернуть/отразить VIP: transpose — поменять оси, fx/fy — отразить */
function orient(l: Local, transpose: boolean, fx: boolean, fy: boolean): Local {
  const W = transpose ? l.h : l.w;
  const H = transpose ? l.w : l.h;
  const pt = (x: number, y: number) => {
    let a = transpose ? y : x;
    let b = transpose ? x : y;
    if (fx) a = W - a;
    if (fy) b = H - b;
    return { x: a, y: b };
  };
  const rect = (r: Rect) => {
    const p = pt(r.x, r.y);
    const q = pt(r.x + r.w, r.y + r.h);
    return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) };
  };
  // Сторона диванов: 0 сверху (y−). Перестановка осей меняет верх↔лево, отражения — верх↔низ, лево↔право
  const side = (s: Side): Side => {
    let v: Side = transpose ? ([3, 2, 1, 0] as Side[])[s] : s;
    if (fx && (v === 1 || v === 3)) v = v === 1 ? 3 : 1;
    if (fy && (v === 0 || v === 2)) v = v === 0 ? 2 : 0;
    return v;
  };
  return {
    w: W,
    h: H,
    zones: l.zones.map((z) => ({ ...z, ...rect(z) })),
    tables: l.tables.map((t) => ({ ...t, ...pt(t.x, t.y), rot: transpose ? (90 as const) : (0 as const), ...(t.seatSide != null ? { seatSide: side(t.seatSide) } : {}) })),
  };
}

/** Убрать из плана всё, что программа ставила раньше (старый VIP-зал) */
export const withoutAuto = (plan: Plan): Plan => ({ ...plan, zones: plan.zones.filter((z) => !z.auto) });

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Дверь — на стене, которая смотрит в зал (а не в наружную стену) */
function doorSide(r: Rect, plan: Plan): Side {
  const probe = 400;
  const mids: [Side, number, number][] = [
    [2, r.x + r.w / 2, r.y + r.h + probe],
    [0, r.x + r.w / 2, r.y - probe],
    [1, r.x + r.w + probe, r.y + r.h / 2],
    [3, r.x - probe, r.y + r.h / 2],
  ];
  const free = mids.filter(([, x, y]) => rectInPolygon({ x: x - 100, y: y - 100, w: 200, h: 200 }, plan.points));
  return (free[0] ?? mids[0])[0];
}

/**
 * Найти место для готового блока (VIP-зал, туалет): примеряем к каждому углу контура в 8 поворотах
 * и берём вариант, при котором в общем зале помещается больше столов. fixed — уже стоящие столы (VIP).
 */
function placeBlock(plan: Plan, base: Local, models: TableModel[], gaps: Gaps, seats: number, want: Want[], fixed: Placed[], prefix: string): { plan: Plan; tables: Placed[] } | null {
  const variants: Local[] = [];
  // Столы внутри блока (VIP) — тоже вдоль зала: в своих координатах они стоят вдоль X, перестановка осей их поворачивает
  const along = alongRot(plan);
  for (const tr of [false, true]) {
    if (base.tables.length && (tr ? 90 : 0) !== along) continue;
    for (const fx of [false, true]) for (const fy of [false, true]) variants.push(orient(base, tr, fx, fy));
  }
  const box = bbox(plan.points);
  const anchors = [...plan.points, { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y }, { x: box.x, y: box.y + box.h }, { x: box.x + box.w, y: box.y + box.h }];
  let best: { plan: Plan; tables: Placed[]; score: number } | null = null;
  const seen = new Set<string>();
  for (const v of variants)
    for (const a of anchors)
      for (const [qx, qy] of [
        [0, 0],
        [-1, 0],
        [0, -1],
        [-1, -1],
      ]) {
        const at = { x: a.x + qx * v.w, y: a.y + qy * v.h, w: v.w, h: v.h };
        const key = `${at.x}:${at.y}:${at.w}:${at.h}:${v.zones.map((z) => `${z.x},${z.y}`).join("|")}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!rectInPolygon(at, plan.points)) continue;
        if (plan.columns.some((c) => overlaps(c, at)) || plan.zones.some((z) => overlaps(expand(z, -1), at))) continue;
        // Блок не должен стоять в зоне удара уже стоящих столов и на их диванах
        if (fixed.some((f) => {
          const m = models.find((x) => x.id === f.modelId);
          if (!m) return false;
          const r = footprint(f, m);
          const s = seatRect(f, m, gaps);
          return rectDist(r, at) < gaps.wall || (s ? overlaps(s, at) : false);
        }))
          continue;
        const zones: Zone[] = v.zones.map((z, i) => ({ ...z, id: `${prefix}${i}`, x: z.x + at.x, y: z.y + at.y }));
        zones[0].door = doorSide(zones[0], plan);
        const tables: Placed[] = v.tables.map((t, i) => ({ ...t, id: `${prefix}t${i + 1}`, x: t.x + at.x, y: t.y + at.y }));
        const next = { ...plan, zones: [...plan.zones, ...zones] };
        const score = want.length ? quickCount(next, want, models, gaps, { seats, fixed: [...fixed, ...tables], rot: along }) : 0;
        if (!best || score > best.score) best = { plan: next, tables, score };
      }
  return best ? { plan: best.plan, tables: best.tables } : null;
}

/** Поставить VIP-зал в зал. null — не помещается */
export function placeVip(plan0: Plan, o: VipOpts, models: TableModel[], gaps: Gaps, seats: number, want: Want[]): { plan: Plan; tables: Placed[] } | null {
  const m = models.find((x) => x.id === o.modelId) ?? models[0];
  if (!o.enabled || !m) return null;
  const plan = withoutAuto(plan0);
  return placeBlock(plan, buildVip(o, m, gaps, seats), models, gaps, seats, want, [], "vip");
}

// ---------------- Туалет в общем зале

/** Кабина с унитазом 1 × 1,5 м, перед кабинами — проход с умывальниками 1,3 м. До 4 кабин — в ряд, больше — два ряда друг напротив друга */
export const RESTROOM = { cabinW: 1000, cabinD: 1500, aisle: 1300 };

/** Габарит туалета на n унитазов: w — вдоль ряда кабин, h — глубина */
export function restroomSize(n: number) {
  const k = Math.max(1, Math.min(10, Math.round(n)));
  const rows = k > 4 ? 2 : 1;
  const per = Math.ceil(k / rows);
  return { k, rows, per, w: Math.max(2000, per * RESTROOM.cabinW), h: rows * RESTROOM.cabinD + RESTROOM.aisle };
}

/** Поставить туалет на n унитазов после VIP-зала (fixed — столы VIP). null — не помещается */
export function placeRestroom(plan: Plan, n: number, models: TableModel[], gaps: Gaps, seats: number, want: Want[], fixed: Placed[]): { plan: Plan; tables: Placed[] } | null {
  if (!(n >= 1)) return null;
  const s = restroomSize(n);
  const base: Local = { w: s.w, h: s.h, zones: [{ kind: "RESTROOM", x: 0, y: 0, w: s.w, h: s.h, auto: true, units: s.k }], tables: [] };
  return placeBlock(plan, base, models, gaps, seats, want, fixed, "wc");
}
