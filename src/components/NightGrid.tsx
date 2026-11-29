import { useEffect, useRef } from 'react';
import type { CitizenReceipt, Pole, WorkOrder } from '../../shared/types';

interface NightGridProps {
  poles: Pole[];
  workOrders: WorkOrder[];
  receipts?: CitizenReceipt[];
  selectedPoleId?: string | null;
  onSelectPole?: (pole: Pole) => void;
}

type PoleVisualState = 'lit' | 'repair' | 'reopened';

interface GridPole {
  idx: number;
  pole: Pole | null;
  code: string;
  x: number;
  z: number;
  st: PoleVisualState;
  glow: number;
  want: number;
  scan: number;
  ph: number;
  sc: number;
  sx: number;
  sy: number;
  lx: number;
  ly: number;
  u: number;
}

const COLS = [-0.82, -0.34, 0.34, 0.82];
const ROWS = 6;
const N = 24;
const HEX: Record<PoleVisualState, string> = {
  lit: '#5C9A74',
  repair: '#E2BB6D',
  reopened: '#BE6A5A',
};

function derivePoleState(pole: Pole | null, workOrders: WorkOrder[]): PoleVisualState {
  if (!pole) return 'lit';
  const wo = workOrders.find(
    (w) =>
      w.pole_id === pole.pole_id &&
      w.status !== 'CLOSED_VERIFIED' &&
      w.status !== 'PAYOUT_ELIGIBLE'
  );
  if (
    wo &&
    ['REOPENED_ESCALATED', 'FRAUD_HOLD', 'BATCH_FROZEN_100PCT_AUDIT', 'FEEDER_DISCOM_CHECK'].includes(
      wo.status
    )
  ) {
    return 'reopened';
  }
  if (wo || pole.status === 'FAULT_REPORTED' || pole.status === 'REPAIR_IN_PROGRESS') {
    return 'repair';
  }
  if (pole.status === 'FEEDER_OUTAGE') return 'reopened';
  return 'lit';
}

export function NightGrid({
  poles,
  workOrders,
  receipts = [],
  selectedPoleId,
  onSelectPole,
}: NightGridProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<{
    gridPoles: GridPole[];
    rings: Array<{ x: number; y: number; t: number; dur: number; max: number; ground: boolean }>;
    slips: Array<{ x: number; y: number; t: number; no: string }>;
    selectedIdx: number;
    prevStates: Map<number, PoleVisualState>;
  }>({
    gridPoles: [],
    rings: [],
    slips: [],
    selectedIdx: 13,
    prevStates: new Map(),
  });
  const onSelectRef = useRef(onSelectPole);
  onSelectRef.current = onSelectPole;
  const receiptsRef = useRef(receipts);
  receiptsRef.current = receipts;

  // Build / sync 24 perspective street poles with real Supabase poles & workOrders
  useEffect(() => {
    const store = stateRef.current;
    const wardPoles = poles.filter((p) => p.ward_id === 'PAT-W12');
    const sourcePoles = wardPoles.length > 0 ? wardPoles : poles;

    // Place real poles prominently in front/mid street slots
    const slotMap = new Map<number, Pole>();
    sourcePoles.forEach((p, i) => {
      const targetSlot = Math.min(N - 1, 9 + i);
      slotMap.set(targetSlot, p);
    });

    if (store.gridPoles.length === 0) {
      const list: GridPole[] = [];
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < 4; c++) {
          const idx = r * 4 + c + 1;
          const mappedPole = slotMap.get(idx - 1) ?? null;
          const st = derivePoleState(mappedPole, workOrders);
          store.prevStates.set(idx, st);
          list.push({
            idx,
            pole: mappedPole,
            code: mappedPole?.stencil_code || `P-${String(idx).padStart(2, '0')}`,
            x: COLS[c],
            z: 0.14 + (r / (ROWS - 1)) * 0.76,
            st,
            glow: st === 'lit' ? 1 : 0,
            want: st === 'lit' ? 1 : 0,
            scan: 0,
            ph: (idx * 1.37) % (Math.PI * 2),
            sc: 1,
            sx: 0,
            sy: 0,
            lx: 0,
            ly: 0,
            u: 1,
          });
        }
      }
      store.gridPoles = list;
    } else {
      for (const gp of store.gridPoles) {
        const mappedPole = slotMap.get(gp.idx - 1) ?? null;
        gp.pole = mappedPole;
        gp.code = mappedPole?.stencil_code || gp.code;
        const nextSt = derivePoleState(mappedPole, workOrders);
        const prevSt = store.prevStates.get(gp.idx);
        gp.st = nextSt;
        gp.want = nextSt === 'lit' ? 1 : 0;

        // Pulse golden rings when a pole flips to verified lit
        if (prevSt && prevSt !== 'lit' && nextSt === 'lit' && gp.lx > 0) {
          store.rings.push({
            x: gp.lx,
            y: gp.ly,
            t: 0,
            dur: 1.1,
            max: 70 * (0.5 + gp.sc),
            ground: false,
          });
          store.rings.push({
            x: gp.sx,
            y: gp.sy,
            t: 0,
            dur: 1.3,
            max: 150 * (0.4 + gp.sc),
            ground: true,
          });
        }
        store.prevStates.set(gp.idx, nextSt);
      }
    }

    if (selectedPoleId) {
      const hit = store.gridPoles.find((g) => g.pole?.pole_id === selectedPoleId);
      if (hit) store.selectedIdx = hit.idx;
    }
  }, [poles, workOrders, selectedPoleId]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const reduce = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const TAU = Math.PI * 2;
    let W = 0;
    let H = 0;
    let VS = 0;
    let HZ = 0;
    let DPR = 1;
    let hover = false;
    let visible = true;
    let last = 0;
    let sweepT = 0;
    let slipT = 2.5;
    let raf = 0;
    const cam = { x: 0, y: 0 };
    const aim = { x: 0, y: 0 };

    const gwCanvas = document.createElement('canvas');
    gwCanvas.width = 160;
    gwCanvas.height = 160;
    const gCtx = gwCanvas.getContext('2d')!;
    const rg = gCtx.createRadialGradient(80, 80, 0, 80, 80, 80);
    rg.addColorStop(0, 'rgba(255,216,146,1)');
    rg.addColorStop(0.2, 'rgba(255,216,146,.45)');
    rg.addColorStop(1, 'rgba(255,216,146,0)');
    gCtx.fillStyle = rg;
    gCtx.fillRect(0, 0, 160, 160);

    const stars = Array.from({ length: 46 }, (_, i) => ({
      x: ((i * 73) % 100) / 100,
      y: ((i * 41) % 100) / 100,
      a: 0.12 + ((i * 19) % 30) / 100,
    }));

    function at(x: number, z: number): [number, number, number] {
      const sc = 1 / (1.1 + (1 - z) * 2.6);
      return [
        W * 0.5 + (x - cam.x * 0.8) * sc * W * 0.5,
        HZ + sc * VS * 0.5 * (1 + cam.y * 0.3) + VS * 0.02,
        sc,
      ];
    }

    function project() {
      HZ = H * 0.3 + cam.y * H * 0.02;
      for (const p of stateRef.current.gridPoles) {
        const q = at(p.x, p.z);
        p.sc = q[2];
        p.sx = q[0];
        p.sy = q[1];
        p.lx = p.sx;
        p.ly = p.sy - 0.3 * p.sc * VS;
        p.u = p.sc * (VS / 520) * 1.9;
      }
    }

    function draw(t: number, dt: number) {
      if (!ctx || W === 0 || H === 0) return;
      const store = stateRef.current;
      project();

      const sky = ctx.createLinearGradient(0, 0, 0, HZ + H * 0.08);
      sky.addColorStop(0, '#101815');
      sky.addColorStop(0.62, '#17211D');
      sky.addColorStop(1, '#1B2520');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, HZ + H * 0.08);

      for (let s = 0; s < stars.length; s++) {
        const st = stars[s];
        ctx.fillStyle = `rgba(226,232,219,${
          st.a * (reduce ? 1 : 0.7 + 0.3 * Math.sin(t * 0.8 + s))
        })`;
        ctx.fillRect(st.x * W, st.y * HZ * 0.8, 1.3, 1.3);
      }

      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.13;
      ctx.drawImage(gwCanvas, W * 0.5 - W * 0.8, HZ - H * 0.3, W * 1.6, H * 0.4);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      ctx.fillStyle = '#1B2520';
      ctx.fillRect(0, HZ, W, H - HZ);
      const hzGrad = ctx.createLinearGradient(0, HZ - H * 0.05, 0, HZ + H * 0.1);
      hzGrad.addColorStop(0, 'rgba(27,37,32,0)');
      hzGrad.addColorStop(1, 'rgba(27,37,32,.92)');
      ctx.fillStyle = hzGrad;
      ctx.fillRect(0, HZ - H * 0.05, W, H * 0.15);

      const a = at(-1.75, 0.96);
      const b = at(1.75, 0.96);
      const c = at(1.75, 0.07);
      const d = at(-1.75, 0.07);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.lineTo(d[0], d[1]);
      ctx.closePath();
      ctx.fillStyle = '#131C19';
      ctx.fill();

      ctx.strokeStyle = 'rgba(226,232,219,.11)';
      ctx.lineWidth = 1;
      for (let r2 = 0; r2 < ROWS; r2++) {
        const z = 0.14 + (r2 / (ROWS - 1)) * 0.76;
        const l = at(-1.75, z);
        const rr = at(1.75, z);
        ctx.beginPath();
        ctx.moveTo(l[0], l[1]);
        ctx.lineTo(rr[0], rr[1]);
        ctx.stroke();
      }

      const ordered = [...store.gridPoles].sort((p1, p2) => p1.z - p2.z);
      for (const p of ordered) {
        const u = p.u;
        const on = p.glow;
        const pulse = reduce ? 1 : 0.94 + 0.06 * Math.sin(t * 1.3 + p.ph);

        if (on > 0.01) {
          ctx.globalCompositeOperation = 'lighter';
          const pr = 92 * u * pulse * (0.5 + 0.5 * on);
          ctx.globalAlpha = 0.32 * on;
          ctx.save();
          ctx.translate(p.sx, p.sy);
          ctx.scale(1, 0.32);
          ctx.drawImage(gwCanvas, -pr, -pr, pr * 2, pr * 2);
          ctx.restore();
          const hr = 27 * u * pulse;
          ctx.globalAlpha = (0.46 + 0.3 * p.scan) * on;
          ctx.drawImage(gwCanvas, p.lx - hr, p.ly - hr, hr * 2, hr * 2);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
        } else {
          ctx.save();
          ctx.translate(p.sx, p.sy);
          ctx.scale(1, 0.32);
          ctx.strokeStyle =
            p.st === 'reopened' ? 'rgba(190,106,90,.42)' : 'rgba(226,187,109,.38)';
          ctx.lineWidth = Math.max(1, 1.4 * u);
          ctx.setLineDash([5 * u + 2, 5 * u + 2]);
          ctx.beginPath();
          ctx.arc(0, 0, 60 * u, 0, TAU);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        ctx.strokeStyle = `rgba(126,146,134,${0.28 + 0.45 * p.sc})`;
        ctx.lineWidth = Math.max(1, 3.2 * u);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.sx, p.sy);
        ctx.lineTo(p.lx, p.ly + 4 * u);
        ctx.stroke();

        ctx.fillStyle = on > 0.5 ? '#FFF2D6' : HEX[p.st];
        ctx.beginPath();
        ctx.arc(p.lx, p.ly, Math.max(2, 5 * u), 0, TAU);
        ctx.fill();

        if (p.idx === store.selectedIdx) {
          ctx.strokeStyle = 'rgba(242,245,236,.85)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(p.lx, p.ly, Math.max(10, 15 * u), 0, TAU);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = '600 10px "IBM Plex Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(242,245,236,.92)';
          ctx.fillText(p.code, p.lx, p.ly - Math.max(16, 21 * u));
          ctx.textAlign = 'left';
        }
      }

      for (let n = store.rings.length - 1; n >= 0; n--) {
        const R = store.rings[n];
        R.t += dt;
        const kk = R.t / R.dur;
        if (kk >= 1) {
          store.rings.splice(n, 1);
          continue;
        }
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = `rgba(255,216,146,${(1 - kk) * 0.75})`;
        ctx.lineWidth = 2;
        ctx.save();
        ctx.translate(R.x, R.y);
        if (R.ground) ctx.scale(1, 0.32);
        ctx.beginPath();
        ctx.arc(0, 0, R.max * kk, 0, TAU);
        ctx.stroke();
        ctx.restore();
        ctx.globalCompositeOperation = 'source-over';
      }

      for (let m = store.slips.length - 1; m >= 0; m--) {
        const S = store.slips[m];
        S.t += dt;
        const kv = S.t / 3.2;
        if (kv >= 1) {
          store.slips.splice(m, 1);
          continue;
        }
        const al = kv < 0.15 ? kv / 0.15 : kv > 0.75 ? (1 - kv) / 0.25 : 1;
        const sx = Math.max(52, Math.min(W - 52, S.x));
        const sy = S.y - 30 * kv;
        ctx.globalAlpha = al;
        ctx.fillStyle = '#F3F0E4';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(sx - 48, sy - 22, 96, 22, 4);
        else ctx.rect(sx - 48, sy - 22, 96, 22);
        ctx.fill();
        ctx.fillStyle = '#8A5A1B';
        ctx.font = '600 10px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(S.no, sx, sy - 7.5);
        ctx.globalAlpha = 1;
        ctx.textAlign = 'left';
      }
    }

    function step(dt: number, t: number) {
      const store = stateRef.current;
      cam.x += (aim.x - cam.x) * Math.min(1, dt * 3);
      cam.y += (aim.y - cam.y) * Math.min(1, dt * 3);
      if (!reduce) {
        aim.x += (Math.sin(t * 0.16) * 0.12 - aim.x) * (hover ? 0 : dt * 0.6);
      }
      for (const p of store.gridPoles) {
        p.glow += (p.want - p.glow) * Math.min(1, dt * 2.2);
        p.scan = Math.max(0, p.scan - dt * 1.6);
      }
      sweepT -= dt;
      if (sweepT <= 0) {
        sweepT = 11;
        for (const p of store.gridPoles) {
          setTimeout(() => {
            if (p.st === 'lit') p.scan = 1;
          }, (1 - p.z) * 900);
        }
      }
      slipT -= dt;
      if (slipT <= 0) {
        slipT = 6;
        const dark = store.gridPoles.filter((p) => p.st !== 'lit');
        if (dark.length > 0 && store.slips.length < 2) {
          const picked = dark[Math.floor(Math.random() * dark.length)];
          const realRec = receiptsRef.current.find((r) => r.pole_id === picked.pole?.pole_id);
          store.slips.push({
            x: picked.lx,
            y: picked.ly - 10,
            t: 0,
            no: realRec?.receipt_token || picked.code,
          });
        }
      }
    }

    function resize() {
      if (!cv || !ctx) return;
      const r = cv.getBoundingClientRect();
      if (!r.width || !r.height) return;
      DPR = Math.min(2, window.devicePixelRatio || 1);
      W = r.width;
      H = r.height;
      VS = Math.min(H, W * 1.55);
      cv.width = Math.round(W * DPR);
      cv.height = Math.round(H * DPR);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      if (reduce) draw(0, 0);
    }

    function pick(mx: number, my: number): GridPole | null {
      let best: GridPole | null = null;
      let bd = 1e9;
      for (const p of stateRef.current.gridPoles) {
        const dx = p.lx - mx;
        const dy = p.ly - my;
        const dd = dx * dx + dy * dy;
        const lim = Math.max(18, 28 * p.sc);
        if (dd < lim * lim && dd < bd) {
          bd = dd;
          best = p;
        }
      }
      return best;
    }

    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      hover = true;
      aim.x = (((e.clientX - r.left) / r.width) * 2 - 1) * 0.45;
      aim.y = (((e.clientY - r.top) / r.height) * 2 - 1) * 0.35;
      const hit = pick(e.clientX - r.left, e.clientY - r.top);
      cv.style.cursor = hit ? 'pointer' : 'default';
    };
    const onLeave = () => {
      hover = false;
      aim.x = 0;
      aim.y = 0;
      cv.style.cursor = 'default';
    };
    const onClick = (e: MouseEvent) => {
      const r = cv.getBoundingClientRect();
      const hit = pick(e.clientX - r.left, e.clientY - r.top);
      if (!hit) return;
      stateRef.current.selectedIdx = hit.idx;
      if (hit.pole && onSelectRef.current) {
        onSelectRef.current(hit.pole);
      }
      if (reduce) draw(0, 0);
    };

    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerleave', onLeave);
    cv.addEventListener('click', onClick);

    const ro = new ResizeObserver(resize);
    if (cv.parentElement) ro.observe(cv.parentElement);

    const io = new IntersectionObserver(
      (en) => {
        visible = en[0]?.isIntersecting ?? true;
        if (visible) resize();
      },
      { rootMargin: '160px' }
    );
    io.observe(cv);

    resize();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) {
        last = now;
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      const t = now / 1000;
      step(dt, t);
      draw(t, dt);
    };
    if (!reduce) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      cv.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerleave', onLeave);
      cv.removeEventListener('click', onClick);
    };
  }, []);

  const wardPoles = poles.filter((p) => p.ward_id === 'PAT-W12');
  const activeCount = (wardPoles.length > 0 ? wardPoles : poles).length || 10;
  const darkCount = (wardPoles.length > 0 ? wardPoles : poles).filter(
    (p) => derivePoleState(p, workOrders) !== 'lit'
  ).length;
  const litDisplay = Math.max(0, 24 - darkCount);
  const selectedPole = poles.find((p) => p.pole_id === selectedPoleId);

  return (
    <section className="rr-night overflow-hidden" aria-labelledby="nightTitle">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div>
          <h2 id="nightTitle" className="text-[0.9375rem] font-semibold">
            Ward 12 tonight
          </h2>
          <p className="text-2xs text-ink-invert/55">
            Tap a pole to select it ({activeCount} tracked GIS assets).
          </p>
        </div>
        <span className="rr-chip border-white/15 bg-white/10 text-ink-invert/80">
          <span className="rr-dot bg-moss-300 animate-breathe" />
          <span className="font-mono">{litDisplay} / 24 lit</span>
        </span>
      </div>

      <div className="relative h-[380px]">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 h-full w-full"
          role="img"
          aria-label={`Night view of Ward 12. ${litDisplay} of 24 streetlights are verified lit.`}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-x-3 gap-y-1 bg-gradient-to-t from-night-900 via-night-900/75 to-transparent px-4 pb-3 pt-10 text-2xs text-ink-invert/70">
          <span className="flex items-center gap-1.5">
            <span className="rr-dot bg-moss-500" />
            Lit
          </span>
          <span className="flex items-center gap-1.5">
            <span className="rr-dot bg-lamp-400" />
            In repair
          </span>
          <span className="flex items-center gap-1.5">
            <span className="rr-dot bg-clay-500" />
            Reopened
          </span>
          <span className="ml-auto font-mono text-ink-invert/85">
            {selectedPole?.pole_id || 'PAT-W12-P014'}
          </span>
        </div>
      </div>

      <p className="border-t border-white/10 px-4 py-2.5 text-2xs leading-relaxed text-ink-invert/55">
        Only verified-lit poles cast a warm cone; unconfirmed or reopened faults stay dark on the
        street.
      </p>
    </section>
  );
}
