import * as THREE from 'three';
import type { StateFxFrame } from '../../engine/stateFx.ts';

/**
 * 3D effects of the 6 state animations: floating hearts, KO stars, sweat drops,
 * hiccup bubbles, the pixel "pota" and a disco light. Body motion (sway, fall,
 * bounce) is applied by the robot scene itself from the same StateFxFrame.
 */

export interface StateFx3D {
  update(fx: StateFxFrame | null | undefined, dt: number): void;
  dispose(): void;
}

type HeadPointFn = (x: number, y: number, lift: number, out: THREE.Vector3) => THREE.Vector3;

function spriteTexture(draw: (g: CanvasRenderingContext2D, s: number) => void, size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  draw(g, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawHeart(g: CanvasRenderingContext2D, s: number, color: string) {
  const cx = s / 2, cy = s / 2, h = s * 0.42;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(cx, cy + h * 0.9);
  g.bezierCurveTo(cx - h * 1.6, cy - h * 0.1, cx - h * 0.9, cy - h * 1.3, cx, cy - h * 0.45);
  g.bezierCurveTo(cx + h * 0.9, cy - h * 1.3, cx + h * 1.6, cy - h * 0.1, cx, cy + h * 0.9);
  g.fill();
}

function drawStar(g: CanvasRenderingContext2D, s: number, color: string) {
  g.fillStyle = color;
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const r = (i % 2 === 0 ? 0.46 : 0.2) * s;
    const x = s / 2 + Math.cos(a) * r, y = s / 2 + Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.closePath();
  g.fill();
}

export function createStateFx3D(opts: { scene: THREE.Scene; head: THREE.Group; headPoint: HeadPointFn }): StateFx3D {
  const { scene, head, headPoint } = opts;
  const disposables: { dispose(): void }[] = [];
  const v = new THREE.Vector3();

  const texHeartRed = spriteTexture((g, s) => drawHeart(g, s, '#ff4d6d'));
  const texHeartOrange = spriteTexture((g, s) => drawHeart(g, s, '#ff7900'));
  const texStarGold = spriteTexture((g, s) => drawStar(g, s, '#ffb020'));
  const texStarWhite = spriteTexture((g, s) => drawStar(g, s, '#ffffff'));
  const texSweat = spriteTexture((g, s) => {
    g.fillStyle = '#3fa9f5';
    g.beginPath();
    g.moveTo(s / 2, s * 0.08);
    g.quadraticCurveTo(s * 0.12, s * 0.62, s / 2, s * 0.9);
    g.quadraticCurveTo(s * 0.88, s * 0.62, s / 2, s * 0.08);
    g.fill();
  });
  const texBubble = spriteTexture((g, s) => {
    g.strokeStyle = '#ffffff';
    g.lineWidth = s * 0.08;
    g.beginPath();
    g.arc(s / 2, s / 2, s * 0.36, 0, Math.PI * 2);
    g.stroke();
  });
  const texHic = spriteTexture((g, s) => {
    g.fillStyle = '#ffffff';
    g.font = `800 ${Math.round(s * 0.42)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('hic', s / 2, s / 2);
  });
  const greens = ['#7bd389', '#9bd56b', '#c8e68f'];
  const texSpew = greens.map((c) =>
    spriteTexture((g, s) => {
      g.fillStyle = c;
      g.beginPath();
      g.roundRect(s * 0.15, s * 0.15, s * 0.7, s * 0.7, s * 0.14);
      g.fill();
    }, 32)
  );
  disposables.push(texHeartRed, texHeartOrange, texStarGold, texStarWhite, texSweat, texBubble, texHic, ...texSpew);

  function makeSprites(n: number, pick: (i: number) => THREE.Texture, parent: THREE.Object3D): THREE.Sprite[] {
    const out: THREE.Sprite[] = [];
    for (let i = 0; i < n; i++) {
      const mat = new THREE.SpriteMaterial({ map: pick(i), transparent: true, depthWrite: false, opacity: 0 });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      sp.renderOrder = 5;
      parent.add(sp);
      out.push(sp);
      disposables.push(mat);
    }
    return out;
  }

  // head-local effects follow every tilt/fall of the head
  const stars = makeSprites(5, (i) => (i % 2 === 0 ? texStarGold : texStarWhite), head);
  const sweat = makeSprites(2, () => texSweat, head);
  const hicBubble = makeSprites(1, () => texBubble, head)[0];
  const hicText = makeSprites(1, () => texHic, head)[0];
  const spew = makeSprites(18, (i) => texSpew[i % 3], head);
  // world-space hearts rise from the body
  const hearts = makeSprites(6, (i) => (i % 2 === 0 ? texHeartRed : texHeartOrange), scene);

  // disco: a coloured light that orbits the robot
  const disco = new THREE.PointLight('#ff7900', 0, 9, 1.6);
  const disco2 = new THREE.PointLight('#b983ff', 0, 9, 1.6);
  scene.add(disco, disco2);

  const set = (sp: THREE.Sprite, on: boolean, opacity = 1) => {
    sp.visible = on && opacity > 0.01;
    (sp.material as THREE.SpriteMaterial).opacity = opacity;
  };

  function update(fx: StateFxFrame | null | undefined, _dt: number) {
    const time = fx?.time ?? 0;

    // ---- KO stars orbiting over the head ----
    const starsK = fx?.stars ?? 0;
    stars.forEach((sp, i) => {
      const a = time * 3 + (i / stars.length) * Math.PI * 2;
      sp.position.set(Math.cos(a) * 1.05, 1.12 + Math.sin(a * 2) * 0.05, Math.sin(a) * 0.55 + 0.25);
      const s = 0.2 + (i % 2) * 0.06;
      sp.scale.set(s, s, 1);
      set(sp, starsK > 0.01, starsK);
    });

    // ---- sweat drops ----
    const sweatK = fx?.sweat ?? 0;
    sweat.forEach((sp, i) => {
      const life = (time * 0.75 + i * 0.5) % 1;
      headPoint(i === 0 ? 380 : 88, 110 + life * 110, 0.12, v);
      sp.position.copy(v);
      sp.scale.set(0.16, 0.22, 1);
      set(sp, sweatK > 0.01, sweatK * (1 - life));
    });

    // ---- hiccup bubble ----
    const hic = fx?.hic ?? 0;
    headPoint(350, 250 - hic * 60, 0.25, v);
    hicBubble.position.copy(v);
    hicBubble.scale.setScalar(0.16 + hic * 0.1);
    set(hicBubble, hic > 0.01, hic);
    headPoint(395, 205 - hic * 60, 0.3, v);
    hicText.position.copy(v);
    hicText.scale.set(0.38, 0.38, 1);
    set(hicText, hic > 0.01, hic);

    // ---- the pota: green pixels pouring out of the mouth ----
    const spewK = fx?.spew ?? 0;
    spew.forEach((sp, i) => {
      const life = (time * 1.6 + i / spew.length) % 1;
      const spread = (i % 5) - 2;
      headPoint(233 + spread * 10, 310, 0.18, v);
      sp.position.set(
        v.x + spread * life * 0.18,
        v.y - life * 1.1 - life * life * 0.6,
        v.z + life * 0.75
      );
      const s = 0.07 + (i % 3) * 0.025;
      sp.scale.set(s, s, 1);
      set(sp, spewK > 0.01, spewK * (1 - life * 0.5));
    });

    // ---- floating hearts ----
    const heartsK = fx?.floatHearts ?? 0;
    hearts.forEach((sp, i) => {
      const life = (time * 0.42 + i / hearts.length) % 1;
      const side = i % 2 === 0 ? -1 : 1;
      sp.position.set(side * (1.3 + Math.sin(life * 7 + i) * 0.12), -0.5 + life * 2.4, 0.6);
      const s = 0.22 + life * 0.14;
      sp.scale.set(s, s, 1);
      set(sp, heartsK > 0.01, heartsK * Math.min(1, life * 5) * (1 - life));
    });

    // ---- disco lights ----
    const discoK = fx?.disco ?? 0;
    disco.intensity = discoK * 22;
    disco2.intensity = discoK * 16;
    disco.position.set(Math.cos(time * 2.2) * 3, 1.6, Math.sin(time * 2.2) * 3 + 1.5);
    disco2.position.set(Math.cos(time * 2.2 + Math.PI) * 3, 0.4, Math.sin(time * 2.2 + Math.PI) * 3 + 1.5);
  }

  return {
    update,
    dispose() {
      scene.remove(disco, disco2);
      disposables.forEach((d) => d.dispose());
    },
  };
}
