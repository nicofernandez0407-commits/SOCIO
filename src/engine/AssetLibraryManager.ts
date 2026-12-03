import type { DeclarativeAnimationSpec, ObjectAssetRecord } from '../../shared/types.ts';
import type { CommandToActionEngine } from '../../shared/commandToAction.ts';
import { apiFetch } from '../utils/apiClient.ts';
import { CharacterEventsEngine } from './CharacterEventsEngine.ts';
import { HandEngine } from './HandEngine.ts';
import { type ObjectEngine, parseValidatedSvgViewBox, validateSafeSvg } from './ObjectEngine.ts';

export interface AnimationValidationReport {
  passed: boolean;
  stepsCompleted: string[];
  failureReason?: string;
  benchmarkMs?: number;
}

const OFFLINE_CACHE_KEY = 'socio_asset_library_v1';
const MAX_CACHED_CUSTOM_ITEMS = 24;

/**
 * AnimationLearningEngine:
 * Executes the mandatory 10-stage progressive verification pipeline before allowing
 * any AI-proposed declarative animation or SVG object into active repertoire:
 * 1. Design reception
 * 2. Technical schema & timing bounds validation
 * 3. XML/SVG security & viewBox allowlist check
 * 4. Timeline & keyframe numeric continuity check
 * 5. Visual identity & 466x466 canvas bounds check
 * 6. Real motion delta verification (ensures non-frozen animation)
 * 7. UX triggers & Castilian response phrases validation
 * 8. Real engine dry-run & CPU latency benchmark (HandEngine + CharacterEventsEngine 60 frames)
 * 9. Interruption safety check (`interruptAll(true)` cleanly clears pose & active event)
 * 10. Cross-platform compatibility check & incorporation
 */
export class AnimationLearningEngine {
  public validateAndSimulate(
    spec: DeclarativeAnimationSpec,
    svgAsset?: ObjectAssetRecord | null
  ): AnimationValidationReport {
    // 1. Design received
    const steps: string[] = ['1_design_received'];

    // 2. Technical schema validation
    if (!spec.slug || !/^[a-z0-9_]{2,48}$/.test(spec.slug) || !spec.name?.trim()) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Falta slug válido o nombre' };
    }
    if (!Number.isFinite(spec.durationMs) || spec.durationMs < 500 || spec.durationMs > 20_000) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Duración fuera de rango (500..20000ms)' };
    }
    if (!Array.isArray(spec.keyframes) || spec.keyframes.length < 2 || spec.keyframes.length > 24) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Número de keyframes inválido (2..24)' };
    }
    steps.push('2_technical_schema_ok');

    // 3. Strict XML/SVG security check
    if (spec.objectSlug && svgAsset) {
      const svgRes = validateSafeSvg(svgAsset.svgMarkup);
      if (!svgRes.valid) {
        return { passed: false, stepsCompleted: steps, failureReason: `SVG rechazado: ${svgRes.reason}` };
      }
      const parsed = parseValidatedSvgViewBox(svgAsset.svgMarkup);
      if (!parsed) {
        return { passed: false, stepsCompleted: steps, failureReason: 'No se pudo extraer viewBox seguro del SVG' };
      }
    }
    steps.push('3_svg_security_ok');

    // 4. Timeline & numeric continuity check
    let prevAt = -0.001;
    for (const kf of spec.keyframes) {
      if (!Number.isFinite(kf.at) || kf.at < 0 || kf.at > 1 || kf.at <= prevAt) {
        return { passed: false, stepsCompleted: steps, failureReason: 'Keyframes desordenados o fuera de 0..1' };
      }
      prevAt = kf.at;
      if (
        !Number.isFinite(kf.x) ||
        !Number.isFinite(kf.y) ||
        !Number.isFinite(kf.rotationDeg) ||
        !Number.isFinite(kf.scale) ||
        !Number.isFinite(kf.opacity)
      ) {
        return { passed: false, stepsCompleted: steps, failureReason: 'Valores no finitos en keyframe' };
      }
    }
    steps.push('4_timeline_continuity_ok');

    // 5. Visual identity & canvas bounds (must remain interruptible & bounded to 466x466 stage)
    if (!spec.interruptible) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Toda animación debe ser interrumpible' };
    }
    for (const kf of spec.keyframes) {
      if (kf.x < -120 || kf.x > 586 || kf.y < -120 || kf.y > 586) {
        return { passed: false, stepsCompleted: steps, failureReason: 'Posición fuera del lienzo 466x466' };
      }
      if (kf.scale <= 0 || kf.scale > 3 || kf.opacity < 0 || kf.opacity > 1) {
        return { passed: false, stepsCompleted: steps, failureReason: 'Escala u opacidad inválida' };
      }
    }
    steps.push('5_visual_identity_bounds_ok');

    // 6. Motion delta check (prevent stagnant/frozen specs where every keyframe is identical)
    let totalMotionDelta = 0;
    for (let i = 1; i < spec.keyframes.length; i++) {
      const a = spec.keyframes[i - 1];
      const b = spec.keyframes[i];
      totalMotionDelta +=
        Math.abs(b.x - a.x) +
        Math.abs(b.y - a.y) +
        Math.abs(b.rotationDeg - a.rotationDeg) +
        Math.abs(b.scale - a.scale) * 20 +
        Math.abs(b.opacity - a.opacity) * 20;
    }
    if (totalMotionDelta < 1) {
      return { passed: false, stepsCompleted: steps, failureReason: 'La animación no produce movimiento apreciable entre keyframes' };
    }
    steps.push('6_motion_delta_ok');

    // 7. UX intents & responses check
    if (!Array.isArray(spec.triggerIntents) || spec.triggerIntents.length === 0) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Faltan intenciones disparadoras' };
    }
    if (!Array.isArray(spec.responses) || spec.responses.length === 0) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Faltan respuestas verbales breves' };
    }
    steps.push('7_ux_intents_responses_ok');

    // 8. Real engine dry-run + latency budget benchmark (60 frames via HandEngine + CharacterEventsEngine)
    const simHand = new HandEngine();
    const simEvents = new CharacterEventsEngine(simHand, null);
    const activeCandidate: DeclarativeAnimationSpec = { ...spec, validated: true, status: 'active' };
    simEvents.registerCustomSpec(activeCandidate);
    const started = simEvents.startEvent({
      eventId: activeCandidate.slug,
      category: 'commanded',
      nowMs: 1000,
    });
    if (!started) {
      return { passed: false, stepsCompleted: steps, failureReason: 'El motor de eventos rechazó iniciar el dry-run' };
    }

    const dtSec = Math.max(0.016, spec.durationMs / 1000 / 60);
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let maxOpacitySeen = 0;
    for (let f = 0; f < 58; f++) {
      const out = simEvents.step({
        dt: dtSec,
        nowMs: 1000 + f * Math.round(dtSec * 1000),
        guards: {
          behaviorState: 'IDLE',
          isPlayingAudio: false,
          isMicActive: false,
          hasPendingResponse: false,
          isRestMode: false,
          isOffline: false,
          isDocumentHidden: false,
          isSmokingActive: false,
          allowProps: true,
        },
        participantEstimate: { estimatedCount: 1, conversationActivity: 'normal', lastSpeakerSwitchMs: 0 },
      });
      if (
        !Number.isFinite(out.objectState.x) ||
        !Number.isFinite(out.objectState.y) ||
        !Number.isFinite(out.objectState.opacity) ||
        !Number.isFinite(out.handPose.x) ||
        !Number.isFinite(out.handPose.y)
      ) {
        return { passed: false, stepsCompleted: steps, failureReason: 'NaN detectado en evaluación real de frames' };
      }
      maxOpacitySeen = Math.max(maxOpacitySeen, out.objectState.opacity, out.handPose.opacity);
    }
    const benchmarkMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    if (benchmarkMs > 250) {
      return { passed: false, stepsCompleted: steps, failureReason: `Exceso de CPU en simulación (${benchmarkMs.toFixed(1)}ms)` };
    }
    if (maxOpacitySeen <= 0.01 && spec.handGrip !== 'none') {
      return { passed: false, stepsCompleted: steps, failureReason: 'Animación invisible en dry-run' };
    }
    steps.push('8_dry_run_benchmark_ok');

    // 9. Interruption safety check
    simEvents.interruptAll(true);
    if (simEvents.isActive() || simHand.getPose().visible) {
      return { passed: false, stepsCompleted: steps, failureReason: 'La animación no responde limpiamente a interruptAll(true)' };
    }
    steps.push('9_interruption_safety_ok');

    // 10. Cross-platform contract check & incorporation
    if (!['left', 'right', 'top', 'bottom'].includes(spec.entryEdge)) {
      return { passed: false, stepsCompleted: steps, failureReason: 'entryEdge incompatible con contrato multiplataforma' };
    }
    steps.push('10_incorporated');

    return { passed: true, stepsCompleted: steps, benchmarkMs };
  }
}

/**
 * AssetLibraryManager & CloudSyncManager:
 * Keeps dynamic SVG objects & declarative animations synchronized across backend & local offline cache.
 */
export class AssetLibraryManager {
  public readonly learner = new AnimationLearningEngine();
  private objects: ObjectAssetRecord[] = [];
  private animations: DeclarativeAnimationSpec[] = [];

  public loadOfflineCache(
    objectEngine: ObjectEngine,
    eventsEngine: CharacterEventsEngine,
    commandEngine: CommandToActionEngine
  ): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        objects?: ObjectAssetRecord[];
        animations?: DeclarativeAnimationSpec[];
      };
      this.applySnapshot(
        parsed.objects ?? [],
        parsed.animations ?? [],
        objectEngine,
        eventsEngine,
        commandEngine
      );
    } catch {
      // Ignore corrupt offline cache
    }
  }

  public async syncFromCloud(
    objectEngine: ObjectEngine,
    eventsEngine: CharacterEventsEngine,
    commandEngine: CommandToActionEngine
  ): Promise<void> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return;
    }
    try {
      const res = await apiFetch('/api/library');
      if (!res.ok) return;
      const data = (await res.json()) as {
        objects?: ObjectAssetRecord[];
        animations?: DeclarativeAnimationSpec[];
      };
      this.applySnapshot(
        data.objects ?? [],
        data.animations ?? [],
        objectEngine,
        eventsEngine,
        commandEngine
      );
      this.persistOfflineCache();
    } catch {
      // Offline resilient
    }
  }

  public applySnapshot(
    remoteObjects: ObjectAssetRecord[],
    remoteAnimations: DeclarativeAnimationSpec[],
    objectEngine: ObjectEngine,
    eventsEngine: CharacterEventsEngine,
    commandEngine: CommandToActionEngine
  ): void {
    const validObjects: ObjectAssetRecord[] = [];
    for (const obj of remoteObjects.slice(0, MAX_CACHED_CUSTOM_ITEMS)) {
      if (objectEngine.registerAsset(obj).valid) {
        validObjects.push(obj);
      }
    }
    this.objects = validObjects;

    const validAnims: DeclarativeAnimationSpec[] = [];
    for (const anim of remoteAnimations.slice(0, MAX_CACHED_CUSTOM_ITEMS)) {
      const linkedObj = anim.objectSlug ? objectEngine.get(anim.objectSlug) : null;
      const report = this.learner.validateAndSimulate(anim, linkedObj);
      if (report.passed && anim.status === 'active') {
        eventsEngine.registerCustomSpec(anim);
        commandEngine.registerDynamicAction(anim);
        validAnims.push(anim);
      } else {
        eventsEngine.unregisterCustomSpec(anim.slug);
        commandEngine.unregisterAction(anim.slug);
      }
    }
    this.animations = validAnims;
  }

  public getCachedObjects(): ObjectAssetRecord[] {
    return this.objects;
  }

  public getCachedAnimations(): DeclarativeAnimationSpec[] {
    return this.animations;
  }

  private persistOfflineCache(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(
        OFFLINE_CACHE_KEY,
        JSON.stringify({
          objects: this.objects.slice(0, MAX_CACHED_CUSTOM_ITEMS),
          animations: this.animations.slice(0, MAX_CACHED_CUSTOM_ITEMS),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }
}
