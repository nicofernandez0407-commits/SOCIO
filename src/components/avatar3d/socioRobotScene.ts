import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { SocioBehaviorState } from '../../../shared/types.ts';
import type { FaceMorphPose } from '../../engine/ExpressionManager.ts';
import type { HandPoseState } from '../../engine/HandEngine.ts';
import type { ActiveObjectRenderState } from '../../engine/CharacterEventsEngine.ts';
import type { SmokingRenderFrame } from '../../engine/smoking/SmokingSequenceManager.ts';
import { computeMouthAnchor } from '../avatar/CigaretteRenderer.tsx';
import { drawFaceToCanvas } from './faceCanvas.ts';
import { createSocioProps } from './socioProps.ts';
import { createStateFx3D } from './stateFx3d.ts';
import type { StateFxFrame } from '../../engine/stateFx.ts';

/**
 * SOCIO 3D: glossy black designer-toy robot (big round head, floating egg body,
 * mitten hands, orange chest screen). The face is SOCIO's real eye/mouth geometry,
 * redrawn every frame from the spring pose, so all 2D expressions work unchanged.
 */

const ORANGE = new THREE.Color('#ff7900');
const UP = new THREE.Vector3(0, 1, 0);
const WISP = 8;
const FACE_TEX_SIZE = 512;
const FACE_SPAN = 1.95; // head units covered by the 466px face box
const FACE_CENTER_Y = -0.06;

export interface SocioFrameInput {
  pose: FaceMorphPose;
  behaviorState: SocioBehaviorState;
  mouthOpenness: number; // 0..1
  inputLevel: number; // 0..1
  isPlayingAudio: boolean;
  isMicActive: boolean;
  smoking: boolean;
  screenOff: boolean;
  /** Hand pose from the shared HandEngine (same one the 2D face uses), or null. */
  handPose?: HandPoseState | null;
  /** Prop/effect state from CharacterEventsEngine (beer, coffee, glasses, confetti...). */
  objectState?: ActiveObjectRenderState | null;
  /** Full smoking sequence frame (slide-in, ember, real smoke particles), or null. */
  smokingFrame?: SmokingRenderFrame | null;
  faceShakeX?: number;
  faceShakeY?: number;
  /** Active character event, if any (used for small body accents such as the sneeze jolt). */
  eventId?: string | null;
  /** Body/screen effects of the state animations (borracho, pota, KO, miedo, amor, fiesta). */
  stateFx?: StateFxFrame | null;
}

export interface SocioRobotScene {
  readonly canvas: HTMLCanvasElement;
  resize(width: number, height: number, pixelRatio: number): void;
  frame(input: SocioFrameInput, dt: number): void;
  boop(): void;
  dispose(): void;
}

type HandPose = { x: number; y: number; z: number; rz: number; rx: number };

const HAND_REST: [HandPose, HandPose] = [
  { x: -1.05, y: -0.62, z: 0.2, rz: -0.35, rx: 0 },
  { x: 1.05, y: -0.62, z: 0.2, rz: 0.35, rx: 0 },
];

function handTargets(state: SocioBehaviorState, t: number, talk: number, smoking: boolean): [HandPose, HandPose] {
  const [l, r] = HAND_REST.map((h) => ({ ...h })) as [HandPose, HandPose];
  const sway = Math.sin(t * 1.3) * 0.03;
  l.y += sway;
  r.y -= sway;
  switch (state) {
    case 'CELEBRATING':
      l.x = -1.3; l.y = 0.5 + Math.sin(t * 9) * 0.08; l.rz = -2.5;
      r.x = 1.3; r.y = 0.5 + Math.cos(t * 9) * 0.08; r.rz = 2.5;
      break;
    case 'LAUGHING':
      l.y += Math.abs(Math.sin(t * 10)) * 0.12; r.y += Math.abs(Math.cos(t * 10)) * 0.12;
      l.x = -1.15; r.x = 1.15;
      break;
    case 'THINKING':
      l.x = -0.55; l.y = -0.05; l.z = 0.95; l.rz = -1.2; l.rx = 0.6;
      break;
    case 'SURPRISED':
    case 'EVENT_INTERRUPT':
      l.x = -1.3; l.y = 0.05; l.rz = -1.4; r.x = 1.3; r.y = 0.05; r.rz = 1.4;
      break;
    case 'LISTENING':
      // attentive: hands a bit forward and up, like leaning in to hear
      l.x = -0.95; l.y = -0.5; l.z = 0.45; l.rz = -0.6;
      r.x = 0.95; r.y = -0.5; r.z = 0.45; r.rz = 0.6;
      break;
    case 'TEASING':
      // chulería: right hand on the hip, left one relaxed
      r.x = 0.98; r.y = -0.98; r.z = 0.2; r.rz = 2.3;
      l.y += Math.sin(t * 2.4) * 0.04;
      break;
    case 'ERROR':
    case 'OFFLINE':
      l.y = -0.86; r.y = -0.86; l.x = -0.98; r.x = 0.98; l.rz = -0.1; r.rz = 0.1;
      break;
    case 'RECONNECTING':
      r.x = 1.08; r.y = 0.7; r.z = 0.45; r.rz = 2.4; // hand at the side of the head, 'one sec...'
      break;
    case 'SLEEPING':
    case 'REST_MODE':
      l.y = -0.8; r.y = -0.8; l.x = -0.98; r.x = 0.98;
      break;
    case 'DRUNK':
      // brazos flojos que se balancean
      l.x = -1.12; l.y = -0.7 + Math.sin(t * 1.7) * 0.12; l.rz = -0.6 + Math.sin(t * 1.7) * 0.4;
      r.y = -0.7 - Math.sin(t * 1.7) * 0.12;
      break;
    case 'SICK':
      // una mano a la tripa, la otra a la boca
      l.x = -0.55; l.y = -0.95; l.z = 0.85; l.rz = -1.3;
      r.x = 0.62; r.y = -0.05; r.z = 1.0; r.rz = 1.6; r.rx = 0.4;
      break;
    case 'KO':
      l.x = -1.2; l.y = -0.95; l.rz = -0.2; r.x = 1.2; r.y = -0.95; r.rz = 0.2;
      break;
    case 'SCARED':
      // manos a la cara, temblando
      l.x = -0.92 + Math.sin(t * 55) * 0.02; l.y = 0.15; l.z = 0.85; l.rz = -1.9;
      r.x = 0.92 + Math.cos(t * 51) * 0.02; r.y = 0.15; r.z = 0.85; r.rz = 1.9;
      break;
    case 'IN_LOVE':
      // manos juntas bajo la barbilla
      l.x = -0.28; l.y = -0.32; l.z = 1.05; l.rz = -1.2;
      r.x = 0.28; r.y = -0.32; r.z = 1.05; r.rz = 1.2;
      break;
    case 'SPEAKING':
      r.y += Math.sin(t * 5.5) * 0.1 * (0.4 + talk); r.rz = 0.35 + Math.sin(t * 5.5) * 0.25;
      l.y += Math.cos(t * 4.2) * 0.06 * (0.4 + talk);
      break;
    default:
      break;
  }
  void smoking;
  return [l, r];
}

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

export function createSocioRobotScene(): SocioRobotScene {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.03);
  scene.environment = envRT.texture;

  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  camera.position.set(0, 0.85, 11.2);
  camera.lookAt(0, -0.2, 0);

  const key = new THREE.DirectionalLight('#fff4ea', 1.3);
  key.position.set(-3, 5, 5);
  const rim = new THREE.DirectionalLight('#ff8a2a', 3.0);
  rim.position.set(4, 2, -4);
  const rim2 = new THREE.DirectionalLight('#ff7900', 1.4);
  rim2.position.set(-4, 1, -3);
  scene.add(key, rim, rim2, new THREE.HemisphereLight('#ffffff', '#2a1a10', 0.18));

  const black = new THREE.MeshPhysicalMaterial({ color: '#0b0b0c', roughness: 0.45, clearcoat: 0.45, clearcoatRoughness: 0.3, envMapIntensity: 0.14 });
  const blackBody = new THREE.MeshPhysicalMaterial({ color: '#111113', roughness: 0.47, clearcoat: 0.45, clearcoatRoughness: 0.3, envMapIntensity: 0.14 });
  const orangeMat = new THREE.MeshPhysicalMaterial({ color: ORANGE, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
  const disposables: { dispose(): void }[] = [black, blackBody, orangeMat, envRT, pmrem];

  const bot = new THREE.Group();
  scene.add(bot);

  // ---- head ----
  const headGeo = new THREE.SphereGeometry(1, 128, 96);
  {
    const p = headGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let y = p.getY(i);
      if (y < -0.45) y = -0.45 + (y + 0.45) * 0.6;
      p.setXYZ(i, p.getX(i) * 1.15, y * 0.97, p.getZ(i));
    }
    headGeo.computeVertexNormals();
  }
  const head = new THREE.Group();
  head.position.y = 0.55;
  bot.add(head);
  head.add(new THREE.Mesh(headGeo, black));

  // ---- face decal (planar projection on the front of the head) ----
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = faceCanvas.height = FACE_TEX_SIZE;
  const faceCtx = faceCanvas.getContext('2d')!;
  const faceTex = new THREE.CanvasTexture(faceCanvas);
  faceTex.colorSpace = THREE.SRGBColorSpace;
  faceTex.anisotropy = 4;
  const faceGeo = headGeo.clone();
  faceGeo.scale(1.003, 1.003, 1.003);
  {
    const p = faceGeo.attributes.position;
    const uv = faceGeo.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const front = p.getZ(i) > 0.2;
      uv.setXY(
        i,
        front ? p.getX(i) / FACE_SPAN + 0.5 : -1,
        front ? (p.getY(i) - FACE_CENTER_Y) / FACE_SPAN + 0.5 : -1
      );
    }
  }
  const faceMat = new THREE.MeshPhysicalMaterial({
    color: '#000000', emissive: '#ffffff', emissiveMap: faceTex, emissiveIntensity: 1.35,
    transparent: true, depthWrite: false, roughness: 0.3,
  });
  faceMat.onBeforeCompile = (shader) => {
    shader.uniforms.uFace = { value: faceTex };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\nuniform sampler2D uFace;')
      .replace(
        '#include <alphatest_fragment>',
        'diffuseColor.a = (vEmissiveMapUv.x < 0.0 || vEmissiveMapUv.y < 0.0) ? 0.0 : texture2D(uFace, vEmissiveMapUv).a;'
      );
  };
  const face = new THREE.Mesh(faceGeo, faceMat);
  face.renderOrder = 2;
  head.add(face);
  disposables.push(headGeo, faceGeo, faceTex, faceMat);

  /** 466px face-box point -> head-local point on (or `lift` units out of) the head surface. */
  function headPoint(x: number, y: number, lift: number, out: THREE.Vector3): THREE.Vector3 {
    const hx = (x / 466 - 0.5) * FACE_SPAN;
    let hy = FACE_CENTER_Y + (0.5 - y / 466) * FACE_SPAN;
    const nx = hx / 1.15;
    // the jaw is flattened below -0.45, undo that for the surface depth lookup
    const ny = hy < -0.45 ? (-0.45 + (hy + 0.45) / 0.6) / 0.97 : hy / 0.97;
    const r2 = nx * nx + ny * ny;
    const z = r2 < 1 ? Math.sqrt(1 - r2) : 0;
    hy = Math.max(-1.2, Math.min(1.4, hy));
    return out.set(hx, hy, z + lift);
  }

  // ---- egg body ----
  const bodyGeo = new THREE.SphereGeometry(1, 96, 72);
  {
    const p = bodyGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const t = 1 - 0.22 * Math.max(0, -y);
      p.setXYZ(i, p.getX(i) * 0.84 * t, y * 0.86, p.getZ(i) * 0.8 * t);
    }
    bodyGeo.computeVertexNormals();
  }
  const body = new THREE.Mesh(bodyGeo, blackBody);
  body.position.y = -0.78;
  bot.add(body);
  disposables.push(bodyGeo);

  // ---- chest screen with live voice waveform ----
  const chestCanvas = document.createElement('canvas');
  chestCanvas.width = 256;
  chestCanvas.height = 150;
  const chestCtx = chestCanvas.getContext('2d')!;
  const chestTex = new THREE.CanvasTexture(chestCanvas);
  chestTex.colorSpace = THREE.SRGBColorSpace;
  const frameGeo = new RoundedBoxGeometry(0.86, 0.5, 0.08, 4, 0.1);
  const chestFrame = new THREE.Mesh(frameGeo, orangeMat);
  chestFrame.position.set(0, -0.74, 0.8);
  chestFrame.rotation.x = -0.18;
  const glassGeo = new RoundedBoxGeometry(0.72, 0.37, 0.04, 4, 0.06);
  const glassMat = new THREE.MeshPhysicalMaterial({ color: '#000', emissive: '#ffffff', emissiveMap: chestTex, emissiveIntensity: 1.1, roughness: 0.05, clearcoat: 1, envMapIntensity: 0.4 });
  const chestGlass = new THREE.Mesh(glassGeo, glassMat);
  chestGlass.position.set(0, -0.74, 0.845);
  chestGlass.rotation.x = -0.18;
  bot.add(chestFrame, chestGlass);
  disposables.push(frameGeo, glassGeo, glassMat, chestTex);
  const bars = new Float32Array(12);

  function drawChest(level: number, state: SocioBehaviorState, t: number, off: boolean) {
    const w = chestCanvas.width, h = chestCanvas.height;
    chestCtx.fillStyle = '#0b0b0c';
    chestCtx.fillRect(0, 0, w, h);
    chestCtx.strokeStyle = 'rgba(255,255,255,0.07)';
    chestCtx.lineWidth = 13;
    for (let x = -100; x < 350; x += 55) {
      chestCtx.beginPath(); chestCtx.moveTo(x, h); chestCtx.lineTo(x + 100, 0); chestCtx.stroke();
    }
    if (off) return;
    chestCtx.fillStyle = '#ff7900';
    if (state === 'THINKING') {
      for (let i = 0; i < 3; i++) {
        const ph = 0.5 + 0.5 * Math.sin(t * 5 - i * 0.9);
        chestCtx.globalAlpha = 0.35 + 0.65 * ph;
        chestCtx.beginPath();
        chestCtx.arc(w / 2 - 40 + i * 40, h / 2 - ph * 8, 11, 0, Math.PI * 2);
        chestCtx.fill();
      }
      chestCtx.globalAlpha = 1;
      return;
    }
    if (state === 'RECONNECTING') {
      chestCtx.strokeStyle = '#ff7900';
      chestCtx.lineWidth = 10;
      chestCtx.lineCap = 'round';
      chestCtx.beginPath();
      chestCtx.arc(w / 2, h / 2, 34, t * 5, t * 5 + Math.PI * 1.4);
      chestCtx.stroke();
      return;
    }
    if (state === 'ERROR' || state === 'OFFLINE') {
      const blink = state === 'ERROR' ? (Math.sin(t * 6) > -0.2 ? 1 : 0.25) : 0.45;
      chestCtx.globalAlpha = blink;
      chestCtx.font = '900 92px system-ui, sans-serif';
      chestCtx.textAlign = 'center';
      chestCtx.textBaseline = 'middle';
      chestCtx.fillText(state === 'ERROR' ? '!' : '×', w / 2, h / 2 + 4);
      chestCtx.globalAlpha = 1;
      return;
    }
    if (state === 'SLEEPING' || state === 'REST_MODE') {
      const a = 0.35 + 0.35 * (0.5 + 0.5 * Math.sin(t * 1.2));
      chestCtx.globalAlpha = a;
      chestCtx.fillRect(35, h / 2 - 2, w - 70, 4);
      chestCtx.globalAlpha = 1;
      return;
    }
    for (let i = 0; i < bars.length; i++) {
      const wobble = 0.5 + 0.5 * Math.sin(t * (6 + i * 0.7) + i * 1.7);
      const target = 0.08 + Math.min(1, level * 1.6) * (0.35 + 0.65 * wobble);
      bars[i] = lerp(bars[i], target, 0.35);
      const bh = Math.max(6, bars[i] * (h * 0.62));
      const x = 33 + i * 16.5;
      chestCtx.beginPath();
      chestCtx.roundRect(x, h / 2 - bh / 2, 9, bh, 4.5);
      chestCtx.fill();
    }
  }

  // ---- mitten hands ----
  function mitten(side: number) {
    const g = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.28, 48, 32), black);
    palm.scale.set(1, 0.85, 0.8);
    const thumb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 32, 24), black);
    thumb.position.set(-0.17, 0.17, 0.08);
    thumb.scale.set(1, 1.2, 0.9);
    g.add(palm, thumb);
    g.scale.set(0.85 * side, 0.85, 0.85);
    disposables.push(palm.geometry, thumb.geometry);
    return g;
  }
  const hands = [mitten(-1), mitten(1)];
  hands.forEach((h, i) => { const r = HAND_REST[i]; h.position.set(r.x, r.y, r.z); bot.add(h); });

  // ---- cigarette + ember + smoke (only while SMOKING) ----
  const cig = new THREE.Group();
  const paperGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.44, 16);
  const paper = new THREE.Mesh(paperGeo, new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.8 }));
  const filterGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.12, 16);
  const filter = new THREE.Mesh(filterGeo, orangeMat);
  filter.position.y = -0.28;
  const tipMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff4d00').multiplyScalar(4) });
  const tipGeo = new THREE.CylinderGeometry(0.036, 0.032, 0.04, 16);
  const tip = new THREE.Mesh(tipGeo, tipMat);
  tip.position.y = 0.24;
  cig.add(paper, filter, tip);
  // pivot at the filter end so it can sit in the mouth corner
  cig.children.forEach((c) => (c.position.y += 0.34));
  cig.visible = false;
  head.add(cig);
  const ember = new THREE.PointLight('#ff6a00', 0, 2.5, 2);
  ember.position.set(0, 0.6, 0);
  cig.add(ember);
  disposables.push(paperGeo, filterGeo, tipGeo, tipMat, paper.material as THREE.Material);

  const smokeCanvas = document.createElement('canvas');
  smokeCanvas.width = smokeCanvas.height = 64;
  {
    const g = smokeCanvas.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(225,222,218,0.75)');
    gr.addColorStop(1, 'rgba(225,222,218,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
  }
  const smokeTex = new THREE.CanvasTexture(smokeCanvas);
  const smoke: THREE.Sprite[] = [];
  for (let i = 0; i < 24; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: 0 }));
    sp.visible = false;
    scene.add(sp);
    smoke.push(sp);
    disposables.push(sp.material);
  }
  disposables.push(smokeTex);

  const props = createSocioProps({ head, scene, orangeMat, headPoint });
  disposables.push(props);
  const stateFx3d = createStateFx3D({ scene, head, headPoint });
  disposables.push(stateFx3d);

  // ---- soft floating shadow ----
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;
  {
    const g = shadowCanvas.getContext('2d')!;
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,121,0,0.22)');
    gr.addColorStop(1, 'rgba(255,121,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
  }
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  const shadowGeo = new THREE.PlaneGeometry(2.2, 2.2);
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false });
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.95;
  scene.add(shadow);
  disposables.push(shadowTex, shadowGeo, shadowMat);

  // ---- animation state ----
  let t = 0;
  let boopT = 0;
  let headYaw = 0, headPitch = 0, headRoll = 0, bob = 0, talkSmooth = 0, sleepK = 0;
  let lastChestDraw = -1;
  let hopT = 0, lean = 0, shakeK = 0, slump = 0, dimK = 0;
  let prevState: SocioBehaviorState | null = null;
  let cigSlide = 0;
  const v3 = new THREE.Vector3();
  const v3b = new THREE.Vector3();

  function frame(input: SocioFrameInput, dtRaw: number) {
    const dt = Math.min(0.05, Math.max(0.001, dtRaw));
    t += dt;
    const { pose, behaviorState } = input;
    const sleeping = behaviorState === 'SLEEPING' || behaviorState === 'REST_MODE';
    const down = behaviorState === 'OFFLINE' || behaviorState === 'ERROR';
    sleepK = lerp(sleepK, sleeping ? 1 : 0, 1 - Math.exp(-dt * 2));
    slump = lerp(slump, down ? 1 : 0, 1 - Math.exp(-dt * 3));
    dimK = lerp(dimK, behaviorState === 'OFFLINE' ? 1 : 0, 1 - Math.exp(-dt * 3));
    const talk = input.isPlayingAudio ? input.mouthOpenness : 0;
    talkSmooth = lerp(talkSmooth, talk, 1 - Math.exp(-dt * 12));

    // one-shot hops when something surprising / joyful starts
    if (behaviorState !== prevState) {
      // sneeze/hiccup build up first, their jolt comes from the face shake below
      const buildUp = input.eventId === 'sneeze' || input.eventId === 'hiccup';
      if ((behaviorState === 'SURPRISED' && !buildUp) || behaviorState === 'EVENT_INTERRUPT') hopT = 1;
      else if (behaviorState === 'CELEBRATING') hopT = 0.8;
      prevState = behaviorState;
    }
    hopT = Math.max(0, hopT - dt * 2.8);
    const hop = Math.sin((1 - hopT) * Math.PI) * (hopT > 0 ? 1 : 0);

    // face texture from the live spring pose
    const fx = input.stateFx ?? null;
    drawFaceToCanvas(faceCtx, pose, {
      blush: input.screenOff ? 0 : Math.min(1.4, 0.85 * (1 - dimK * 0.7) + (fx?.blush ?? 0) * 0.55),
      brightness: input.screenOff ? 0 : (1 - sleepK * 0.35) * (1 - dimK * 0.45) * (1 - (fx?.dim ?? 0) * 0.6),
      sickTint: fx?.sickTint ?? 0,
      heartEyes: fx?.heartEyes ?? 0,
      heartBeat: fx?.heartBeat ?? 0,
      spiralEyes: fx?.spiralEyes ?? 0,
      time: fx?.time ?? 0,
    });
    faceTex.needsUpdate = true;

    // float + breathe (slower and lower while sleeping or offline)
    const floatAmp = lerp(lerp(0.07, 0.025, sleepK), 0.015, slump);
    const floatSpeed = lerp(1.6, 0.7, Math.max(sleepK, slump));
    boopT = Math.max(0, boopT - dt * 2.6);
    const boop = Math.sin(boopT * Math.PI) * boopT;
    const laughing = behaviorState === 'LAUGHING';
    shakeK = lerp(shakeK, laughing ? 1 : behaviorState === 'CELEBRATING' ? 0.6 : 0, 1 - Math.exp(-dt * 6));
    const laughBounce = Math.abs(Math.sin(t * 11)) * 0.06 * shakeK;
    const shakeY = input.faceShakeY ?? 0;
    const shakeX = input.faceShakeX ?? 0;
    bot.position.x = shakeX * 0.006;
    bot.position.y = -shakeY * 0.012 + 0.12 + Math.sin(t * floatSpeed) * floatAmp - sleepK * 0.12 - slump * 0.16 - boop * 0.08 + hop * 0.22 + laughBounce;
    const breathe = 1 + Math.sin(t * floatSpeed * 1.3) * 0.012;
    const squashHop = hopT > 0.75 ? (hopT - 0.75) * 0.5 : 0; // tiny anticipation squash
    body.scale.set(1 + boop * 0.08 + squashHop, breathe - boop * 0.1 - squashHop + laughBounce * 0.6, 1 + boop * 0.08 + squashHop);
    head.scale.set(1 + boop * 0.06, 1 - boop * 0.08, 1 + boop * 0.06);
    const sh = Math.max(0.4, 1 - (bot.position.y - 0.12) * 1.2);
    shadow.scale.set(sh, sh, sh);
    (shadow.material as THREE.MeshBasicMaterial).opacity = 0.9 * sh;

    // head follows gaze / attitude of the expression
    const gazeX = (pose.leftEye.offsetX + pose.rightEye.offsetX) / 2;
    const gazeY = (pose.leftEye.offsetY + pose.rightEye.offsetY) / 2;
    const tilt = (pose.leftEye.tiltDeg + pose.rightEye.tiltDeg) / 2 + pose.mouth.tiltDeg;
    const k = 1 - Math.exp(-dt * 6);
    const listening = behaviorState === 'LISTENING';
    const teasing = behaviorState === 'TEASING';
    headYaw = lerp(headYaw, gazeX * 0.014, k);
    headPitch = lerp(headPitch, gazeY * 0.01 + sleepK * 0.18 + slump * 0.22, k);
    headRoll = lerp(
      headRoll,
      -tilt * 0.008 + pose.mouth.asymmetry * 0.003 + sleepK * 0.12 + (listening ? 0.1 : 0) + (teasing ? -0.06 : 0) + slump * 0.08,
      k
    );
    bob = lerp(bob, talkSmooth * 0.05, 1 - Math.exp(-dt * 18));
    const glitch = behaviorState === 'ERROR' && Math.sin(t * 3.1) > 0.92 ? Math.sin(t * 90) * 0.04 : 0;
    head.rotation.set(
      headPitch + Math.sin(t * 7) * talkSmooth * 0.03 + Math.sin(t * 22) * 0.025 * shakeK + (input.eventId === 'sneeze' ? Math.hypot(shakeX, shakeY) * 0.025 : 0),
      headYaw,
      headRoll + glitch
    );
    head.position.set(
      (input.faceShakeX ?? 0) * 0.004 + glitch * 0.5,
      0.55 + bob - (input.faceShakeY ?? 0) * 0.004,
      0
    );
    lean = lerp(lean, listening ? 0.1 : behaviorState === 'THINKING' ? -0.03 : 0, 1 - Math.exp(-dt * 4));
    // state animations: whole-body sway / fall / bounce, same curves as the 2D face
    const FX_UNIT = FACE_SPAN / 466;
    const fxTilt = ((fx?.tiltDeg ?? 0) * Math.PI) / 180;
    const sickLurch = fx?.id === 'vomit' ? (fx.dropY / 26) * 0.32 : 0;
    bot.rotation.set(
      lean + slump * 0.06 + sickLurch,
      headYaw * 0.35 + Math.sin(t * 0.5) * 0.04,
      (teasing ? Math.sin(t * 1.6) * 0.035 : 0) - fxTilt
    );
    if (fx) {
      bot.position.x += (fx.swayX ?? 0) * FX_UNIT;
      bot.position.y += (-(fx.dropY ?? 0) * (fx.id === 'faint' ? 1.15 : 1) + (fx.bounce ?? 0) * 1.6) * FX_UNIT;
      if (fx.id === 'party') {
        const sq = (fx.bounce / 14) * 0.06;
        body.scale.y *= 1 + sq;
        body.scale.x *= 1 - sq * 0.5;
      }
    }
    head.updateMatrix();

    // hands: event/smoking hand from the shared HandEngine wins over the state pose
    const [tl, tr] = handTargets(behaviorState, t, talkSmooth, false);
    const hp = input.handPose && input.handPose.visible && input.handPose.opacity > 0.05 ? input.handPose : null;
    const driven: [boolean, boolean] = [false, false];
    if (hp) {
      const idx = hp.mirror ? 0 : 1;
      const side = idx === 0 ? -1 : 1;
      const tgt = idx === 0 ? tl : tr;
      const rot = (-hp.rotationDeg * Math.PI) / 180;
      if (hp.grip === 'clap') {
        const off = Math.max(0.05, ((hp.x - 233) / 466) * FACE_SPAN * 1.3);
        tl.x = -off; tr.x = off; tl.y = tr.y = -0.26; tl.z = tr.z = 1.12;
        tl.rz = -1.45 - rot * 0.6; tr.rz = 1.45 + rot * 0.6; tl.rx = tr.rx = 0;
        driven[0] = driven[1] = true;
      } else {
        headPoint(hp.x, hp.y, 0.3, v3).applyMatrix4(head.matrix);
        let { x, y, z } = v3;
        if (hp.grip === 'wave') { x = side * Math.max(Math.abs(x) + 0.55, 1.4); y += 0.55; z = 0.5; }
        else if (hp.grip === 'toast') { x += side * 0.5; y += 0.3; z = 0.8; } // stays with the raised bottle
        else if (hp.grip === 'cigar') { x += side * 0.5; y -= 0.34; z = Math.max(z, 0.9); } // hold it by the side, never over the mouth
        else if (hp.grip === 'scratch') { x = side * Math.max(Math.abs(x), 1.02); z = 0.55; }
        else if (hp.grip === 'glasses') { x = side * Math.max(Math.abs(x), 1.12); z = 0.55; }
        tgt.x = x; tgt.y = y; tgt.z = Math.max(0.35, z);
        tgt.rz = side * 0.35 + rot * (hp.grip === 'wave' ? 1.8 : 0.8) + (hp.grip === 'wave' ? side * 0.6 : 0);
        tgt.rx = hp.grip === 'cigar' ? 0.2 : 0;
        driven[idx] = true;
      }
    } else if (input.smoking) {
      // legacy fallback (no hand pose): hold the cigarette by the face
      tr.x = 1.02; tr.y = -0.05; tr.z = 0.55; tr.rz = 1.2; tr.rx = 0.3;
    }
    for (let i = 0; i < 2; i++) {
      const h = hands[i];
      const tgt = i === 0 ? tl : tr;
      const hk = 1 - Math.exp(-dt * (driven[i] ? 14 : 7));
      h.position.set(lerp(h.position.x, tgt.x, hk), lerp(h.position.y, tgt.y, hk), lerp(h.position.z, tgt.z, hk));
      h.rotation.z = lerp(h.rotation.z, tgt.rz, hk);
      h.rotation.x = lerp(h.rotation.x, tgt.rx, hk);
    }

    // props, steam, sneeze, Zs, confetti
    props.update({ objectState: input.objectState, behaviorState, t, dt, grip: hp?.grip ?? null });
    stateFx3d.update(fx, dt);

    // cigarette in the mouth corner, driven by the real smoking sequence
    const sf = input.smokingFrame && input.smokingFrame.active ? input.smokingFrame : null;
    const cigOn = sf ? sf.cigaretteVisible : input.smoking;
    cigSlide = lerp(cigSlide, sf ? sf.slideProgress : input.smoking ? 1 : 0, 1 - Math.exp(-dt * 16));
    cig.visible = cigOn && cigSlide > 0.02;
    let emberI = 0;
    if (cig.visible) {
      const sideName = sf ? sf.side : 'right';
      const dir = sideName === 'right' ? 1 : -1;
      const a = computeMouthAnchor(pose.mouth, sideName);
      headPoint(a.cornerX, a.cornerY + 2, 0.02, v3);
      // slides in from outside the face, pointing out and slightly down / forward
      v3.x += dir * (1 - cigSlide) * 0.5;
      cig.position.copy(v3);
      const inhale = ((sf?.inhaleTiltDeg ?? 0) * Math.PI) / 180;
      v3b.set(dir * 0.85, -0.22 + Math.abs(inhale) * 0.8, 0.55).normalize();
      cig.quaternion.setFromUnitVectors(UP, v3b);
      emberI = sf ? sf.ember.intensity : 0.6 + 0.4 * Math.sin(t * 2.2) ** 2;
    }
    ember.intensity = cig.visible ? 2.6 * emberI : 0;
    tipMat.color.setRGB(3.2 * emberI + 0.4, 0.35 * emberI, 0);

    // smoke: reuse the 2D particle system (same timing) projected onto the face plane
    const parts = sf?.smokeParticles;
    let n = 0;
    if (parts && parts.length) {
      head.updateWorldMatrix(true, false);
      for (const p of parts) {
        if (!p.active || n >= smoke.length - WISP) continue;
        const sp = smoke[n++];
        headPoint(p.x, p.y, 0.4, v3b);
        head.localToWorld(v3b);
        sp.position.copy(v3b);
        const s = Math.max(0.1, (p.radius / 466) * FACE_SPAN * 3.4);
        sp.scale.set(s, s, 1);
        sp.visible = true;
        (sp.material as THREE.SpriteMaterial).opacity = Math.min(0.9, p.opacity * 2.4);
      }
    }
    // thin wisp always rising from the ember while the cigarette is lit
    if (cig.visible) {
      head.updateWorldMatrix(true, true);
      const ep = tip.getWorldPosition(v3b);
      for (let i = 0; i < WISP && n < smoke.length; i++) {
        const sp = smoke[n++];
        const life = (t * 0.32 + i / WISP) % 1;
        sp.visible = true;
        sp.position.set(ep.x + Math.sin(life * 8 + i) * 0.06 * life + life * 0.1, ep.y + 0.03 + life * 1.1, ep.z - life * 0.15);
        const s = 0.05 + life * 0.32;
        sp.scale.set(s, s, 1);
        (sp.material as THREE.SpriteMaterial).opacity = 0.42 * (1 - life) ** 1.3 * Math.min(1, life * 6) * cigSlide;
      }
    }
    for (; n < smoke.length; n++) smoke[n].visible = false;

    // chest screen (~30 fps is plenty)
    if (t - lastChestDraw > 1 / 30) {
      lastChestDraw = t;
      const level = input.isPlayingAudio ? input.mouthOpenness : input.isMicActive ? input.inputLevel : 0.04;
      drawChest(level, behaviorState, t, input.screenOff);
      chestTex.needsUpdate = true;
    }

    renderer.render(scene, camera);
  }

  return {
    canvas: renderer.domElement,
    resize(width, height, pixelRatio) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    },
    frame,
    boop() {
      boopT = 1;
    },
    dispose() {
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    },
  };
}
