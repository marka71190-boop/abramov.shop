"use client";
import { useEffect, useRef, useState } from "react";
import { bbox, DEFAULT_GAPS, footprint, seatRect, seatSize, TABLE_KINDS, ZONE_KIND, type Placed, type Plan, type TableModel } from "@/lib/turnkey-geom";

/**
 * 3D-модель зала на three.js: пол по контуру, стены, колонны, зоны, столы со светильниками.
 * Модели столов рисуются из простых фигур — 3D-файлы не нужны. Мышью или пальцем — вращать и приближать.
 */
export function Scene3D({ plan, tables, models, wall = DEFAULT_GAPS.wall }: { plan: Plan; tables: Placed[]; models: TableModel[]; wall?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let cleanup = () => {};
    (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      if (!alive || !box.current) return;
      const el = box.current;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      } catch {
        setError("Браузер не поддерживает 3D (WebGL). План сверху — во вкладке «План».");
        return;
      }
      const S = 0.001; // мм → м
      const b = bbox(plan.points);
      const cx = (b.x + b.w / 2) * S;
      const cz = (b.y + b.h / 2) * S;
      const H = plan.ceiling * S;

      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(el.clientWidth, el.clientHeight);
      renderer.shadowMap.enabled = true;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color("#0b0b0d");
      const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.1, 500);
      const span = Math.max(b.w, b.h) * S;
      camera.position.set(cx + span * 0.35, span * 0.75 + 4, cz + span * 0.85);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(cx, 0.6, cz);
      controls.enableDamping = true;
      controls.maxPolarAngle = Math.PI / 2.05;
      controls.minDistance = 2;
      controls.maxDistance = span * 3 + 10;

      scene.add(new THREE.HemisphereLight("#fff6e8", "#202024", 0.55));
      const sun = new THREE.DirectionalLight("#ffffff", 0.6);
      sun.position.set(cx + span, span * 1.5, cz + span * 0.5);
      scene.add(sun);

      const mat = (color: string, extra: Record<string, unknown> = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra });
      const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, m: InstanceType<typeof THREE.Material>, parent: InstanceType<typeof THREE.Object3D> = scene) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
        mesh.position.set(x, y, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        parent.add(mesh);
        return mesh;
      };

      // Пол по контуру зала
      const shape = new THREE.Shape(plan.points.map((p) => new THREE.Vector2(p.x * S, p.y * S)));
      const floor = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat("#3a2f28", { roughness: 0.9, side: THREE.DoubleSide }));
      floor.rotation.x = Math.PI / 2; // плоскость XY → XZ (y плана → z сцены)
      floor.receiveShadow = true;
      scene.add(floor);

      // Стены: полупрозрачные, чтобы видеть зал
      const wallMat = mat("#d8d2c8", { transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false });
      const edgeMat = new THREE.LineBasicMaterial({ color: "#dcbf83" });
      plan.points.forEach((a, i) => {
        const c = plan.points[(i + 1) % plan.points.length];
        const len = Math.hypot(c.x - a.x, c.y - a.y) * S;
        const wall = new THREE.Mesh(new THREE.PlaneGeometry(len, H), wallMat);
        wall.position.set(((a.x + c.x) / 2) * S, H / 2, ((a.y + c.y) / 2) * S);
        wall.rotation.y = -Math.atan2(c.y - a.y, c.x - a.x);
        scene.add(wall);
        const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x * S, 0.01, a.y * S), new THREE.Vector3(c.x * S, 0.01, c.y * S)]);
        scene.add(new THREE.Line(g, edgeMat));
      });

      for (const c of plan.columns) addBox(c.w * S, H, c.h * S, (c.x + c.w / 2) * S, H / 2, (c.y + c.h / 2) * S, mat("#9a958d"));

      // Диван: сиденье, спинка у дальнего края, подлокотники. along — вдоль X; back — спинка со стороны −1 или +1 по глубине
      const sofaMat = mat("#5b4535", { roughness: 0.9 });
      const sofa = (x: number, z: number, len: number, along: boolean, back: number) => {
        const d = 0.85;
        const sx = along ? len : d;
        const sz = along ? d : len;
        addBox(sx, 0.42, sz, x, 0.21, z, sofaMat);
        // Спинка
        const bx = along ? 0 : (back * (d - 0.2)) / 2;
        const bz = along ? (back * (d - 0.2)) / 2 : 0;
        addBox(along ? len : 0.2, 0.42, along ? 0.2 : len, x + bx, 0.63, z + bz, sofaMat);
        // Подлокотники
        for (const e of [-1, 1]) addBox(along ? 0.16 : d, 0.6, along ? d : 0.16, x + (along ? (e * (len - 0.16)) / 2 : 0), 0.3, z + (along ? 0 : (e * (len - 0.16)) / 2), sofaMat);
      };
      const coffeeMat = mat("#2e241d", { roughness: 0.6 });

      for (const z of plan.zones) {
        const color = ZONE_KIND[z.kind].color;
        const patch = new THREE.Mesh(new THREE.PlaneGeometry(z.w * S, z.h * S), mat(color, { transparent: true, opacity: z.kind === "VIP" ? 0.12 : 0.35 }));
        patch.rotation.x = -Math.PI / 2;
        patch.position.set((z.x + z.w / 2) * S, z.kind === "VIP" ? 0.005 : 0.01, (z.y + z.h / 2) * S);
        scene.add(patch);
        const zx = (z.x + z.w / 2) * S;
        const zz = (z.y + z.h / 2) * S;
        if (z.kind === "RESTROOM") {
          // Туалет: стены до 2,4 м с дверью, кабинки с перегородками и унитазами, столешница с умывальниками в проходе
          const wm = mat("#d9dde0", { roughness: 0.6 });
          const t = 0.08;
          const hh = 2.4;
          const door = 0.9;
          const sides: [number, number, number, number, number][] = [
            [0, z.x, z.y, z.x + z.w, z.y],
            [1, z.x + z.w, z.y, z.x + z.w, z.y + z.h],
            [2, z.x, z.y + z.h, z.x + z.w, z.y + z.h],
            [3, z.x, z.y, z.x, z.y + z.h],
          ];
          for (const [side, x1, y1, x2, y2] of sides) {
            const horiz = y1 === y2;
            const len = (horiz ? x2 - x1 : y2 - y1) * S;
            const parts = side === (z.door ?? 2) ? [[-len / 2, -door / 2], [door / 2, len / 2]] : [[-len / 2, len / 2]];
            for (const [a, b] of parts) {
              const mid = (a + b) / 2;
              addBox(horiz ? b - a : t, hh, horiz ? t : b - a, (horiz ? (x1 + x2) / 2 : x1) * S + (horiz ? mid : 0), hh / 2, (horiz ? y1 : (y1 + y2) / 2) * S + (horiz ? 0 : mid), wm);
            }
          }
          const along = z.w >= z.h;
          const units = Math.max(1, z.units ?? 1);
          const rows = units > 4 ? 2 : 1;
          const per = Math.ceil(units / rows);
          const len = (along ? z.w : z.h) * S;
          const cw = len / per;
          const cd = 1.5;
          const bowlMat = mat("#f4f4f4", { roughness: 0.3 });
          for (let row = 0; row < rows; row++) {
            const count = row === 0 ? per : units - per;
            const d0 = row === 0 ? cd / 2 : (along ? z.h : z.w) * S - cd / 2;
            for (let i = 0; i < count; i++) {
              const a = (i + 0.5) * cw;
              const px = along ? z.x * S + a : z.x * S + d0;
              const pz = along ? z.y * S + d0 : z.y * S + a;
              // Унитаз у дальней стены кабины
              const back = row === 0 ? -1 : 1;
              addBox(0.38, 0.42, 0.55, along ? px : px + back * 0.4, 0.21, along ? pz + back * 0.4 : pz, bowlMat);
              // Перегородка справа от кабины (кроме последней)
              if (i < count - 1) addBox(along ? 0.04 : cd, 2.0, along ? cd : 0.04, along ? z.x * S + (i + 1) * cw : px, 1.0, along ? pz : z.y * S + (i + 1) * cw, wm);
            }
          }
          // Умывальники — столешница вдоль прохода
          // Проход — сразу за первым рядом кабин (1,5 м), его середина — в 0,65 м дальше
          const aisle = cd + 0.65;
          addBox(along ? len * 0.6 : 0.5, 0.85, along ? 0.5 : len * 0.6, along ? zx : z.x * S + aisle, 0.425, along ? z.y * S + aisle : zz, mat("#cfc8bd", { roughness: 0.4 }));
        } else if (z.kind === "VIP") {
          // Перегородки до потолка с проёмом двери 1 м
          const wm = mat("#3a2c22", { roughness: 0.7, transparent: true, opacity: 0.55 });
          const t = 0.1;
          const door = 1.0;
          const walls: [number, number, number, number, number][] = [
            [0, z.x, z.y, z.x + z.w, z.y],
            [1, z.x + z.w, z.y, z.x + z.w, z.y + z.h],
            [2, z.x, z.y + z.h, z.x + z.w, z.y + z.h],
            [3, z.x, z.y, z.x, z.y + z.h],
          ];
          for (const [side, x1, y1, x2, y2] of walls) {
            const horiz = y1 === y2;
            const len = (horiz ? x2 - x1 : y2 - y1) * S;
            const parts = side === (z.door ?? 2) ? [[-len / 2, -door / 2], [door / 2, len / 2]] : [[-len / 2, len / 2]];
            for (const [a, b] of parts) {
              const mid = (a + b) / 2;
              const l = b - a;
              const cx2 = (horiz ? (x1 + x2) / 2 : x1) * S + (horiz ? mid : 0);
              const cz2 = (horiz ? y1 : (y1 + y2) / 2) * S + (horiz ? 0 : mid);
              addBox(horiz ? l : t, H, horiz ? t : l, cx2, H / 2, cz2, wm);
            }
          }
        } else if (z.kind === "WC") {
          // Санузел — закрытая кабина с дверью и унитазом
          const wm = mat("#d9dde0", { roughness: 0.6 });
          addBox(z.w * S, 2.4, 0.08, zx, 1.2, z.y * S, wm);
          addBox(0.08, 2.4, z.h * S, z.x * S, 1.2, zz, wm);
          addBox(0.08, 2.4, z.h * S, (z.x + z.w) * S, 1.2, zz, wm);
          addBox(z.w * S * 0.45, 2.4, 0.08, (z.x + z.w * 0.775) * S, 1.2, (z.y + z.h) * S, wm);
          addBox(0.4, 0.42, 0.6, zx, 0.21, (z.y + 400) * S, mat("#f4f4f4", { roughness: 0.3 }));
        } else if (z.kind === "HOOKAH") {
          // Кальянная: низкий столик, кальян, подушки вокруг
          addBox(0.9, 0.35, 0.9, zx, 0.175, zz, coffeeMat);
          const hk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 0.7, 16), mat("#7a5aa0", { metalness: 0.4, roughness: 0.3 }));
          hk.position.set(zx, 0.7, zz);
          scene.add(hk);
          for (const [dx, dz] of [[-0.8, 0], [0.8, 0], [0, -0.8], [0, 0.8]]) addBox(0.6, 0.25, 0.6, zx + dx, 0.125, zz + dz, sofaMat);
        } else if (z.kind === "DARTS") {
          // Дартс: мишень на стойке у дальнего края, линия броска 2,37 м
          const along = z.w >= z.h;
          const end = along ? (z.x + z.w - 150) * S : (z.y + z.h - 150) * S;
          const board = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.04, 32), mat("#1d1d1d"));
          board.rotation[along ? "z" : "x"] = Math.PI / 2;
          board.position.set(along ? end : zx, 1.73, along ? zz : end);
          scene.add(board);
          const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.045, 32), mat("#c0574f"));
          ring.rotation.copy(board.rotation);
          ring.position.copy(board.position);
          scene.add(ring);
          addBox(along ? 0.05 : 0.6, 1.73, along ? 0.6 : 0.05, along ? end + 0.05 : zx, 0.86, along ? zz : end + 0.05, mat("#3a2c22"));
          const line = along ? end - 2.37 : end - 2.37;
          addBox(along ? 0.04 : 0.6, 0.01, along ? 0.6 : 0.04, along ? line : zx, 0.012, along ? zz : line, mat("#dcbf83"));
        }
        if (z.kind === "BAR") {
          // Барная стойка вдоль длинной стороны зоны
          const along = z.w >= z.h;
          addBox(along ? z.w * S * 0.85 : 0.6, 1.1, along ? 0.6 : z.h * S * 0.85, (z.x + z.w / 2) * S, 0.55, (along ? z.y + z.h * 0.35 : z.y + z.h / 2) * S, mat("#5a3b22"));
        } else if (z.kind === "LOUNGE") {
          // Зона отдыха: диван и столик в своей части (кальянная и дартс — отдельными зонами справа)
          const own = Math.min(z.w, 3000);
          const lx = (z.x + own / 2) * S;
          sofa(lx, (z.y + 500) * S, Math.min(2.4, own * S * 0.8), true, -1);
          addBox(1.0, 0.42, 0.6, lx, 0.21, (z.y + z.h * 0.6) * S, coffeeMat);
        }
      }

      // Диваны и столики для гостей у столов
      for (const t of tables) {
        const m = models.find((x) => x.id === t.modelId);
        if (!m || !t.seats) continue;
        const s = seatRect(t, m, { wall });
        if (!s) continue;
        const sz = seatSize(t.seats);
        const side = t.seatSide ?? (t.rot === 0 ? 2 : 1);
        const along = side === 0 || side === 2; // диван вытянут вдоль X
        const len = (along ? s.w : s.h) * S;
        const depth = (along ? s.h : s.w) * S;
        const sd = 0.85;
        // Координата по глубине: 0 — у стола, depth — дальний край; знак — куда растёт глубина
        const dir = side === 2 || side === 1 ? 1 : -1;
        const near = side === 2 ? s.y * S : side === 0 ? (s.y + s.h) * S : side === 1 ? s.x * S : (s.x + s.w) * S;
        const at = (d: number) => near + dir * d;
        const mid = (along ? s.x + s.w / 2 : s.y + s.h / 2) * S;
        const put = (d: number, back: number) => (along ? sofa(mid, at(d), len, true, back * dir) : sofa(at(d), mid, len, false, back * dir));
        put(depth - sd / 2, 1); // спинка к дальнему краю
        if (sz.sofas === 2) put(sd / 2, -1); // второй диван — лицом к первому
        const cd = sz.sofas === 2 ? depth / 2 : (sz.coffeeDepth * S) / 2;
        if (along) addBox(len * 0.5, 0.42, sz.coffeeDepth * S, mid, 0.21, at(cd), coffeeMat);
        else addBox(sz.coffeeDepth * S, 0.42, len * 0.5, at(cd), 0.21, mid, coffeeMat);
      }

      // Столы
      const black = mat("#0b0b0b");
      const lampMat = new THREE.MeshStandardMaterial({ color: "#1c1c1c", emissive: "#fff3d6", emissiveIntensity: 0.9 });
      const rodMat = mat("#222");
      let lights = 0;
      for (const t of tables) {
        const m = models.find((x) => x.id === t.modelId);
        if (!m) continue;
        const r = footprint(t, m);
        const L = (t.rot === 0 ? r.w : r.h) * S; // по длине стола
        const W = (t.rot === 0 ? r.h : r.w) * S;
        const g = new THREE.Group();
        g.position.set(t.x * S, 0, t.y * S);
        g.rotation.y = t.rot === 0 ? 0 : Math.PI / 2;
        scene.add(g);
        const frame = mat(m.frame, { roughness: 0.5 });
        const cloth = mat(m.cloth, { roughness: 0.95 });
        const top = 0.8;
        const rail = 0.14;
        // Ноги: у больших столов шесть
        const legs = L > 3.3 ? [-0.38, 0, 0.38] : [-0.36, 0.36];
        for (const fx of legs) for (const fz of [-0.33, 0.33]) addBox(0.14, top - 0.18, 0.14, fx * L, (top - 0.18) / 2, fz * W, frame, g);
        addBox(L * 0.94, 0.2, W * 0.9, 0, top - 0.12, 0, frame, g); // корпус (царга)
        addBox(L - rail * 2, 0.04, W - rail * 2, 0, top - 0.02, 0, cloth, g); // игровое поле
        // Борта
        addBox(L, 0.07, rail, 0, top + 0.02, -(W - rail) / 2, frame, g);
        addBox(L, 0.07, rail, 0, top + 0.02, (W - rail) / 2, frame, g);
        addBox(rail, 0.07, W - rail * 2, -(L - rail) / 2, top + 0.02, 0, frame, g);
        addBox(rail, 0.07, W - rail * 2, (L - rail) / 2, top + 0.02, 0, frame, g);
        // Лузы
        const pr = TABLE_KINDS[m.kind]?.pockets === "wide" ? 0.07 : 0.055;
        for (const [px, pz] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
          [0, -1],
          [0, 1],
        ]) {
          const p = new THREE.Mesh(new THREE.CylinderGeometry(pr, pr, 0.09, 20), black);
          p.position.set(px * (L / 2 - rail * 0.55), top + 0.02, pz * (W / 2 - rail * (px === 0 ? 0.4 : 0.55)));
          g.add(p);
        }
        // Светильник над столом
        const lampY = Math.min(H - 0.3, top + 1.0);
        addBox(L * 0.62, 0.08, 0.42, 0, lampY, 0, lampMat, g);
        for (const fx of [-0.25, 0.25]) addBox(0.015, H - lampY, 0.015, fx * L, lampY + (H - lampY) / 2, 0, rodMat, g);
        if (lights < 16) {
          const spot = new THREE.PointLight("#fff1d0", 1.6, 4, 2);
          spot.position.set(0, lampY - 0.1, 0);
          g.add(spot);
          lights++;
        }
      }

      const resize = () => {
        if (!el.clientWidth) return;
        renderer.setSize(el.clientWidth, el.clientHeight);
        camera.aspect = el.clientWidth / el.clientHeight;
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      let raf = 0;
      const loop = () => {
        controls.update();
        renderer.render(scene, camera);
        raf = requestAnimationFrame(loop);
      };
      loop();
      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        controls.dispose();
        scene.traverse((o) => {
          const mesh = o as InstanceType<typeof THREE.Mesh>;
          mesh.geometry?.dispose?.();
        });
        renderer.dispose();
        renderer.domElement.remove();
      };
    })().catch((e) => {
      console.error("[3d]", e);
      setError("Не получилось показать 3D. План сверху — во вкладке «План».");
    });
    return () => {
      alive = false;
      cleanup();
    };
  }, [plan, tables, models, wall]);

  return (
    <div className="scene3d" ref={box}>
      {error && <div className="scene3d__error">{error}</div>}
      <div className="scene3d__hint small">Крутите мышью или пальцем, колесо или щипок — приблизить</div>
    </div>
  );
}
