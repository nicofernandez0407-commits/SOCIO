import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { SocioBehaviorState } from '../../../shared/types.ts';
import type { ActiveObjectRenderState } from '../../engine/CharacterEventsEngine.ts';

/**
 * 3D props for SOCIO's character events. They read the same ActiveObjectRenderState
 * the 2D ObjectRenderer uses (position in the 466px face box, rotation, scale,
 * opacity, effect), so every event keeps its timing and choreography; only the
 * drawing changes. Props are parented to the head so they follow every head move.
 */

export interface PropsContext {
  head: THREE.Object3D;
  scene: THREE.Scene;
  orangeMat: THREE.Material;
  /** Maps a point of the 466px face box onto the head (head-local space). `lift` pushes it out of the surface. */
  headPoint(x: number, y: number, lift: number, out: THREE.Vector3): THREE.Vector3;
}

export interface PropsFrame {
  objectState: ActiveObjectRenderState | null | undefined;
  behaviorState: SocioBehaviorState;
  t: number;
  dt: number;
  /** grip of the hand holding the prop, e.g. 'toast' raises the bottle to the side */
  grip?: string | null;
}

export interface SocioProps {
  update(frame: PropsFrame): void;
  dispose(): void;
}

function radialTexture(inner: string, outer: string, size = 64): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, inner);
  gr.addColorStop(1, outer);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

function letterTexture(letter: string, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.font = '900 104px system-ui, -apple-system, Segoe UI, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 10;
  g.strokeStyle = '#000';
  g.strokeText(letter, 64, 70);
  g.fillStyle = color;
  g.fillText(letter, 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const smooth = (k: number) => k * k * (3 - 2 * k);

export function createSocioProps(ctx: PropsContext): SocioProps {
  const { head, scene, orangeMat } = ctx;
  const disposables: { dispose(): void }[] = [];
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();

  // ---------- beer bottle (amber glass, orange label, black cap) ----------
  const bottle = new THREE.Group();
  {
    const pts: THREE.Vector2[] = [];
    const prof: [number, number][] = [
      [0, -0.3], [0.11, -0.3], [0.125, -0.27], [0.125, 0.05], [0.1, 0.13], [0.05, 0.2], [0.045, 0.34], [0.05, 0.36], [0, 0.36],
    ];
    prof.forEach(([r, y]) => pts.push(new THREE.Vector2(r, y)));
    const glassGeo = new THREE.LatheGeometry(pts, 40);
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#6b2f07', roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05,
      emissive: '#3a1400', emissiveIntensity: 0.35, envMapIntensity: 0.6,
    });
    const glass = new THREE.Mesh(glassGeo, glassMat);
    const labelGeo = new THREE.CylinderGeometry(0.128, 0.128, 0.16, 40, 1, true);
    const label = new THREE.Mesh(labelGeo, orangeMat);
    label.position.y = -0.1;
    const capGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.035, 20);
    const capMat = new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.4, metalness: 0.6 });
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.y = 0.37;
    bottle.add(glass, label, cap);
    disposables.push(glassGeo, glassMat, labelGeo, capGeo, capMat);
  }
  bottle.visible = false;
  head.add(bottle);

  // ---------- coffee mug (white, orange band, handle) ----------
  const mug = new THREE.Group();
  {
    const bodyGeo = new THREE.CylinderGeometry(0.15, 0.13, 0.26, 40, 1, true);
    const white = new THREE.MeshPhysicalMaterial({ color: '#f1ede6', roughness: 0.35, clearcoat: 0.6, side: THREE.DoubleSide });
    const body = new THREE.Mesh(bodyGeo, white);
    const baseGeo = new THREE.CircleGeometry(0.13, 32);
    const base = new THREE.Mesh(baseGeo, white);
    base.rotation.x = Math.PI / 2;
    base.position.y = -0.13;
    const coffeeGeo = new THREE.CircleGeometry(0.14, 32);
    const coffeeMat = new THREE.MeshStandardMaterial({ color: '#2a160a', roughness: 0.2 });
    const coffee = new THREE.Mesh(coffeeGeo, coffeeMat);
    coffee.rotation.x = -Math.PI / 2;
    coffee.position.y = 0.09;
    const bandGeo = new THREE.CylinderGeometry(0.152, 0.146, 0.05, 40, 1, true);
    const band = new THREE.Mesh(bandGeo, orangeMat);
    band.position.y = 0.03;
    const handleGeo = new THREE.TorusGeometry(0.07, 0.022, 12, 24, Math.PI * 1.25);
    const handle = new THREE.Mesh(handleGeo, white);
    handle.rotation.z = -Math.PI * 0.62;
    handle.position.set(-0.16, 0, 0);
    mug.add(body, base, coffee, band, handle);
    disposables.push(bodyGeo, white, baseGeo, coffeeGeo, coffeeMat, bandGeo, handleGeo);
  }
  mug.visible = false;
  head.add(mug);

  // ---------- sunglasses (black glossy lenses, orange brow bar) ----------
  const glasses = new THREE.Group();
  const lensGeo = new RoundedBoxGeometry(0.54, 0.34, 0.05, 4, 0.12);
  const lensMat = new THREE.MeshPhysicalMaterial({ color: '#050505', roughness: 0.05, clearcoat: 1, envMapIntensity: 1.2 });
  const lensL = new THREE.Mesh(lensGeo, lensMat);
  const lensR = new THREE.Mesh(lensGeo, lensMat);
  const barGeo = new RoundedBoxGeometry(1.25, 0.06, 0.06, 2, 0.025);
  const bar = new THREE.Mesh(barGeo, orangeMat);
  glasses.add(lensL, lensR, bar);
  glasses.visible = false;
  head.add(glasses);
  disposables.push(lensGeo, lensMat, barGeo);

  // ---------- puffs: coffee steam + sneeze cloud (sprites in world space) ----------
  const puffTex = radialTexture('rgba(240,238,234,0.9)', 'rgba(240,238,234,0)');
  disposables.push(puffTex);
  const makeSprites = (n: number, tex: THREE.Texture, color = '#ffffff') =>
    Array.from({ length: n }, () => {
      const m = new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false, opacity: 0 });
      const sp = new THREE.Sprite(m);
      sp.visible = false;
      scene.add(sp);
      disposables.push(m);
      return sp;
    });
  const steam = makeSprites(8, puffTex);
  const sneeze = makeSprites(10, puffTex);

  // ---------- sleep Zs ----------
  const zTex = letterTexture('Z', '#ff7900');
  disposables.push(zTex);
  const zs = makeSprites(3, zTex);

  // ---------- confetti (instanced orange / white / black chips) ----------
  const CONFETTI = 70;
  const chipGeo = new THREE.PlaneGeometry(0.1, 0.065);
  const chipMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true });
  const confetti = new THREE.InstancedMesh(chipGeo, chipMat, CONFETTI);
  confetti.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const palette = [new THREE.Color('#ff7900'), new THREE.Color('#ffffff'), new THREE.Color('#ff9a3c'), new THREE.Color('#ffd3a8')];
  const seeds = Array.from({ length: CONFETTI }, (_, i) => ({
    a: Math.random() * Math.PI * 2,
    v: 1.1 + Math.random() * 1.4,
    up: 0.25 + Math.random() * 0.7,
    spin: (Math.random() - 0.5) * 18,
    ax: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
    delay: Math.random() * 0.12,
    color: palette[i % palette.length],
  }));
  seeds.forEach((s, i) => confetti.setColorAt(i, s.color));
  confetti.visible = false;
  confetti.frustumCulled = false;
  scene.add(confetti);
  disposables.push(chipGeo, chipMat, confetti);
  const confettiOrigin = new THREE.Vector3();
  let confettiT = -1;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();

  // smoothed opacity per prop so entries/exits never pop
  const fade = { bottle: 0, mug: 0, glasses: 0 };
  let zT = 0;

  function placeOnHead(obj: THREE.Object3D, o: ActiveObjectRenderState, lift: number, scale: number) {
    ctx.headPoint(o.x, o.y, lift, tmp);
    obj.position.copy(tmp);
    obj.rotation.set(0, 0, (-o.rotationDeg * Math.PI) / 180);
    obj.scale.setScalar(scale * Math.max(0.3, o.scale));
  }

  function setOpacity(obj: THREE.Object3D, a: number) {
    obj.visible = a > 0.02;
    obj.traverse((c) => {
      const m = (c as THREE.Mesh).material as THREE.Material | undefined;
      if (!m || m === orangeMat) return;
      m.transparent = a < 0.999;
      m.opacity = a;
    });
  }

  function update(f: PropsFrame) {
    const o = f.objectState && f.objectState.visible ? f.objectState : null;
    const slug = o?.slug ?? null;
    const k = 1 - Math.exp(-f.dt * 14);

    // bottle
    fade.bottle += ((slug === 'beer_bottle' ? o!.opacity : 0) - fade.bottle) * k;
    if (slug === 'beer_bottle') {
      placeOnHead(bottle, o!, 0.45, 1.3);
      if (f.grip === 'toast') {
        // cheers: bottle raised up and out to the side, not in front of the face
        bottle.position.x += 0.55;
        bottle.position.y += 0.35;
        bottle.position.z = 0.75;
        bottle.rotation.x = 0;
      } else {
        // tip the neck toward the face while sipping (more tilt -> more toward the mouth)
        bottle.rotation.x = -Math.min(0.5, Math.abs(o!.rotationDeg) / 110);
      }
    }
    setOpacity(bottle, fade.bottle);
    bottle.visible = fade.bottle > 0.02;

    // mug + steam
    fade.mug += ((slug === 'coffee_cup' ? o!.opacity : 0) - fade.mug) * k;
    if (slug === 'coffee_cup') {
      placeOnHead(mug, o!, 0.5, 1.25);
      mug.rotation.y = 0.5;
    }
    setOpacity(mug, fade.mug);
    const steamOn = slug === 'coffee_cup' && o!.effectKind === 'coffee_steam';
    mug.updateWorldMatrix(true, false);
    steam.forEach((sp, i) => {
      if (!steamOn && fade.mug < 0.05) { sp.visible = false; return; }
      const life = (f.t * 0.45 + i / steam.length) % 1;
      tmp2.set(Math.sin(life * 7 + i * 2) * 0.05 * (1 + life), 0.16 + life * 0.75, 0);
      mug.localToWorld(tmp2);
      sp.position.copy(tmp2);
      const s = 0.08 + life * 0.28;
      sp.scale.set(s, s, 1);
      sp.visible = true;
      (sp.material as THREE.SpriteMaterial).opacity = (steamOn ? 0.32 : 0.32 * fade.mug) * Math.sin(life * Math.PI);
    });

    // sunglasses: lenses sit on the eyes, follow the head curvature
    fade.glasses += ((slug === 'sunglasses' ? o!.opacity : 0) - fade.glasses) * k;
    if (slug === 'sunglasses') {
      ctx.headPoint(233, o!.y, 0.0, tmp);
      glasses.position.set(0, tmp.y, 0);
      glasses.rotation.set(0, 0, (-o!.rotationDeg * Math.PI) / 180);
      ctx.headPoint(162, 186, 0.06, tmp2);
      lensL.position.set(tmp2.x, 0, tmp2.z);
      lensL.rotation.y = Math.atan2(tmp2.x, tmp2.z) * 0.9;
      ctx.headPoint(304, 186, 0.06, tmp2);
      lensR.position.set(tmp2.x, 0, tmp2.z);
      lensR.rotation.y = Math.atan2(tmp2.x, tmp2.z) * 0.9;
      ctx.headPoint(233, 140, 0.08, tmp2);
      bar.position.set(0, 0.16, tmp2.z - 0.02);
    }
    setOpacity(glasses, fade.glasses);

    // sneeze cloud: puffs burst out of the mouth toward the viewer
    const sneezeOn = slug === 'reaction_cloud' && o!.effectKind === 'sneeze_cloud';
    if (sneezeOn) head.updateWorldMatrix(true, false);
    sneeze.forEach((sp, i) => {
      if (!sneezeOn) { sp.visible = false; return; }
      const p = smooth(Math.min(1, o!.effectProgress * 1.2));
      const a = (i / sneeze.length) * Math.PI * 2;
      ctx.headPoint(233, 318, 0.2 + p * 1.1, tmp2);
      tmp2.x += Math.cos(a) * p * 0.75 + p * 0.25;
      tmp2.y += Math.sin(a) * p * 0.45;
      head.localToWorld(tmp2);
      sp.position.copy(tmp2);
      const s = 0.3 + p * 0.75 + (i % 3) * 0.08;
      sp.scale.set(s, s, 1);
      sp.visible = true;
      (sp.material as THREE.SpriteMaterial).opacity = Math.min(1, 0.95 * o!.opacity);
    });

    // sleep Zs: during the sleep event bubble and whenever SOCIO is asleep
    const asleep = f.behaviorState === 'SLEEPING' || (slug === 'reaction_cloud' && o!.effectKind === 'sleep_bubble');
    zT = asleep ? Math.min(1, zT + f.dt * 0.8) : Math.max(0, zT - f.dt * 2);
    if (zT > 0) head.updateWorldMatrix(true, false);
    zs.forEach((sp, i) => {
      if (zT <= 0) { sp.visible = false; return; }
      const life = (f.t * 0.28 + i / zs.length) % 1;
      tmp2.set(0.55 + life * 0.45 + Math.sin(life * 6 + i) * 0.06, 0.55 + life * 0.75, 0.55);
      head.localToWorld(tmp2);
      sp.position.copy(tmp2);
      const s = 0.22 + life * 0.26;
      sp.scale.set(s, s, 1);
      sp.visible = true;
      (sp.material as THREE.SpriteMaterial).opacity = zT * Math.sin(life * Math.PI) * 0.95;
      (sp.material as THREE.SpriteMaterial).rotation = -0.25 + Math.sin(life * 4) * 0.12;
    });

    // confetti burst: starts when the event starts, then falls with gravity and spin
    const confettiOn = slug === 'celebration_confetti';
    if (confettiOn && confettiT < 0) {
      confettiT = 0;
      head.updateWorldMatrix(true, false);
      confettiOrigin.set(0, 0.55, 0.6);
      head.localToWorld(confettiOrigin);
    }
    if (confettiT >= 0) {
      confettiT += f.dt;
      const life = 3.2;
      if (confettiT > life && !confettiOn) {
        confettiT = -1;
        confetti.visible = false;
      } else {
        confetti.visible = true;
        const fadeOut = Math.min(1, Math.max(0, (life - confettiT) / 0.6));
        chipMat.opacity = fadeOut;
        seeds.forEach((s, i) => {
          const tt = Math.max(0, confettiT - s.delay);
          const drag = 1 - Math.exp(-tt * 1.8);
          const x = Math.cos(s.a) * s.v * drag * 0.9;
          const z = Math.sin(s.a) * s.v * drag * 0.35 + 0.4 * drag;
          const y = s.up * drag - 0.7 * tt * tt;
          tmp2.set(confettiOrigin.x + x, confettiOrigin.y + y, confettiOrigin.z + z);
          q.setFromAxisAngle(s.ax, s.spin * tt);
          const scl = tt <= 0 ? 0.001 : 1;
          sc.set(scl, scl, scl);
          m4.compose(tmp2, q, sc);
          confetti.setMatrixAt(i, m4);
        });
        confetti.instanceMatrix.needsUpdate = true;
      }
    }
  }

  return {
    update,
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
}
