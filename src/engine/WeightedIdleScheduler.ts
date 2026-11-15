import type { GazeDirection, SocioExpression } from '../../shared/types.ts';

export type IdleActionKind =
  | 'quiet_calm'
  | 'glance_side'
  | 'subtle_smirk'
  | 'curious_squint'
  | 'warm_soften'
  | 'ponder_up';

export interface WeightedIdleOption {
  kind: IdleActionKind;
  weight: number;
  expression: SocioExpression;
  gaze: GazeDirection;
  minDurationMs: number;
  maxDurationMs: number;
  anticipationMs: number;
}

export interface IdleActionOutput {
  active: boolean;
  kind: IdleActionKind;
  expression: SocioExpression;
  gaze: GazeDirection;
  inAnticipation: boolean;
  blendWeight: number; // 0 .. 1 progressive ease-in/out
}

const WEIGHTED_IDLE_POOL: ReadonlyArray<WeightedIdleOption> = [
  // Natural stillness moments ("momentos de tranquilidad") carry highest probability
  {
    kind: 'quiet_calm',
    weight: 34,
    expression: 'normal',
    gaze: 'center',
    minDurationMs: 2400,
    maxDurationMs: 4200,
    anticipationMs: 0,
  },
  {
    kind: 'glance_side',
    weight: 22,
    expression: 'normal',
    gaze: 'left', // alternates left/right dynamically
    minDurationMs: 1600,
    maxDurationMs: 2800,
    anticipationMs: 140,
  },
  {
    kind: 'subtle_smirk',
    weight: 16,
    expression: 'vacilon',
    gaze: 'center',
    minDurationMs: 1700,
    maxDurationMs: 2900,
    anticipationMs: 130,
  },
  {
    kind: 'curious_squint',
    weight: 11,
    expression: 'juicio',
    gaze: 'right',
    minDurationMs: 1500,
    maxDurationMs: 2400,
    anticipationMs: 140,
  },
  {
    kind: 'warm_soften',
    weight: 10,
    expression: 'empatico',
    gaze: 'center',
    minDurationMs: 1900,
    maxDurationMs: 3100,
    anticipationMs: 110,
  },
  {
    kind: 'ponder_up',
    weight: 7,
    expression: 'pensando',
    gaze: 'up',
    minDurationMs: 1700,
    maxDurationMs: 2600,
    anticipationMs: 150,
  },
];

function pickWeightedOption(lastKind: IdleActionKind | null): WeightedIdleOption {
  // Exclude immediate repetition of non-calm actions for natural non-repetitive cadence
  let totalWeight = 0;
  for (const opt of WEIGHTED_IDLE_POOL) {
    const effectiveWeight =
      lastKind && opt.kind === lastKind && opt.kind !== 'quiet_calm' ? opt.weight * 0.12 : opt.weight;
    totalWeight += effectiveWeight;
  }

  let r = Math.random() * totalWeight;
  for (const opt of WEIGHTED_IDLE_POOL) {
    const effectiveWeight =
      lastKind && opt.kind === lastKind && opt.kind !== 'quiet_calm' ? opt.weight * 0.12 : opt.weight;
    r -= effectiveWeight;
    if (r <= 0) {
      return opt;
    }
  }
  return WEIGHTED_IDLE_POOL[0];
}

/**
 * Weighted autonomous idle scheduler (Section 4):
 * Alternates calm stillness with weighted spontaneous micro-expressions, anticipation
 * micro-beats, lateral glances, and progressive smooth return to neutral.
 */
export class WeightedIdleScheduler {
  private current: WeightedIdleOption | null = null;
  private activeGaze: GazeDirection = 'center';
  private startedAtMs = 0;
  private endsAtMs = 0;
  private nextTriggerAtMs: number;
  private lastKind: IdleActionKind | null = null;

  constructor(nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()) {
    this.nextTriggerAtMs = nowMs + 4200 + Math.random() * 4800;
  }

  cancel(nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()): void {
    this.current = null;
    this.activeGaze = 'center';
    this.nextTriggerAtMs = nowMs + 4800 + Math.random() * 7200;
  }

  step(nowMs: number, eligible: boolean): IdleActionOutput {
    if (!eligible) {
      if (this.current) {
        this.cancel(nowMs);
      }
      return {
        active: false,
        kind: 'quiet_calm',
        expression: 'normal',
        gaze: 'center',
        inAnticipation: false,
        blendWeight: 0,
      };
    }

    if (this.current && nowMs >= this.endsAtMs) {
      this.current = null;
      this.activeGaze = 'center';
      // Variable quiet gap between autonomous moments (4.5s .. 13.5s)
      this.nextTriggerAtMs = nowMs + 4500 + Math.random() * 9000;
    }

    if (!this.current && nowMs >= this.nextTriggerAtMs) {
      const picked = pickWeightedOption(this.lastKind);
      this.lastKind = picked.kind;
      this.current = picked;
      this.startedAtMs = nowMs;
      const dur =
        picked.minDurationMs + Math.random() * (picked.maxDurationMs - picked.minDurationMs);
      this.endsAtMs = nowMs + dur;

      if (picked.kind === 'glance_side') {
        this.activeGaze = Math.random() < 0.5 ? 'left' : 'right';
      } else if (picked.kind === 'curious_squint') {
        this.activeGaze = Math.random() < 0.5 ? 'left' : 'right';
      } else {
        this.activeGaze = picked.gaze;
      }
    }

    if (!this.current || this.current.kind === 'quiet_calm') {
      return {
        active: false,
        kind: 'quiet_calm',
        expression: 'normal',
        gaze: 'center',
        inAnticipation: false,
        blendWeight: 0,
      };
    }

    const elapsed = nowMs - this.startedAtMs;
    const total = Math.max(1, this.endsAtMs - this.startedAtMs);
    const inAnticipation = elapsed < this.current.anticipationMs;

    // Progressive rise and gentle return to neutral over tail 25% of duration
    let blendWeight = 1;
    if (inAnticipation) {
      blendWeight = 0;
    } else if (elapsed > total * 0.75) {
      blendWeight = Math.max(0, 1 - (elapsed - total * 0.75) / (total * 0.25));
    }

    return {
      active: true,
      kind: this.current.kind,
      expression: blendWeight > 0.2 ? this.current.expression : 'normal',
      gaze: blendWeight > 0.2 ? this.activeGaze : 'center',
      inAnticipation,
      blendWeight,
    };
  }
}

export function getWeightedIdlePool(): ReadonlyArray<WeightedIdleOption> {
  return WEIGHTED_IDLE_POOL;
}
