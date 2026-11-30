/** План зала сверху: контур с размерами, колонны, зоны, столы. Без хуков — подходит для печати и админки */
import { RESTROOM, restroomSize } from "@/lib/turnkey-vip";
import { bbox, DEFAULT_GAPS, footprint, seatRect, seatSize, TABLE_KINDS, ZONE_KIND, zoneAreas, zoneLabel, zoneM2, type Placed, type Plan, type Rect, type TableModel, type Zone } from "@/lib/turnkey-geom";

export const fmtM = (mm: number) => (mm / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 2 });

export function PlanSvg({ plan, tables, models, print = false, numbers = true, wall = DEFAULT_GAPS.wall }: { plan: Plan; tables: Placed[]; models: TableModel[]; print?: boolean; numbers?: boolean; wall?: number }) {
  const b = bbox(plan.points);
  const pad = 1200;
  const vb = `${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}`;
  const ink = print ? "#111" : "currentColor";
  const font = Math.max(220, Math.min(b.w, b.h) / 28);
  return (
    <svg viewBox={vb} className="plan-svg" role="img" aria-label="План зала" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <pattern id={print ? "gridp" : "grid"} width="1000" height="1000" patternUnits="userSpaceOnUse" x={b.x} y={b.y}>
          <path d="M 1000 0 L 0 0 0 1000" fill="none" stroke={print ? "#ddd" : "rgba(255,255,255,0.07)"} strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </pattern>
      </defs>
      <polygon points={plan.points.map((p) => `${p.x},${p.y}`).join(" ")} fill={`url(#${print ? "gridp" : "grid"})`} stroke={ink} strokeWidth="3" vectorEffect="non-scaling-stroke" />
      <Dimensions plan={plan} font={font} ink={ink} />
      {plan.zones.map((z) => (
        <ZoneShape key={z.id} z={z} font={font} ink={ink} zones={plan.zones} />
      ))}
      {plan.columns.map((c) => (
        <rect key={c.id} x={c.x} y={c.y} width={c.w} height={c.h} fill={print ? "#666" : "#8a8a92"} />
      ))}
      {tables.map((t) => {
        const m = models.find((x) => x.id === t.modelId);
        return m ? <SeatShape key={`s${t.id}`} t={t} m={m} wall={wall} print={print} /> : null;
      })}
      {tables.map((t, i) => {
        const m = models.find((x) => x.id === t.modelId);
        if (!m) return null;
        return <TableShape key={t.id} t={t} m={m} n={numbers ? i + 1 : undefined} font={font} />;
      })}
    </svg>
  );
}

/** Список площадей: зал, каждая зона (вложенные — с отступом), сколько остаётся под столы. Без хуков — для страницы и печати */
export function ZoneAreaList({ plan }: { plan: Pick<Plan, "points" | "zones" | "columns"> }) {
  if (!plan.zones.length) return null;
  const a = zoneAreas(plan);
  const m2 = (mm2: number) => (Math.round(mm2 / 1e5) / 10).toLocaleString("ru-RU");
  return (
    <div className="zone-areas">
      <div className="zone-areas__row zone-areas__row--head">
        <span>Площадь зала</span>
        <b>{m2(a.total)} м²</b>
      </div>
      {a.rows.map((r) => (
        <div key={r.id} className="zone-areas__row" style={{ paddingLeft: r.level * 14 }}>
          <span>
            <i className="zone-areas__dot" style={{ background: ZONE_KIND[r.kind].color }} />
            {r.level ? "в т. ч. " : ""}
            {r.label}
          </span>
          <span>{r.m2} м²</span>
        </div>
      ))}
      <div className="zone-areas__row zone-areas__row--head">
        <span>Остаётся под столы и проходы</span>
        <b>{m2(a.free)} м²</b>
      </div>
    </div>
  );
}

/**
 * Зона на плане. VIP-зал — комнатой: толстые стены и проём двери; помещения внутри VIP — подписью сверху,
 * чтобы кальянная и дартс внутри зоны отдыха не закрывали её название.
 */
export function ZoneShape({ z, font, ink, zones, selected }: { z: Zone; font: number; ink: string; zones?: Zone[]; selected?: boolean }) {
  const k = ZONE_KIND[z.kind];
  if (z.kind === "VIP" || z.kind === "RESTROOM") {
    const door = 1000;
    const d = z.door ?? 2;
    // Стены — четыре отрезка; в стене с дверью — разрыв посередине
    const sides: [number, number, number, number][] = [
      [z.x, z.y, z.x + z.w, z.y],
      [z.x + z.w, z.y, z.x + z.w, z.y + z.h],
      [z.x + z.w, z.y + z.h, z.x, z.y + z.h],
      [z.x, z.y + z.h, z.x, z.y],
    ];
    const segs: [number, number, number, number][] = [];
    sides.forEach(([x1, y1, x2, y2], i) => {
      if (i !== d) return void segs.push([x1, y1, x2, y2]);
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const len = Math.hypot(x2 - x1, y2 - y1);
      const ux = (x2 - x1) / len;
      const uy = (y2 - y1) / len;
      segs.push([x1, y1, mx - (ux * door) / 2, my - (uy * door) / 2], [mx + (ux * door) / 2, my + (uy * door) / 2, x2, y2]);
    });
    const wc = z.kind === "RESTROOM";
    // Подпись туалета — в проходе перед кабинками, VIP — в углу (посередине у стены стоят диваны)
    const lx = wc && z.w < z.h ? z.x + RESTROOM.cabinD + 120 : z.x + 200;
    const ly = wc && z.w >= z.h ? z.y + RESTROOM.cabinD + font * 0.95 : z.y + font * 1.05;
    return (
      <g>
        <rect x={z.x} y={z.y} width={z.w} height={z.h} fill={k.color} fillOpacity={wc ? 0.2 : 0.07} />
        {segs.map(([x1, y1, x2, y2], i) => (
          <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={selected ? "#fff" : k.color} strokeWidth={wc ? 3 : 5} vectorEffect="non-scaling-stroke" />
        ))}
        {wc && <RestroomCabins z={z} color={k.color} />}
        {/* В углу двумя строками: посередине у стены стоят диваны VIP-стола */}
        <text x={lx} y={ly} fontSize={font * (wc ? 0.7 : 0.95)} fill={wc ? ink : k.color} fontWeight={700}>
          {zoneLabel(z)}
          <tspan x={lx} dy="1.2em" fontSize={font * (wc ? 0.65 : 0.8)} fontWeight={400}>
            {zoneM2(z)} м²
          </tspan>
        </text>
      </g>
    );
  }
  // Внутри другой зоны (кальянная в зоне отдыха) — подпись по центру; сама зона отдыха — подпись сверху
  const hasInner = zones?.some((o) => o !== z && o.x >= z.x && o.y >= z.y && o.x + o.w <= z.x + z.w && o.y + o.h <= z.y + z.h);
  return (
    <g>
      <rect x={z.x} y={z.y} width={z.w} height={z.h} fill={k.color} fillOpacity={0.25} stroke={selected ? "#fff" : k.color} strokeWidth={selected ? 3 : 1.5} vectorEffect="non-scaling-stroke" />
      <text x={z.x + (hasInner ? 200 : z.w / 2)} y={z.y + (hasInner ? font * 1.1 : z.h / 2 - font * 0.55)} fontSize={font * (z.w < 2500 ? 0.8 : 1)} textAnchor={hasInner ? "start" : "middle"} dominantBaseline="middle" fill={ink}>
        {k.label}
        {/* Площадь — второй строкой */}
        <tspan x={z.x + (hasInner ? 200 : z.w / 2)} dy="1.25em" fontSize={font * (z.w < 2500 ? 0.7 : 0.85)} opacity={0.8}>
          {zoneM2(z)} м²
        </tspan>
      </text>
    </g>
  );
}

/** Кабинки туалета: ряд (или два ряда друг напротив друга) вдоль длинной стороны, в каждой — унитаз */
function RestroomCabins({ z, color }: { z: Zone; color: string }) {
  const s = restroomSize(z.units ?? 1);
  const along = z.w >= z.h; // кабины в ряд вдоль X
  const len = along ? z.w : z.h;
  const cw = len / s.per;
  const out: React.ReactNode[] = [];
  for (let row = 0; row < s.rows; row++) {
    const count = row === 0 ? s.per : s.k - s.per;
    for (let i = 0; i < count; i++) {
      // Ряд 0 — у «верхней» стены, ряд 1 — у противоположной
      const a = i * cw;
      const d0 = row === 0 ? 0 : (along ? z.h : z.w) - RESTROOM.cabinD;
      const r = along ? { x: z.x + a, y: z.y + d0, w: cw, h: RESTROOM.cabinD } : { x: z.x + d0, y: z.y + a, w: RESTROOM.cabinD, h: cw };
      const bowl = along ? { cx: r.x + r.w / 2, cy: row === 0 ? r.y + 450 : r.y + r.h - 450 } : { cx: row === 0 ? r.x + 450 : r.x + r.w - 450, cy: r.y + r.h / 2 };
      out.push(
        <g key={`${row}-${i}`}>
          <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="none" stroke={color} strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <ellipse cx={bowl.cx} cy={bowl.cy} rx={along ? 190 : 260} ry={along ? 260 : 190} fill="#e9eef1" stroke={color} strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </g>,
      );
    }
  }
  return <g>{out}</g>;
}

/** Диваны и столик для гостей стола: диван у дальнего края группы, столик ближе к столу; на 6+ гостей — два дивана друг напротив друга */
export function SeatShape({ t, m, wall, print, bad }: { t: Placed; m: TableModel; wall: number; print?: boolean; bad?: boolean }) {
  const s = seatRect(t, m, { wall });
  if (!s || !t.seats) return null;
  const z = seatSize(t.seats);
  const side = t.seatSide ?? (t.rot === 0 ? 2 : 1);
  const vertical = side === 1 || side === 3; // группа вытянута по Y
  // Отрезок по глубине (от стола к стене): from — у стола, to — дальний край
  const sub = (from: number, depth: number): Rect => {
    const towardFar = side === 2 || side === 1; // глубина растёт по оси
    if (vertical) {
      const x = towardFar ? s.x + from : s.x + s.w - from - depth;
      return { x, y: s.y, w: depth, h: s.h };
    }
    const y = towardFar ? s.y + from : s.y + s.h - from - depth;
    return { x: s.x, y, w: s.w, h: depth };
  };
  const total = vertical ? s.w : s.h;
  const sofas = z.sofas === 1 ? [sub(total - z.sofaDepth, z.sofaDepth)] : [sub(0, z.sofaDepth), sub(total - z.sofaDepth, z.sofaDepth)];
  const tableAt = z.sofas === 1 ? sub(0, z.coffeeDepth) : sub(z.sofaDepth + 300, z.coffeeDepth);
  // Столик — короче дивана, по центру
  const coffee: Rect = vertical ? { ...tableAt, y: s.y + s.h * 0.25, h: s.h * 0.5 } : { ...tableAt, x: s.x + s.w * 0.25, w: s.w * 0.5 };
  const sofaFill = print ? "#bfb3a3" : "#6b5443";
  return (
    <g>
      {sofas.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={120} fill={sofaFill} stroke={bad ? "#ff5a5a" : print ? "#555" : "#a88a6c"} strokeWidth={bad ? 3 : 1} vectorEffect="non-scaling-stroke" />
      ))}
      <rect x={coffee.x} y={coffee.y} width={coffee.w} height={coffee.h} rx={60} fill={print ? "#d9d2c6" : "#3d3129"} stroke={print ? "#555" : "#a88a6c"} strokeWidth="1" vectorEffect="non-scaling-stroke" />
    </g>
  );
}

export function TableShape({ t, m, n, font, state }: { t: Placed; m: TableModel; n?: number; font: number; state?: "selected" | "bad" }) {
  const r = footprint(t, m);
  const rail = 140;
  const wide = TABLE_KINDS[m.kind]?.pockets === "wide";
  const pr = wide ? 70 : 55;
  const long = t.rot === 0;
  const pockets = [
    [r.x + rail * 0.6, r.y + rail * 0.6],
    [r.x + r.w - rail * 0.6, r.y + rail * 0.6],
    [r.x + rail * 0.6, r.y + r.h - rail * 0.6],
    [r.x + r.w - rail * 0.6, r.y + r.h - rail * 0.6],
    long ? [r.x + r.w / 2, r.y + rail * 0.45] : [r.x + rail * 0.45, r.y + r.h / 2],
    long ? [r.x + r.w / 2, r.y + r.h - rail * 0.45] : [r.x + r.w - rail * 0.45, r.y + r.h / 2],
  ];
  return (
    <g>
      <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={60} fill={m.frame} stroke={state === "bad" ? "#ff5a5a" : state === "selected" ? "#dcbf83" : "none"} strokeWidth={state ? 4 : 0} vectorEffect="non-scaling-stroke" />
      <rect x={r.x + rail} y={r.y + rail} width={r.w - rail * 2} height={r.h - rail * 2} fill={m.cloth} />
      {pockets.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={pr} fill="#0b0b0b" />
      ))}
      {n != null && (
        <text x={t.x} y={t.y} fontSize={font * 1.1} textAnchor="middle" dominantBaseline="middle" fill="#fff" fontWeight={700}>
          {n}
        </text>
      )}
    </g>
  );
}

/** Длины стен в метрах — подписи снаружи контура */
function Dimensions({ plan, font, ink }: { plan: Plan; font: number; ink: string }) {
  const pts = plan.points;
  // Направление обхода — чтобы подпись была снаружи
  let s = 0;
  for (let i = 0; i < pts.length; i++) s += pts[i].x * pts[(i + 1) % pts.length].y - pts[(i + 1) % pts.length].x * pts[i].y;
  const cw = s > 0;
  return (
    <g>
      {pts.map((a, i) => {
        const b = pts[(i + 1) % pts.length];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 800) return null;
        const nx = (cw ? 1 : -1) * ((b.y - a.y) / len);
        const ny = (cw ? 1 : -1) * (-(b.x - a.x) / len);
        const off = font * 1.3;
        return (
          <text key={i} x={(a.x + b.x) / 2 + nx * off} y={(a.y + b.y) / 2 + ny * off} fontSize={font} textAnchor="middle" dominantBaseline="middle" fill={ink} opacity={0.75}>
            {fmtM(len)} м
          </text>
        );
      })}
    </g>
  );
}
