import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { SocioBehaviorState } from '../../../shared/types.ts';
import type { FaceMorphPose } from '../../engine/ExpressionManager.ts';
import { drawFaceToCanvas } from './faceCanvas.ts';

/**
 * SOCIO 3D: glossy black designer-toy robot (big round head, floating egg body,
 * mitten hands, orange chest screen). The face is SOCIO's real eye/mouth geometry,
 * redrawn every frame from the spring pose, so all 2D expressions work unchanged.
 */

const ORANGE = new THREE.Color('#ff7900');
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
      l.x = -1.3; l.y = 0.05; l.rz = -1.4; r.x = 1.3; r.y = 0.05; r.rz = 1.4;
      break;
    case 'SLEEPING':
    case 'REST_MODE':
      l.y = -0.8; r.y = -0.8; l.x = -0.98; r.x = 0.98;
      break;
    case 'SPEAKING':
      r.y += Math.sin(t * 5.5) * 0.1 * (0.4 + talk); r.rz = 0.35 + Math.sin(t * 5.5) * 0.25;
      l.y += Math.cos(t * 4.2) * 0.06 * (0.4 + talk);
      break;
    default:
      break;
  }
  if (smoking) {
    r.x = 1.02; r.y = -0.05; r.z = 0.55; r.rz = 1.2; r.rx = 0.3;
  }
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
    if (state === 'SLEEPING') {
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
  cig.position.set(0.95, 0.12, 0.72);
  cig.rotation.set(0.2, 0, -1.0);
  cig.visible = false;
  bot.add(cig);
  const ember = new THREE.PointLight('#ff6a00', 0, 2.5, 2);
  ember.position.set(1.1, 0.35, 0.8);
  bot.add(ember);
  disposables.push(paperGeo, filterGeo, tipGeo, tipMat, paper.material as THREE.Material);

  const smokeCanvas = document.createElement('canvas');
  smokeCanvas.width = smokeCanvas.height = 64;
  {
    const g = smokeCanvas.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(190,185,180,0.6)');
    gr.addColorStop(1, 'rgba(190,185,180,0)');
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

  function frame(input: SocioFrameInput, dtRaw: number) {
    const dt = Math.min(0.05, Math.max(0.001, dtRaw));
    t += dt;
    const { pose, behaviorState } = input;
    const sleeping = behaviorState === 'SLEEPING' || behaviorState === 'REST_MODE';
    sleepK = lerp(sleepK, sleeping ? 1 : 0, 1 - Math.exp(-dt * 2));
    const talk = input.isPlayingAudio ? input.mouthOpenness : 0;
    talkSmooth = lerp(talkSmooth, talk, 1 - Math.exp(-dt * 12));

    // face texture from the live spring pose
    drawFaceToCanvas(faceCtx, pose, {
      blush: input.screenOff ? 0 : 0.85,
      brightness: input.screenOff ? 0 : 1 - sleepK * 0.35,
    });
    faceTex.needsUpdate = true;

    // float + breathe (slower and lower while sleeping)
    const floatAmp = lerp(0.07, 0.025, sleepK);
    const floatSpeed = lerp(1.6, 0.7, sleepK);
    boopT = Math.max(0, boopT - dt * 2.6);
    const boop = Math.sin(boopT * Math.PI) * boopT;
    bot.position.y = 0.12 + Math.sin(t * floatSpeed) * floatAmp - sleepK * 0.12 - boop * 0.08;
    const breathe = 1 + Math.sin(t * floatSpeed * 1.3) * 0.012;
    body.scale.set(1 + boop * 0.08, breathe - boop * 0.1, 1 + boop * 0.08);
    head.scale.set(1 + boop * 0.06, 1 - boop * 0.08, 1 + boop * 0.06);
    const sh = 1 - (bot.position.y - 0.12) * 1.2;
    shadow.scale.set(sh, sh, sh);
    (shadow.material as THREE.MeshBasicMaterial).opacity = 0.9 * sh;

    // head follows gaze / attitude of the expression
    const gazeX = (pose.leftEye.offsetX + pose.rightEye.offsetX) / 2;
    const gazeY = (pose.leftEye.offsetY + pose.rightEye.offsetY) / 2;
    const tilt = (pose.leftEye.tiltDeg + pose.rightEye.tiltDeg) / 2 + pose.mouth.tiltDeg;
    const k = 1 - Math.exp(-dt * 6);
    headYaw = lerp(headYaw, gazeX * 0.014, k);
    headPitch = lerp(headPitch, gazeY * 0.01 + sleepK * 0.18, k);
    headRoll = lerp(headRoll, -tilt * 0.008 + pose.mouth.asymmetry * 0.003 + sleepK * 0.12, k);
    bob = lerp(bob, talkSmooth * 0.05, 1 - Math.exp(-dt * 18));
    head.rotation.set(headPitch + Math.sin(t * 7) * talkSmooth * 0.03, headYaw, headRoll);
    head.position.y = 0.55 + bob;
    bot.rotation.y = headYaw * 0.35 + Math.sin(t * 0.5) * 0.04;

    // hands
    const [tl, tr] = handTargets(behaviorState, t, talkSmooth, input.smoking);
    const hk = 1 - Math.exp(-dt * 7);
    for (const [h, tgt] of [[hands[0], tl], [hands[1], tr]] as const) {
      h.position.set(lerp(h.position.x, tgt.x, hk), lerp(h.position.y, tgt.y, hk), lerp(h.position.z, tgt.z, hk));
      h.rotation.z = lerp(h.rotation.z, tgt.rz, hk);
      h.rotation.x = lerp(h.rotation.x, tgt.rx, hk);
    }

    // cigarette, ember and smoke
    cig.visible = input.smoking;
    const pulse = 0.6 + 0.4 * Math.sin(t * 2.2) ** 2;
    ember.intensity = input.smoking ? 3.5 * pulse : 0;
    tipMat.color.setRGB(4 * pulse, 0.3 * 4 * pulse, 0);
    if (input.smoking) {
      bot.updateMatrixWorld();
      const ep = tip.getWorldPosition(new THREE.Vector3());
      smoke.forEach((sp, i) => {
        const life = ((t * 0.35 + i / smoke.length) % 1);
        sp.visible = true;
        sp.position.set(ep.x + Math.sin(life * 9 + i) * 0.1 * life + life * 0.2, ep.y + 0.04 + life * 1.6, ep.z - life * 0.2);
        const s = 0.06 + life * 0.5;
        sp.scale.set(s, s, 1);
        (sp.material as THREE.SpriteMaterial).opacity = 0.22 * (1 - life) ** 1.4;
      });
    } else {
      smoke.forEach((sp) => (sp.visible = false));
    }

    // chest waveform (~30 fps is plenty)
    if (t - lastChestDraw > 1 / 30) {
      lastChestDraw = t;
      const level = input.isPlayingAudio ? input.mouthOpenness : input.isMicActive ? input.inputLevel : behaviorState === 'THINKING' ? 0.25 : 0.04;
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
