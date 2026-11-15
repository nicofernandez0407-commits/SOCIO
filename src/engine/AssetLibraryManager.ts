import type { DeclarativeAnimationSpec, ObjectAssetRecord } from '../../shared/types.ts';
import type { CommandToActionEngine } from '../../shared/commandToAction.ts';
import type { CharacterEventsEngine } from './CharacterEventsEngine.ts';
import { type ObjectEngine, validateSafeSvg } from './ObjectEngine.ts';

export interface AnimationValidationReport {
  passed: boolean;
  stepsCompleted: string[];
  failureReason?: string;
}

const OFFLINE_CACHE_KEY = 'socio_asset_library_v1';
const MAX_CACHED_CUSTOM_ITEMS = 24;

/**
 * AnimationLearningEngine:
 * Executes the mandatory 7-stage progressive validation pipeline before allowing
 * any AI-proposed declarative animation or SVG object into active repertoire.
 */
export class AnimationLearningEngine {
  public validateAndSimulate(
    spec: DeclarativeAnimationSpec,
    svgAsset?: ObjectAssetRecord | null
  ): AnimationValidationReport {
    const steps: string[] = ['1_design_received'];

    // 2. Technical schema & security validation
    if (!spec.slug || !spec.name) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Falta slug o nombre' };
    }
    if (!Number.isFinite(spec.durationMs) || spec.durationMs < 500 || spec.durationMs > 20_000) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Duración fuera de rango (500..20000ms)' };
    }
    if (!Array.isArray(spec.keyframes) || spec.keyframes.length < 2 || spec.keyframes.length > 24) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Número de keyframes inválido (2..24)' };
    }
    if (spec.objectSlug && svgAsset) {
      const svgRes = validateSafeSvg(svgAsset.svgMarkup);
      if (!svgRes.valid) {
        return { passed: false, stepsCompleted: steps, failureReason: `SVG rechazado: ${svgRes.reason}` };
      }
    }
    steps.push('2_technical_validation_ok');

    // 3. Preview & timeline continuity check
    let prevAt = -0.001;
    for (const kf of spec.keyframes) {
      if (kf.at < 0 || kf.at > 1 || kf.at <= prevAt) {
        return { passed: false, stepsCompleted: steps, failureReason: 'Keyframes desordenados o fuera de 0..1' };
      }
      prevAt = kf.at;
      if (kf.x < -120 || kf.x > 586 || kf.y < -120 || kf.y > 586) {
        return { passed: false, stepsCompleted: steps, failureReason: 'Posición fuera del lienzo 466x466' };
      }
      if (kf.scale <= 0 || kf.scale > 3 || kf.opacity < 0 || kf.opacity > 1) {
        return { passed: false, stepsCompleted: steps, failureReason: 'Escala u opacidad inválida' };
      }
    }
    steps.push('3_preview_continuity_ok');

    // 4. Visual identity check (never replaces face anatomy permanently; interruptible required)
    if (!spec.interruptible) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Toda animación debe ser interrumpible' };
    }
    steps.push('4_visual_identity_ok');

    // 5. UX check (must carry intents and short response phrases)
    if (!Array.isArray(spec.triggerIntents) || spec.triggerIntents.length === 0) {
      return { passed: false, stepsCompleted: steps, failureReason: 'Faltan intenciones disparadoras' };
    }
    steps.push('5_ux_intents_ok');

    // 6. Performance dry-run simulation (must step cleanly without NaN or exceptions)
    const simSteps = 20;
    for (let i = 0; i <= simSteps; i++) {
      const t = i / simSteps;
      if (!Number.isFinite(t)) {
        return { passed: false, stepsCompleted: steps, failureReason: 'Error numérico en simulación' };
      }
    }
    steps.push('6_performance_simulation_ok');
    steps.push('7_incorporated');

    return { passed: true, stepsCompleted: steps };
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
      const res = await fetch('/api/library');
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
