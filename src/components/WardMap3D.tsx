import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { Pole, WorkOrder } from '../../shared/types';
import { metersBetween } from '../../shared/geo';

interface WardMap3DProps {
  poles: Pole[];
  workOrders?: WorkOrder[];
  selectedPoleId?: string | null;
  highlightedIds?: Set<string> | null;
  onSelectPole?: (pole: Pole) => void;
  showGroups?: boolean;
  showActivity?: boolean;
  dark?: boolean;
  heightClass?: string;
}

function makePinGlow(r: number, g: number, b: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const gr = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,.95)');
  gr.addColorStop(0.25, `rgba(${r},${g},${b},.6)`);
  gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function poleStatusHex(pole: Pole, openWo?: WorkOrder): number {
  if (pole.status === 'FEEDER_OUTAGE' || openWo?.status === 'FEEDER_DISCOM_CHECK') {
    return 0x8278a6;
  }
  if (
    openWo?.status === 'REOPENED_ESCALATED' ||
    openWo?.status === 'FRAUD_HOLD' ||
    openWo?.status === 'BATCH_FROZEN_100PCT_AUDIT' ||
    pole.status === 'FAULT_REPORTED'
  ) {
    return 0xef4444;
  }
  if (openWo) {
    return 0xf59e0b;
  }
  return 0x22c55e;
}

export function WardMap3D({
  poles,
  workOrders = [],
  selectedPoleId,
  highlightedIds = null,
  onSelectPole,
  showGroups = true,
  showActivity = true,
  dark = false,
  heightClass = 'h-[360px]',
}: WardMap3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglOk, setWebglOk] = useState(true);
  const [tip, setTip] = useState<{
    pole: Pole;
    statusLabel: string;
    x: number;
    y: number;
  } | null>(null);

  const projectedPoles = useMemo(() => {
    if (poles.length === 0) return [];
    const lats = poles.map((p) => p.lat);
    const lons = poles.map((p) => p.lon);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const spanLat = Math.max(0.0005, maxLat - minLat);
    const spanLon = Math.max(0.0005, maxLon - minLon);

    return poles.map((pole, idx) => {
      const nx =
        poles.length === 1
          ? 0
          : ((pole.lon - minLon) / spanLon - 0.5) * 10.5;
      const nz =
        poles.length === 1
          ? 0
          : -(((pole.lat - minLat) / spanLat - 0.5) * 10.5);
      // Slight deterministic perpendicular offset so colinear poles separate cleanly
      const stagger = ((idx % 2) * 2 - 1) * 0.45;
      return {
        pole,
        mx: Math.max(-6.2, Math.min(6.2, nx + stagger)),
        mz: Math.max(-6.2, Math.min(6.2, nz)),
      };
    });
  }, [poles]);

  const dataRef = useRef({
    projectedPoles,
    workOrders,
    selectedPoleId,
    highlightedIds,
    onSelectPole,
    showGroups,
    showActivity,
    dark,
  });
  dataRef.current = {
    projectedPoles,
    workOrders,
    selectedPoleId,
    highlightedIds,
    onSelectPole,
    showGroups,
    showActivity,
    dark,
  };

  const syncSceneRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    } catch {
      setWebglOk(false);
      return;
    }

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    const world = new THREE.Group();
    scene.add(world);

    scene.add(new THREE.AmbientLight(0xffffff, 0.66));
    const key = new THREE.DirectionalLight(0xffffff, 0.85);
    key.position.set(6, 12, 5);
    scene.add(key);
    scene.add(new THREE.HemisphereLight(0xbfe8d6, 0x0a120d, 0.35));

    const mats = {
      slab: new THREE.MeshStandardMaterial({ roughness: 0.9 }),
      road: new THREE.MeshStandardMaterial({ roughness: 1 }),
      bld: new THREE.MeshStandardMaterial({ roughness: 0.8 }),
      line: new THREE.MeshBasicMaterial({ color: 0xe8962a, transparent: true, opacity: 0.35 }),
    };

    const slab = new THREE.Mesh(new THREE.BoxGeometry(14.6, 0.3, 14.6), mats.slab);
    slab.position.y = -0.18;
    world.add(slab);

    const roadsG = new THREE.Group();
    world.add(roadsG);
    [-6.3, -2.1, 2.1, 6.3].forEach((r) => {
      const a = new THREE.Mesh(new THREE.PlaneGeometry(14, 1.2), mats.road);
      a.rotation.x = -Math.PI / 2;
      a.position.set(0, 0.011, r);
      roadsG.add(a);

      const b = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 14), mats.road);
      b.rotation.x = -Math.PI / 2;
      b.position.set(r, 0.011, 0);
      roadsG.add(b);

      const la = new THREE.Mesh(new THREE.PlaneGeometry(14, 0.03), mats.line);
      la.rotation.x = -Math.PI / 2;
      la.position.set(0, 0.02, r);
      roadsG.add(la);

      const lb = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 14), mats.line);
      lb.rotation.x = -Math.PI / 2;
      lb.position.set(r, 0.02, 0);
      roadsG.add(lb);
    });

    [-4.2, 0, 4.2].forEach((bx, bi) => {
      [-4.2, 0, 4.2].forEach((bz, bzi) => {
        for (let i = 0; i < 2; i++) {
          for (let j = 0; j < 2; j++) {
            const seed = (bi + 1) * 7 + (bzi + 1) * 13 + i * 3 + j * 5;
            const h = 0.35 + ((seed % 11) / 11) * 1.25;
            const m = new THREE.Mesh(new THREE.BoxGeometry(1.22, h, 1.22), mats.bld);
            m.position.set(bx - 0.72 + i * 1.44, h / 2, bz - 0.72 + j * 1.44);
            world.add(m);
          }
        }
      });
    });

    const texG = makePinGlow(255, 181, 71);
    const geoStem = new THREE.CylinderGeometry(0.03, 0.04, 0.9, 10);
    const geoHead = new THREE.SphereGeometry(0.18, 20, 16);
    const geoBase = new THREE.CylinderGeometry(0.16, 0.16, 0.03, 20);
    const geoRing = new THREE.RingGeometry(0.22, 0.27, 40);

    const pinsG = new THREE.Group();
    const groupsG = new THREE.Group();
    world.add(pinsG);
    world.add(groupsG);

    const selMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.36, 0.43, 48),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      })
    );
    selMesh.rotation.x = -Math.PI / 2;
    selMesh.position.y = 0.06;
    selMesh.visible = false;
    world.add(selMesh);

    type PinEntry = {
      g: THREE.Group;
      head: THREE.Mesh;
      halo: THREE.Sprite;
      ring: THREE.Mesh;
      mx: number;
      mz: number;
      pole: Pole;
      isRepair: boolean;
      visible: boolean;
      raise: number;
      phase: number;
      statusLabel: string;
    };

    let pinEntries: PinEntry[] = [];
    let pickable: THREE.Object3D[] = [];
    let hoverPoleId: string | null = null;

    const rebuildPins = () => {
      const {
        projectedPoles: items,
        workOrders: wos,
        selectedPoleId: selId,
        highlightedIds: hl,
        showGroups: sg,
        dark: isDarkMode,
      } = dataRef.current;

      mats.slab.color.set(isDarkMode ? 0x121c16 : 0xdfe5cf);
      mats.road.color.set(isDarkMode ? 0x070d0a : 0xaeb79c);
      mats.bld.color.set(isDarkMode ? 0x1f2d25 : 0xc9d1b6);

      while (pinsG.children.length) pinsG.remove(pinsG.children[0]);
      while (groupsG.children.length) groupsG.remove(groupsG.children[0]);
      pinEntries = [];
      pickable = [];

      const activeItems: Array<{ mx: number; mz: number; pole: Pole }> = [];

      items.forEach(({ pole, mx, mz }, idx) => {
        const openWo = wos.find(
          (w) =>
            w.pole_id === pole.pole_id &&
            w.status !== 'CLOSED_VERIFIED' &&
            w.status !== 'PAYOUT_ELIGIBLE'
        );
        const col = poleStatusHex(pole, openWo);
        const isVis = !hl || hl.has(pole.pole_id);
        const isRepair = Boolean(openWo);

        if (isRepair || pole.status !== 'LIT') {
          activeItems.push({ mx, mz, pole });
        }

        const g = new THREE.Group();
        const foot = new THREE.Group();

        const stem = new THREE.Mesh(
          geoStem,
          new THREE.MeshStandardMaterial({
            color: 0x8fa396,
            roughness: 0.5,
            metalness: 0.4,
            transparent: true,
            opacity: isVis ? 1 : 0.2,
          })
        );
        stem.position.y = 0.45;
        g.add(stem);

        const head = new THREE.Mesh(
          geoHead,
          new THREE.MeshStandardMaterial({
            color: col,
            emissive: col,
            emissiveIntensity: 0.52,
            roughness: 0.3,
            transparent: true,
            opacity: isVis ? 1 : 0.18,
          })
        );
        head.position.y = 1.02;
        head.userData.poleId = pole.pole_id;
        g.add(head);

        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: texG,
            color: col,
            transparent: true,
            depthWrite: false,
            opacity: isVis ? 0.58 : 0.06,
          })
        );
        halo.scale.set(1.15, 1.15, 1);
        halo.position.y = 1.02;
        g.add(halo);

        const base = new THREE.Mesh(
          geoBase,
          new THREE.MeshStandardMaterial({
            color: col,
            emissive: col,
            emissiveIntensity: 0.45,
            transparent: true,
            opacity: isVis ? 1 : 0.18,
          })
        );
        base.position.y = 0.02;
        foot.add(base);

        const ring = new THREE.Mesh(
          geoRing,
          new THREE.MeshBasicMaterial({
            color: col,
            transparent: true,
            opacity: 0,
            side: THREE.DoubleSide,
          })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.04;
        foot.add(ring);

        g.position.set(mx, 0, mz);
        foot.position.set(mx, 0, mz);
        pinsG.add(g);
        pinsG.add(foot);
        pickable.push(head);

        pinEntries.push({
          g,
          head,
          halo,
          ring,
          mx,
          mz,
          pole,
          isRepair,
          visible: isVis,
          raise: 0,
          phase: idx * 0.75,
          statusLabel: openWo ? openWo.status : pole.status,
        });
      });

      // 15 m grouping rings around clustered open repairs or multi-complaint repairs
      groupsG.visible = sg;
      if (sg) {
        const seen = new Set<string>();
        activeItems.forEach((a) => {
          if (seen.has(a.pole.pole_id)) return;
          const cluster = [a];
          seen.add(a.pole.pole_id);
          activeItems.forEach((b) => {
            if (
              !seen.has(b.pole.pole_id) &&
              metersBetween(a.pole.lat, a.pole.lon, b.pole.lat, b.pole.lon) <= 30
            ) {
              cluster.push(b);
              seen.add(b.pole.pole_id);
            }
          });
          const cx = cluster.reduce((s, item) => s + item.mx, 0) / cluster.length;
          const cz = cluster.reduce((s, item) => s + item.mz, 0) / cluster.length;
          let rad = 0.85;
          cluster.forEach((c) => {
            rad = Math.max(rad, Math.hypot(c.mx - cx, c.mz - cz) + 0.55);
          });
          const gRing = new THREE.Mesh(
            new THREE.RingGeometry(rad - 0.05, rad, 64),
            new THREE.MeshBasicMaterial({
              color: 0xe8962a,
              transparent: true,
              opacity: 0.72,
              side: THREE.DoubleSide,
            })
          );
          const gDisc = new THREE.Mesh(
            new THREE.CircleGeometry(rad, 64),
            new THREE.MeshBasicMaterial({
              color: 0xe8962a,
              transparent: true,
              opacity: 0.1,
              side: THREE.DoubleSide,
            })
          );
          gRing.rotation.x = -Math.PI / 2;
          gDisc.rotation.x = -Math.PI / 2;
          gRing.position.set(cx, 0.05, cz);
          gDisc.position.set(cx, 0.045, cz);
          groupsG.add(gRing, gDisc);
        });
      }

      const selectedPin = pinEntries.find((e) => e.pole.pole_id === selId);
      if (selectedPin) {
        selMesh.position.x = selectedPin.mx;
        selMesh.position.z = selectedPin.mz;
        selMesh.visible = true;
      } else {
        selMesh.visible = false;
      }
    };

    syncSceneRef.current = rebuildPins;
    rebuildPins();

    let W = 1;
    let H = 1;
    let az = -0.82;
    let el = 0.88;
    let azT = -0.82;
    let elT = 0.88;
    let drag: { x: number; y: number; az: number; el: number } | null = null;
    const ray = new THREE.Raycaster();

    const resize = () => {
      const r = cv.getBoundingClientRect();
      W = Math.max(1, r.width);
      H = Math.max(1, r.height);
      renderer.setSize(W, H, false);
      cam.aspect = W / H;
      cam.updateProjectionMatrix();
    };
    resize();

    const pickAt = (clientX: number, clientY: number) => {
      const r = cv.getBoundingClientRect();
      const nx = ((clientX - r.left) / r.width) * 2 - 1;
      const ny = -((clientY - r.top) / r.height) * 2 + 1;
      ray.setFromCamera(new THREE.Vector2(nx, ny), cam);
      const hit = ray.intersectObjects(pickable, false)[0];
      return hit ? (hit.object.userData.poleId as string) : null;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (drag) {
        azT = drag.az + (e.clientX - drag.x) * 0.008;
        elT = clamp(drag.el + (e.clientY - drag.y) * 0.006, 0.38, 1.35);
        az = azT;
        el = elT;
        return;
      }
      const id = pickAt(e.clientX, e.clientY);
      hoverPoleId = id;
      if (id) {
        const entry = pinEntries.find((p) => p.pole.pole_id === id);
        if (entry) {
          const pr = entry.g.position.clone();
          pr.y += 1.25;
          pr.project(cam);
          setTip({
            pole: entry.pole,
            statusLabel: entry.statusLabel,
            x: ((pr.x + 1) / 2) * W,
            y: ((1 - pr.y) / 2) * H,
          });
          cv.style.cursor = 'pointer';
          return;
        }
      }
      setTip(null);
      cv.style.cursor = 'grab';
    };

    const onPointerDown = (e: PointerEvent) => {
      const id = pickAt(e.clientX, e.clientY);
      if (id) {
        const entry = pinEntries.find((p) => p.pole.pole_id === id);
        if (entry && dataRef.current.onSelectPole) {
          dataRef.current.onSelectPole(entry.pole);
        }
      } else {
        drag = { x: e.clientX, y: e.clientY, az: azT, el: elT };
        cv.style.cursor = 'grabbing';
      }
    };

    const onPointerUp = () => {
      drag = null;
      cv.style.cursor = 'grab';
    };

    const onPointerLeave = () => {
      hoverPoleId = null;
      drag = null;
      setTip(null);
    };

    cv.addEventListener('pointermove', onPointerMove);
    cv.addEventListener('pointerdown', onPointerDown);
    cv.addEventListener('pointerup', onPointerUp);
    cv.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('resize', resize);

    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (document.hidden) return;
      const tt = now / 1000;
      if (!drag && !reduce) {
        azT = -0.82 + Math.sin(tt * 0.25) * 0.08;
      }
      az += (azT - az) * 0.08;
      el += (elT - el) * 0.08;

      const radius = W < 560 ? 27 : 22;
      cam.position.set(
        Math.sin(az) * Math.cos(el) * radius,
        Math.sin(el) * radius,
        Math.cos(az) * Math.cos(el) * radius
      );
      cam.lookAt(0, 0.35, 0);

      pinEntries.forEach((o) => {
        const targetRaise =
          hoverPoleId === o.pole.pole_id || dataRef.current.selectedPoleId === o.pole.pole_id
            ? 0.5
            : 0;
        o.raise += (targetRaise - o.raise) * (reduce ? 1 : 0.18);
        o.g.position.y = o.raise;
        o.halo.scale.setScalar(1.15 + o.raise * 0.9);

        const active = dataRef.current.showActivity && o.isRepair && o.visible;
        if (active && !reduce) {
          const k = ((tt * 0.75 + o.phase) % 1.4) / 1.4;
          o.ring.scale.setScalar(1 + k * 2.8);
          (o.ring.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.78;
        } else {
          (o.ring.material as THREE.MeshBasicMaterial).opacity = active ? 0.45 : 0;
        }
      });

      if (selMesh.visible && !reduce) {
        selMesh.scale.setScalar(1 + Math.sin(tt * 3) * 0.06);
      }

      renderer.render(scene, cam);
    };

    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      cv.removeEventListener('pointermove', onPointerMove);
      cv.removeEventListener('pointerdown', onPointerDown);
      cv.removeEventListener('pointerup', onPointerUp);
      cv.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('resize', resize);
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    syncSceneRef.current?.();
  }, [projectedPoles, workOrders, selectedPoleId, highlightedIds, showGroups, showActivity, dark]);

  const selectedPole = poles.find((p) => p.pole_id === selectedPoleId);

  if (!webglOk) {
    return (
      <div className={`flex items-center justify-center rounded-2xl border border-rule p-6 text-center text-sm text-ink-soft ${heightClass}`}>
        WebGL is unavailable in this browser. Switch to the GIS Street Map toggle above.
      </div>
    );
  }

  return (
    <div className={`relative w-full overflow-hidden rounded-2xl border border-rule ${heightClass}`}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Interactive 3D isometric ward map of streetlights"
        className="block h-full w-full"
      />
      <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-1.5 rounded-xl border border-rule bg-paper/90 px-3 py-2 text-xs font-semibold backdrop-blur">
        <span className="flex items-center gap-2">
          <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#22C55E]" /> Lit
        </span>
        <span className="flex items-center gap-2">
          <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#F59E0B]" /> In repair
        </span>
        <span className="flex items-center gap-2">
          <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#EF4444]" /> Reopened / Fault
        </span>
        <span className="flex items-center gap-2">
          <i className="inline-block h-2.5 w-2.5 rounded-full bg-[#8278A6]" /> Feeder outage
        </span>
      </div>

      {tip && (
        <div
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-xl border border-rule bg-paper px-3 py-1.5 text-xs font-semibold shadow-panel backdrop-blur"
          style={{ left: tip.x, top: tip.y }}
        >
          <div>
            {tip.pole.stencil_code} · {tip.pole.landmark_names[0] || tip.pole.ward_name}
          </div>
          <div className="font-mono text-[11px] font-normal text-ink-soft">
            {tip.pole.pole_id} · {tip.statusLabel}
          </div>
        </div>
      )}

      {selectedPole && (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-xl border border-rule bg-paper/90 px-3 py-2 text-xs backdrop-blur">
          <span className="font-mono font-bold text-lamp-700">{selectedPole.stencil_code}</span> ·{' '}
          <span className="font-medium">{selectedPole.landmark_names[0]}</span>
          <span className="ml-2 font-mono text-ink-soft">Drag to orbit · Click pin to select</span>
        </div>
      )}
    </div>
  );
}
