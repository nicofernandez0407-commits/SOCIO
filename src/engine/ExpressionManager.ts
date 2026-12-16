import type { GazeDirection, SocioBehaviorState, SocioExpression } from '../../shared/types.ts';

export interface EyeMorphState {
  rx: number;         // Base half-width (~43 in 466x466 space)
  ry: number;         // Base half-height (~58 in 466x466 space, taller than circle)
  squishY: number;    // 0.04 (closed) -> 1.0 (neutral) -> 1.24 (wide surprised)
  scaleX: number;     // 0.35 -> 1.12
  topPinch: number;   // -0.1 (extra round) -> 0.45 (angled/compressed upper edge)
  bottomLift: number; // 0 -> 0.45 (warm upward cheek lift)
  tiltDeg: number;    // -25..25 rotation of whole organic eye form
  offsetX: number;    // -20..20 lateral eye shift (conveys gaze without pupils)
  offsetY: number;    // -16..16 vertical eye shift
  arcBlend: number;   // 0 (filled organic eye) -> 1 (curved white happy arc ^)
  closedLine: number; // 0 (open) -> 1 (calm closed sleeping line)
  lidSlant?: number;  // -1 (sad outer-down) .. 0 .. +1 (angry inner-down)
  lidClose?: number;  // 0 (open) .. 1 (eyelid closed down to line)
}

export interface MouthMorphState {
  width: number;      // 36..150
  curve: number;      // -28 (frown) -> 0 (flat) -> +34 (smile)
  asymmetry: number;  // -18..18 vertical delta between left and right corners
  tiltDeg: number;    // -10..10 overall tilt
  offsetX: number;    // -12..12
  offsetY: number;    // -10..14
  openness: number;   // 0 (single sleek curve) -> 1 (open mouth)
  roundness: number;  // 0 (wide mouth/laugh) -> 1 (round elliptical O mouth)
}

export interface FaceMorphPose {
  leftEye: EyeMorphState;
  rightEye: EyeMorphState;
  mouth: MouthMorphState;
}

export interface ExpressionMeta {
  id: SocioExpression;
  label: string;
  pose: FaceMorphPose;
}

const DEFAULT_EYE: EyeMorphState = {
  rx: 43,
  ry: 58,
  squishY: 1,
  scaleX: 1,
  topPinch: 0,
  bottomLift: 0,
  tiltDeg: 0,
  offsetX: 0,
  offsetY: 0,
  arcBlend: 0,
  closedLine: 0,
  lidSlant: 0,
  lidClose: 0,
};

const DEFAULT_MOUTH: MouthMorphState = {
  width: 94,
  curve: 17,
  asymmetry: 0,
  tiltDeg: 0,
  offsetX: 0,
  offsetY: 0,
  openness: 0,
  roundness: 0,
};

function eye(patch: Partial<EyeMorphState> = {}): EyeMorphState {
  return { ...DEFAULT_EYE, ...patch };
}

function mouth(patch: Partial<MouthMorphState> = {}): MouthMorphState {
  return { ...DEFAULT_MOUTH, ...patch };
}

export const CORE_V6_EXPRESSIONS: SocioExpression[] = [
  'normal',
  'vacilon',
  'juicio',
  'riendo',
  'sorprendido',
  'durmiendo',
  'pensando',
  'enfadado',
  'empatico',
  'escuchando',
];

export const INTERNAL_ACTION_EXPRESSIONS: SocioExpression[] = [
  'bostezando',
  'apretado',
  'chulo',
  'borracho',
  'mareado',
  'ko',
  'asustado',
  'enamorado',
  'fiesta',
];

export const USER_FACING_EXPRESSIONS: SocioExpression[] = [
  'normal',
  'vacilon',
  'juicio',
  'riendo',
  'sorprendido',
  'pensando',
  'enfadado',
  'empatico',
  'escuchando',
  'guinando',
  'celebrando',
  'desconfiado',
  'durmiendo',
  'aburrido',
  'cansado',
  'triste',
  'error',
  'desconectado',
];

export const ALL_SOCIO_EXPRESSIONS: SocioExpression[] = [
  ...USER_FACING_EXPRESSIONS,
  ...INTERNAL_ACTION_EXPRESSIONS,
];

export const EXPRESSION_PRESETS: Record<SocioExpression, ExpressionMeta> = {
  // 1. NORMAL: Dos ojos blancos grandes orgánicos y sonrisa sencilla curvada hacia arriba
  normal: {
    id: 'normal',
    label: 'Normal',
    pose: {
      leftEye: eye(),
      rightEye: eye(),
      mouth: mouth({ width: 94, curve: 17 }),
    },
  },

  // 2. VACILÓN: Un ojo más estrecho y sonrisa ladeada
  vacilon: {
    id: 'vacilon',
    label: 'Vacilón',
    pose: {
      leftEye: eye({ squishY: 0.62, scaleX: 1.05, topPinch: 0.14, bottomLift: 0.18, tiltDeg: 4, offsetX: -5, offsetY: 2 }),
      rightEye: eye({ squishY: 0.96, tiltDeg: -3, offsetX: -4, offsetY: -2 }),
      mouth: mouth({ width: 104, curve: 21, asymmetry: 14, tiltDeg: -5 }),
    },
  },

  // 3. JUICIO: Un ojo ligeramente cerrado, desplazamiento de mirada y boca asimétrica
  juicio: {
    id: 'juicio',
    label: 'Juicio',
    pose: {
      leftEye: eye({ squishY: 0.54, scaleX: 1.04, topPinch: 0.22, bottomLift: 0.12, offsetX: -13, offsetY: 2 }),
      rightEye: eye({ squishY: 0.72, scaleX: 1.02, topPinch: 0.14, bottomLift: 0.08, offsetX: -13, offsetY: 1 }),
      mouth: mouth({ width: 82, curve: -2, asymmetry: 11, tiltDeg: -4, offsetX: -3 }),
    },
  },

  // 4. RIENDO: Ambos ojos se convierten en arcos y la boca se abre
  riendo: {
    id: 'riendo',
    label: 'Riendo',
    pose: {
      leftEye: eye({ arcBlend: 1, offsetY: -4 }),
      rightEye: eye({ arcBlend: 1, offsetY: -4 }),
      mouth: mouth({ width: 140, curve: 30, openness: 0.86, roundness: 0.12, offsetY: 2 }),
    },
  },

  // 5. SORPRENDIDO: Ojos muy abiertos y boca elíptica en O
  sorprendido: {
    id: 'sorprendido',
    label: 'Sorprendido',
    pose: {
      leftEye: eye({ squishY: 1.22, scaleX: 1.07, topPinch: -0.06, offsetY: -7 }),
      rightEye: eye({ squishY: 1.22, scaleX: 1.07, topPinch: -0.06, offsetY: -7 }),
      mouth: mouth({ width: 46, curve: 0, openness: 0.92, roundness: 1, offsetY: 6 }),
    },
  },

  // 6. PENSANDO: Un ojo se estrecha ligeramente, mirada elevada y boca ladeada
  pensando: {
    id: 'pensando',
    label: 'Pensando',
    pose: {
      leftEye: eye({ squishY: 0.70, scaleX: 1.02, topPinch: 0.12, offsetX: 12, offsetY: -10 }),
      rightEye: eye({ squishY: 0.98, scaleX: 0.98, offsetX: 12, offsetY: -12 }),
      mouth: mouth({ width: 74, curve: -4, asymmetry: -9, tiltDeg: 5, offsetX: 6 }),
    },
  },

  // 7. ENFADADO: Corte de ceño interior (lidSlant 0.95) + boca curva negativa
  enfadado: {
    id: 'enfadado',
    label: 'Enfadado',
    pose: {
      leftEye: eye({ squishY: 0.86, lidSlant: 0.95, offsetY: 4 }),
      rightEye: eye({ squishY: 0.86, lidSlant: 0.95, offsetY: 4 }),
      mouth: mouth({ width: 86, curve: -22, offsetY: 8 }),
    },
  },

  // 8. EMPÁTICO: Ojos suaves e inclinación cálida + sonrisa discreta
  empatico: {
    id: 'empatico',
    label: 'Empático',
    pose: {
      leftEye: eye({ squishY: 0.88, scaleX: 1.0, topPinch: 0.06, bottomLift: 0.18, tiltDeg: -8, offsetY: 3 }),
      rightEye: eye({ squishY: 0.88, scaleX: 1.0, topPinch: 0.06, bottomLift: 0.18, tiltDeg: 8, offsetY: 3 }),
      mouth: mouth({ width: 80, curve: 11, offsetY: 2 }),
    },
  },

  // 9. ESCUCHANDO: Ojos atentos y ligeramente abiertos
  escuchando: {
    id: 'escuchando',
    label: 'Escuchando',
    pose: {
      leftEye: eye({ squishY: 1.10, scaleX: 1.03, offsetY: -4 }),
      rightEye: eye({ squishY: 1.10, scaleX: 1.03, offsetY: -4 }),
      mouth: mouth({ width: 82, curve: 10 }),
    },
  },

  // 10. GUIÑANDO
  guinando: {
    id: 'guinando',
    label: 'Guiñando',
    pose: {
      leftEye: eye({ squishY: 0.94, bottomLift: 0.12, offsetX: 3 }),
      rightEye: eye({ arcBlend: 1, offsetY: 2 }),
      mouth: mouth({ width: 104, curve: 22, asymmetry: 12, tiltDeg: -4 }),
    },
  },

  // 11. CELEBRANDO
  celebrando: {
    id: 'celebrando',
    label: 'Celebrando',
    pose: {
      leftEye: eye({ arcBlend: 1, offsetY: -6 }),
      rightEye: eye({ arcBlend: 1, offsetY: -6 }),
      mouth: mouth({ width: 146, curve: 32, openness: 0.9, roundness: 0.14 }),
    },
  },

  // 12. DESCONFIADO
  desconfiado: {
    id: 'desconfiado',
    label: 'Desconfiado',
    pose: {
      leftEye: eye({ squishY: 0.50, scaleX: 1.06, topPinch: 0.24, bottomLift: 0.16, offsetX: 13, offsetY: 2 }),
      rightEye: eye({ squishY: 0.56, scaleX: 1.06, topPinch: 0.20, bottomLift: 0.14, offsetX: 13, offsetY: 2 }),
      mouth: mouth({ width: 82, curve: -3, asymmetry: -9, tiltDeg: 3, offsetX: 4 }),
    },
  },

  // 13. DURMIENDO: Ojos cerrados en línea suave U y boca relajada
  durmiendo: {
    id: 'durmiendo',
    label: 'Durmiendo',
    pose: {
      leftEye: eye({ closedLine: 1, lidClose: 1, offsetY: 6 }),
      rightEye: eye({ closedLine: 1, lidClose: 1, offsetY: 6 }),
      mouth: mouth({ width: 64, curve: 2, offsetY: 4 }),
    },
  },

  // 14. ABURRIDO: Párpados a medio bajar y boca casi plana
  aburrido: {
    id: 'aburrido',
    label: 'Aburrido',
    pose: {
      leftEye: eye({ squishY: 0.92, lidClose: 0.48, offsetY: 4 }),
      rightEye: eye({ squishY: 0.92, lidClose: 0.48, offsetY: 4 }),
      mouth: mouth({ width: 68, curve: -2, asymmetry: 3, tiltDeg: -2, offsetY: 4 }),
    },
  },

  // 15. CANSADO: Párpados pesados y boca corta neutra
  cansado: {
    id: 'cansado',
    label: 'Cansado',
    pose: {
      leftEye: eye({ squishY: 0.88, lidClose: 0.68, offsetY: 6 }),
      rightEye: eye({ squishY: 0.88, lidClose: 0.68, offsetY: 6 }),
      mouth: mouth({ width: 60, curve: -1, offsetY: 5 }),
    },
  },

  // 16. TRISTE: Corte exterior caído (lidSlant -0.85) y boca hacia abajo
  triste: {
    id: 'triste',
    label: 'Triste',
    pose: {
      leftEye: eye({ squishY: 0.88, lidSlant: -0.85, offsetY: 5 }),
      rightEye: eye({ squishY: 0.88, lidSlant: -0.85, offsetY: 5 }),
      mouth: mouth({ width: 66, curve: -18, offsetY: 8 }),
    },
  },

  // 17. ERROR: Ojo izquierdo abierto y derecho entrecerrado en línea + sacudida digital en coupler
  error: {
    id: 'error',
    label: 'Error',
    pose: {
      leftEye: eye({ squishY: 0.78, scaleX: 1.05, offsetY: -2 }),
      rightEye: eye({ squishY: 0.9, lidClose: 1, offsetY: 2 }),
      mouth: mouth({ width: 72, curve: -2, asymmetry: 4, tiltDeg: -2, offsetY: 5 }),
    },
  },

  // 18. DESCONECTADO: Ojos reducidos a puntos redondos y boca mínima horizontal
  desconectado: {
    id: 'desconectado',
    label: 'Desconectado',
    pose: {
      leftEye: eye({ squishY: 0.30, scaleX: 0.40, offsetY: 4 }),
      rightEye: eye({ squishY: 0.30, scaleX: 0.40, offsetY: 4 }),
      mouth: mouth({ width: 38, curve: 0, offsetY: 6 }),
    },
  },

  // --- Expresiones internas de acciones (no visibles para Gemini / rejilla principal) ---
  bostezando: {
    id: 'bostezando',
    label: 'Bostezando',
    pose: {
      leftEye: eye({ lidClose: 1, offsetY: 2 }),
      rightEye: eye({ lidClose: 1, offsetY: 2 }),
      mouth: mouth({ width: 48, curve: 0, openness: 0.95, roundness: 1, offsetY: 6 }),
    },
  },

  apretado: {
    id: 'apretado',
    label: 'Apretado',
    pose: {
      leftEye: eye({ squishY: 0.76, scaleX: 0.96, lidClose: 0.78, lidSlant: 0.35, offsetY: 5 }),
      rightEye: eye({ squishY: 0.76, scaleX: 0.96, lidClose: 0.78, lidSlant: 0.35, offsetY: 5 }),
      mouth: mouth({ width: 48, curve: -6, offsetY: 5 }),
    },
  },

  chulo: {
    id: 'chulo',
    label: 'Chulo',
    pose: {
      leftEye: eye({ squishY: 0.68, lidClose: 0.36, offsetY: 2 }),
      rightEye: eye({ squishY: 0.68, lidClose: 0.36, offsetY: 2 }),
      mouth: mouth({ width: 98, curve: 18, asymmetry: 12, tiltDeg: -4 }),
    },
  },

  // --- Estados nuevos ---
  // Borracho: párpados a media asta y desacompasados, sonrisa torcida
  borracho: {
    id: 'borracho',
    label: 'Borracho',
    pose: {
      leftEye: eye({ squishY: 0.62, lidClose: 0.55, lidSlant: -0.45, tiltDeg: -8, offsetY: 6, offsetX: -3 }),
      rightEye: eye({ squishY: 0.5, lidClose: 0.72, lidSlant: -0.6, tiltDeg: 10, offsetY: 10, offsetX: 4 }),
      mouth: mouth({ width: 92, curve: 14, asymmetry: 16, tiltDeg: 7, offsetX: 6, offsetY: 4 }),
    },
  },
  // Mareado (antes de echar la pota): ojos apretados, mofletes inflados
  mareado: {
    id: 'mareado',
    label: 'Mareado',
    pose: {
      leftEye: eye({ squishY: 0.22, scaleX: 1.05, topPinch: 0.35, lidSlant: -0.5, offsetY: 6 }),
      rightEye: eye({ squishY: 0.22, scaleX: 1.05, topPinch: 0.35, lidSlant: -0.5, offsetY: 6 }),
      mouth: mouth({ width: 50, curve: -4, openness: 0.55, roundness: 1, offsetY: 8 }),
    },
  },
  // KO: ojos en blanco (rayitas arriba), boca floja
  ko: {
    id: 'ko',
    label: 'KO',
    pose: {
      leftEye: eye({ squishY: 0.14, scaleX: 0.9, offsetY: -14, tiltDeg: -12 }),
      rightEye: eye({ squishY: 0.14, scaleX: 0.9, offsetY: -14, tiltDeg: 12 }),
      mouth: mouth({ width: 56, curve: -8, openness: 0.3, roundness: 0.6, offsetY: 8, asymmetry: -8 }),
    },
  },
  // Cagado de miedo: ojos pequeños y redondos, boquita temblando
  asustado: {
    id: 'asustado',
    label: 'Asustado',
    pose: {
      leftEye: eye({ squishY: 0.62, scaleX: 0.55, offsetY: -4, offsetX: 4 }),
      rightEye: eye({ squishY: 0.62, scaleX: 0.55, offsetY: -4, offsetX: -4 }),
      mouth: mouth({ width: 44, curve: -10, openness: 0.25, roundness: 0.7, offsetY: 6 }),
    },
  },
  // Enamorado: ojos casi cerrados (encima se pintan corazones), sonrisa boba
  enamorado: {
    id: 'enamorado',
    label: 'Enamorado',
    pose: {
      leftEye: eye({ squishY: 0.2, scaleX: 0.4, offsetY: 4 }),
      rightEye: eye({ squishY: 0.2, scaleX: 0.4, offsetY: 4 }),
      mouth: mouth({ width: 104, curve: 30, asymmetry: 4, offsetY: 4 }),
    },
  },
  // De fiesta: ojos ^ ^ y boca abierta de cantar
  fiesta: {
    id: 'fiesta',
    label: 'De fiesta',
    pose: {
      leftEye: eye({ arcBlend: 1, bottomLift: 0.3, offsetY: -2 }),
      rightEye: eye({ arcBlend: 1, bottomLift: 0.3, offsetY: -2 }),
      mouth: mouth({ width: 96, curve: 26, openness: 0.55, roundness: 0.2 }),
    },
  },
};

export function getExpressionPose(expr: string | SocioExpression | null | undefined): FaceMorphPose {
  if (expr && Object.prototype.hasOwnProperty.call(EXPRESSION_PRESETS, expr)) {
    return EXPRESSION_PRESETS[expr as SocioExpression].pose;
  }
  return EXPRESSION_PRESETS.normal.pose;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpEye(curr: EyeMorphState, target: EyeMorphState, t: number): EyeMorphState {
  return {
    rx: lerp(curr.rx, target.rx, t),
    ry: lerp(curr.ry, target.ry, t),
    squishY: lerp(curr.squishY, target.squishY, t),
    scaleX: lerp(curr.scaleX, target.scaleX, t),
    topPinch: lerp(curr.topPinch, target.topPinch, t),
    bottomLift: lerp(curr.bottomLift, target.bottomLift, t),
    tiltDeg: lerp(curr.tiltDeg, target.tiltDeg, t),
    offsetX: lerp(curr.offsetX, target.offsetX, t),
    offsetY: lerp(curr.offsetY, target.offsetY, t),
    arcBlend: lerp(curr.arcBlend, target.arcBlend, t),
    closedLine: lerp(curr.closedLine, target.closedLine, t),
    lidSlant: lerp(curr.lidSlant ?? 0, target.lidSlant ?? 0, t),
    lidClose: lerp(curr.lidClose ?? 0, target.lidClose ?? 0, t),
  };
}

export function lerpMouth(curr: MouthMorphState, target: MouthMorphState, t: number): MouthMorphState {
  return {
    width: lerp(curr.width, target.width, t),
    curve: lerp(curr.curve, target.curve, t),
    asymmetry: lerp(curr.asymmetry, target.asymmetry, t),
    tiltDeg: lerp(curr.tiltDeg, target.tiltDeg, t),
    offsetX: lerp(curr.offsetX, target.offsetX, t),
    offsetY: lerp(curr.offsetY, target.offsetY, t),
    openness: lerp(curr.openness, target.openness, t),
    roundness: lerp(curr.roundness, target.roundness, t),
  };
}

export function resolveBehaviorExpression(
  behaviorState: SocioBehaviorState,
  requestedExpression: SocioExpression
): SocioExpression {
  switch (behaviorState) {
    case 'REST_MODE':
    case 'SLEEPING':
      return 'durmiendo';
    case 'LISTENING':
      return requestedExpression === 'sorprendido' || requestedExpression === 'empatico'
        ? requestedExpression
        : 'escuchando';
    case 'EVENT_INTERRUPT':
      return 'escuchando';
    case 'THINKING':
      return requestedExpression === 'juicio' || requestedExpression === 'desconfiado'
        ? requestedExpression
        : 'pensando';
    case 'RECONNECTING':
      return 'pensando';
    case 'CELEBRATING':
      return requestedExpression === 'riendo' ? 'riendo' : 'celebrando';
    case 'LAUGHING':
      return requestedExpression === 'celebrando' ? 'celebrando' : 'riendo';
    case 'SURPRISED':
      return 'sorprendido';
    case 'TEASING':
      return requestedExpression === 'juicio' ||
        requestedExpression === 'guinando' ||
        requestedExpression === 'desconfiado' ||
        requestedExpression === 'enfadado' ||
        requestedExpression === 'chulo'
        ? requestedExpression
        : 'vacilon';
    case 'SMOKING':
      return requestedExpression === 'vacilon' || requestedExpression === 'empatico'
        ? requestedExpression
        : 'normal';
    case 'DRINKING':
    case 'COFFEE':
      return requestedExpression;
    case 'ERROR':
      return 'error';
    case 'OFFLINE':
      return 'desconectado';
    case 'IDLE_ANIMATION':
    case 'SPEAKING':
    case 'IDLE':
    default:
      return requestedExpression;
  }
}

export function gazeDirectionToOffset(gaze?: GazeDirection): { x: number; y: number } {
  switch (gaze) {
    case 'left':
      return { x: -13, y: 1 };
    case 'right':
      return { x: 13, y: 1 };
    case 'up':
      return { x: 2, y: -11 };
    case 'center':
    default:
      return { x: 0, y: 0 };
  }
}
