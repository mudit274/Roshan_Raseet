import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

interface HeroBeacon3DProps {
  dark: boolean;
  receiptToken?: string;
  poleLabel?: string;
  verified?: boolean;
}

function makeGlowTexture(r: number, g: number, b: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,.95)');
  grad.addColorStop(0.25, `rgba(${r},${g},${b},.6)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function drawPrismCanvas(
  isDark: boolean,
  receiptToken: string,
  poleLabel: string,
  verified: boolean
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 720;
  const x = c.getContext('2d')!;
  const ink = isDark ? '#F4EFE0' : '#17221A';
  const soft = isDark ? 'rgba(244,239,224,.65)' : 'rgba(23,34,26,.65)';

  x.clearRect(0, 0, 512, 720);
  x.fillStyle = isDark ? '#FFB547' : '#8A4F05';
  x.font = '700 28px "JetBrains Mono", monospace';
  x.fillText('LIGHT RECEIPT', 40, 72);

  x.fillStyle = ink;
  x.font = '800 46px "JetBrains Mono", monospace';
  x.fillText(receiptToken.slice(0, 14), 40, 148);

  x.strokeStyle = soft;
  x.setLineDash([10, 10]);
  x.lineWidth = 3;
  x.beginPath();
  x.moveTo(40, 190);
  x.lineTo(472, 190);
  x.stroke();
  x.setLineDash([]);

  x.fillStyle = soft;
  x.font = '500 27px "DM Sans", sans-serif';
  x.fillText(poleLabel.slice(0, 28), 40, 250);
  x.fillText('Night proof + GPS locked', 76, 314);
  x.fillText('Citizen confirms', 76, 374);

  x.fillStyle = '#22C55E';
  x.font = '800 28px "DM Sans", sans-serif';
  x.fillText('✓', 40, 314);
  x.fillText(verified ? '✓' : '•', 40, 374);

  const badgeColor = verified ? '#22C55E' : '#E8962A';
  x.strokeStyle = badgeColor;
  x.lineWidth = 6;
  x.beginPath();
  x.arc(380, 560, 86, 0, Math.PI * 2);
  x.stroke();

  x.fillStyle = badgeColor;
  x.font = '800 30px "Manrope", sans-serif';
  x.textAlign = 'center';
  x.fillText(verified ? 'VERIFIED' : 'TRACKED', 380, 570);
  x.textAlign = 'left';

  return c;
}

export function HeroBeacon3D({
  dark,
  receiptToken = 'RR-PAT-5E3675',
  poleLabel = 'P-14 — Sharma Store Rd',
  verified = true,
}: HeroBeacon3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglOk, setWebglOk] = useState(true);
  const propsRef = useRef({ dark, receiptToken, poleLabel, verified });
  propsRef.current = { dark, receiptToken, poleLabel, verified };

  const themeSyncRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglOk(false);
      return;
    }

    const reduce =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
    const root = new THREE.Group();
    scene.add(root);

    const AMBER = 0xe8962a;
    const amb = new THREE.AmbientLight(0xffffff, 0.5);
    const hemi = new THREE.HemisphereLight(0xa6dcc9, 0x0a120d, 0.55);
    const lamp = new THREE.PointLight(AMBER, 2.2, 14, 2);
    const spec = new THREE.PointLight(0xffffff, 1.3, 18, 2);
    scene.add(amb, hemi, lamp, spec);

    const glowTex = makeGlowTexture(255, 181, 71);

    // Alpha ground
    const gcv = document.createElement('canvas');
    gcv.width = 128;
    gcv.height = 128;
    const gx = gcv.getContext('2d')!;
    const gg = gx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gg.addColorStop(0, '#fff');
    gg.addColorStop(0.6, '#999');
    gg.addColorStop(1, '#000');
    gx.fillStyle = gg;
    gx.fillRect(0, 0, 128, 128);
    const groundMat = new THREE.MeshStandardMaterial({
      roughness: 0.9,
      transparent: true,
      alphaMap: new THREE.CanvasTexture(gcv),
    });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(7, 64), groundMat);
    ground.rotation.x = -Math.PI / 2;
    root.add(ground);

    const polar = new THREE.PolarGridHelper(6.4, 16, 10, 96, AMBER, 0x4a5d52);
    polar.position.y = 0.02;
    (polar.material as THREE.Material).transparent = true;
    (polar.material as THREE.Material).opacity = 0.3;
    root.add(polar);

    // Streetlight Beacon
    const beacon = new THREE.Group();
    root.add(beacon);

    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x4b5f54,
      metalness: 0.65,
      roughness: 0.32,
    });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.11, 4.3, 20), poleMat);
    pole.position.y = 2.15;
    beacon.add(pole);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.28, 24), poleMat);
    base.position.y = 0.14;
    beacon.add(base);

    const arm = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 4.15, 0),
          new THREE.Vector3(0, 4.5, 0),
          new THREE.Vector3(0.28, 4.68, 0),
          new THREE.Vector3(0.85, 4.68, 0),
        ]),
        24,
        0.05,
        10
      ),
      poleMat
    );
    beacon.add(arm);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.13, 0.32), poleMat);
    head.position.set(1.0, 4.62, 0);
    beacon.add(head);

    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.1, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe3a8 })
    );
    bulb.position.set(1.0, 4.52, 0);
    beacon.add(bulb);
    lamp.position.set(1.0, 4.4, 0.2);

    const glowS = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: AMBER,
        transparent: true,
        depthWrite: false,
        opacity: 0.95,
      })
    );
    glowS.scale.set(2.8, 2.8, 1);
    glowS.position.copy(bulb.position);
    beacon.add(glowS);

    const coneMat = new THREE.MeshBasicMaterial({
      color: AMBER,
      transparent: true,
      opacity: 0.13,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.7, 4.4, 48, 1, true), coneMat);
    cone.position.set(1.0, 2.35, 0);
    beacon.add(cone);

    const poolMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: AMBER,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    });
    const pool = new THREE.Mesh(new THREE.CircleGeometry(2.4, 48), poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(1.0, 0.03, 0);
    beacon.add(pool);

    const ringMat = new THREE.MeshBasicMaterial({
      color: AMBER,
      transparent: true,
      opacity: 0.55,
    });
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.012, 8, 120), ringMat);
    r1.rotation.x = Math.PI / 2;
    r1.position.set(1.0, 4.1, 0);

    const r2 = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.01, 8, 140), ringMat);
    r2.rotation.x = Math.PI / 2;
    r2.position.set(1.0, 3.0, 0);

    const r3 = new THREE.Mesh(
      new THREE.RingGeometry(2.55, 2.6, 96),
      new THREE.MeshBasicMaterial({
        color: AMBER,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
      })
    );
    r3.rotation.x = -Math.PI / 2;
    r3.position.set(1.0, 0.04, 0);
    beacon.add(r1, r2, r3);

    // Floating Glass Receipt Prism
    const prismTexture = new THREE.CanvasTexture(
      drawPrismCanvas(
        propsRef.current.dark,
        propsRef.current.receiptToken,
        propsRef.current.poleLabel,
        propsRef.current.verified
      )
    );
    const prism = new THREE.Group();
    prism.position.set(-1.35, 2.45, 1.0);
    root.add(prism);

    const glassMat = new THREE.MeshPhongMaterial({
      color: 0xcdeee2,
      specular: 0xffffff,
      shininess: 160,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.82, 0.09), glassMat);
    prism.add(slab);

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(slab.geometry),
      new THREE.LineBasicMaterial({ color: AMBER, transparent: true, opacity: 0.9 })
    );
    prism.add(edges);

    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(1.2, 1.68),
      new THREE.MeshBasicMaterial({ map: prismTexture, transparent: true })
    );
    face.position.z = 0.055;
    prism.add(face);

    const pglow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: AMBER,
        transparent: true,
        depthWrite: false,
        opacity: 0.35,
      })
    );
    pglow.scale.set(3.4, 3.4, 1);
    pglow.position.z = -0.1;
    prism.add(pglow);

    // Background Depth Layers & Nodes
    const stCols = [0x22c55e, 0xf59e0b, 0xef4444];
    const layers: Array<{
      g: THREE.Group;
      base: number;
      mat: THREE.MeshBasicMaterial;
    }> = [];

    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      const wfMat = new THREE.MeshBasicMaterial({
        color: i === 1 ? 0x6ff0cc : AMBER,
        wireframe: true,
        transparent: true,
        opacity: 0.1,
      });
      g.add(new THREE.Mesh(new THREE.PlaneGeometry(15, 8, 15, 8), wfMat));
      const pos: number[] = [];
      const col: number[] = [];
      const c = new THREE.Color();
      for (let k = 0; k < 26; k++) {
        const s1 = Math.sin((k + 1) * (i + 3) * 12.9898) * 43758.5453;
        const r1n = s1 - Math.floor(s1);
        const s2 = Math.sin((k + 7) * (i + 5) * 78.233) * 43758.5453;
        const r2n = s2 - Math.floor(s2);
        pos.push((r1n - 0.5) * 14, (r2n - 0.5) * 7.4, 0);
        c.setHex(stCols[(k + i) % 3]);
        col.push(c.r, c.g, c.b);
      }
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      pg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const pts = new THREE.Points(
        pg,
        new THREE.PointsMaterial({
          size: 0.16,
          vertexColors: true,
          transparent: true,
          opacity: 0.85,
          sizeAttenuation: true,
          depthWrite: false,
        })
      );
      g.add(pts);
      g.position.set(0, 3 + i * 0.3, -4.5 - i * 2.4);
      g.rotation.x = -0.12;
      root.add(g);
      layers.push({ g, base: g.position.z, mat: wfMat });
    }

    const ng = new THREE.SphereGeometry(0.07, 12, 10);
    const nodes = Array.from({ length: 14 }, (_, n) => {
      const m = new THREE.Mesh(ng, new THREE.MeshBasicMaterial({ color: stCols[n % 3] }));
      beacon.add(m);
      return {
        m,
        r: 1.6 + (n % 5) * 0.45,
        a: n * 0.9,
        y: 0.8 + (n % 7) * 0.55,
        s: 0.2 + (n % 4) * 0.08,
      };
    });

    const additive = [glowS.material, poolMat, pglow.material, coneMat];
    let need = true;

    const applyTheme = () => {
      const { dark: d, receiptToken: rt, poleLabel: pl, verified: v } = propsRef.current;
      groundMat.color.set(d ? 0x0b130f : 0xd5dcc2);
      (polar.material as THREE.Material).opacity = d ? 0.3 : 0.42;
      additive.forEach((m) => {
        m.blending = d ? THREE.AdditiveBlending : THREE.NormalBlending;
        m.needsUpdate = true;
      });
      coneMat.opacity = d ? 0.13 : 0.2;
      glowS.material.opacity = d ? 0.95 : 0.6;
      poolMat.opacity = d ? 0.85 : 0.5;
      pglow.material.opacity = d ? 0.35 : 0.2;
      amb.intensity = d ? 0.5 : 0.85;
      glassMat.opacity = d ? 0.3 : 0.38;
      glassMat.color.set(d ? 0xcdeee2 : 0xffffff);
      poleMat.color.set(d ? 0x4b5f54 : 0x56695d);
      prismTexture.image = drawPrismCanvas(d, rt, pl, v);
      prismTexture.needsUpdate = true;
      layers.forEach((l) => {
        l.mat.opacity = d ? 0.1 : 0.16;
      });
      need = true;
    };
    themeSyncRef.current = applyTheme;

    let W = 1;
    let H = 1;
    const mouse = { x: 0, y: 0 };
    const cur = { hp: 0, p2: 0, sp: 0, mx: 0, my: 0 };

    const onPointerMove = (e: PointerEvent) => {
      mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    };
    const onResize = () => {
      W = window.innerWidth;
      H = window.innerHeight;
      renderer.setSize(W, H, false);
      cam.aspect = W / H;
      const wide = W / H > 1.25;
      const shift = wide ? W * 0.21 : 0;
      cam.setViewOffset(W, H, -shift, 0, W, H);
      cam.updateProjectionMatrix();
      root.scale.setScalar(wide ? 1 : 0.82);
      need = true;
    };
    const onScroll = () => {
      need = true;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, { passive: true });

    applyTheme();
    onResize();

    let rafId = 0;
    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      if (document.hidden) return;
      if (reduce && !need) return;

      const tt = now / 1000;
      const heroEl = document.getElementById('hero');
      const heroH = heroEl ? heroEl.offsetHeight : 640;
      const sy = window.pageYOffset || document.documentElement.scrollTop || 0;
      const maxS = Math.max(1, document.documentElement.scrollHeight - H);
      const hp = reduce ? 0 : clamp(sy / Math.max(300, heroH * 0.9), 0, 1);
      const p2 = reduce ? 0 : clamp((sy - heroH * 0.55) / (heroH * 1.1), 0, 1);
      const sp = reduce ? 0 : sy / maxS;

      cur.hp += (hp - cur.hp) * 0.08;
      cur.p2 += (p2 - cur.p2) * 0.08;
      cur.sp += (sp - cur.sp) * 0.08;
      cur.mx += ((reduce ? 0 : mouse.x) - cur.mx) * 0.06;
      cur.my += ((reduce ? 0 : mouse.y) - cur.my) * 0.06;

      const e = ease(cur.hp);
      const az =
        lerp(0.28, 1.3, e) + cur.mx * 0.16 + (reduce ? 0 : Math.sin(tt * 0.2) * 0.03);
      const rad = lerp(10.5, 12.5, e);
      const h = lerp(3.4, 5.8, e) - cur.my * 0.5;
      cam.position.set(Math.sin(az) * rad, h, Math.cos(az) * rad);
      cam.lookAt(0, 2.3, 0);

      const kcone = lerp(0.78, 1.95, e);
      cone.scale.set(kcone, 1, kcone);
      r3.scale.setScalar(lerp(0.85, 1.6, e));
      pool.scale.setScalar(lerp(0.9, 1.7, e));
      root.scale.setScalar((W / H > 1.25 ? 1 : 0.82) * lerp(1, 0.62, ease(cur.p2)));
      root.position.y = lerp(0, -0.7, cur.p2);

      const baseOpacity = W / H > 1.25 ? 0.92 : 0.5;
      canvas.style.opacity = String(lerp(baseOpacity, 0.24, cur.p2));

      layers.forEach((l, i) => {
        l.g.position.z = l.base - cur.sp * 5 * (i + 1) * 0.6;
        l.g.rotation.y = cur.sp * 0.9 * (i % 2 ? -1 : 1) + cur.mx * 0.05;
      });

      const floatY = reduce ? 0 : Math.sin(tt * 1.1) * 0.08;
      prism.position.y = 2.45 + floatY;
      prism.rotation.y = 0.35 + cur.mx * 0.45 + (reduce ? 0 : Math.sin(tt * 0.5) * 0.08);
      prism.rotation.x = -cur.my * 0.18;
      spec.position.set(cur.mx * 6, 2.6 + cur.my * 3.4, 4.6);

      if (!reduce) {
        r1.rotation.z = tt * 0.4;
        r2.rotation.z = -tt * 0.28;
        r1.position.y = 4.1 + Math.sin(tt * 0.8) * 0.12;
        bulb.scale.setScalar(1 + Math.sin(tt * 3) * 0.04);
        nodes.forEach((o) => {
          const a = o.a + tt * o.s;
          o.m.position.set(
            1.0 + Math.cos(a) * o.r,
            o.y + Math.sin(tt * o.s * 2 + o.a) * 0.15,
            Math.sin(a) * o.r
          );
        });
      } else {
        nodes.forEach((o) => {
          o.m.position.set(1.0 + Math.cos(o.a) * o.r, o.y, Math.sin(o.a) * o.r);
        });
      }

      renderer.render(scene, cam);
      need = false;
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll);
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    themeSyncRef.current?.();
  }, [dark, receiptToken, poleLabel, verified]);

  if (!webglOk) {
    return (
      <svg
        className="pointer-events-none fixed right-6 top-20 z-0 w-[min(360px,42%)] opacity-80"
        aria-hidden="true"
        viewBox="0 0 320 360"
      >
        <circle cx="210" cy="90" r="80" fill="#E8962A" opacity=".18" />
        <path
          d="M150 330V80q0-24 26-24h60"
          stroke="currentColor"
          strokeWidth="8"
          fill="none"
          strokeLinecap="round"
        />
        <rect x="226" y="52" width="46" height="12" rx="5" fill="#E8962A" />
      </svg>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 block h-screen w-screen"
    />
  );
}
