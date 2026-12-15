/**
 * Detector de intención instantáneo de SOCIO (sin llamadas a la IA).
 *
 * Idea tomada del "IntentionModule" de Customizable-AI-Chatbot: clasificar el
 * mensaje ANTES de generar la respuesta. Aquí lo hacemos con reglas locales
 * (0 ms, 0 coste, funciona igual en web, servidor y para la ESP32) para que:
 *   1. La cara reaccione en cuanto el colega termina de hablar ("anticipación").
 *   2. El prompt reciba una pista de cómo encarar el turno.
 *   3. El motor de ánimo sepa qué ha pasado en la charla.
 */
import type { GazeDirection, SocioExpression, VoiceRegister } from './types.ts';

export type SocioIntent =
  | 'insulto'          // le faltan al respeto a SOCIO
  | 'momento_jodido'   // alguien lo está pasando mal de verdad
  | 'orden_accion'     // "échate un cigarro", "ponte las gafas"...
  | 'memoria'          // "acuérdate de...", "olvida eso"
  | 'anecdota'         // cuenta una liada / historia
  | 'pregunta'         // pregunta seria o de datos
  | 'piropo'           // le dicen algo bonito o le ríen la gracia
  | 'saludo'
  | 'despedida'
  | 'charla';

export interface IntentAnticipation {
  /** Expresión que la cara pone YA, antes de que llegue la respuesta. */
  expression: SocioExpression;
  gaze: GazeDirection;
  /** Registro de voz sugerido para el turno. */
  register: VoiceRegister;
}

export interface IntentResult {
  intent: SocioIntent;
  /** 0-1. Por debajo de 0.5 es una corazonada. */
  confidence: number;
  anticipation: IntentAnticipation;
  /** Pista breve para el prompt del turno. */
  promptHint: string;
}

/** Quita tildes y pasa a minúsculas para comparar sin líos. */
export function normalizeEs(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const RULES: Array<{ intent: SocioIntent; weight: number; patterns: RegExp[] }> = [
  {
    intent: 'momento_jodido',
    weight: 1.4,
    patterns: [
      /\b(estoy|me siento|ando) (fatal|mal|jodido|hundido|triste|solo|agobiado|reventado)\b/,
      /\b(ha muerto|se ha muerto|fallecio|funeral|cancer|hospital|urgencias)\b/,
      /\b(me ha dejado|lo hemos dejado|me han despedido|ansiedad|depresion|no puedo mas)\b/,
      /\b(lo estoy pasando mal|estoy hecho polvo|vaya mierda de dia|no tengo ganas de nada)\b/,
    ],
  },
  {
    intent: 'insulto',
    weight: 1.2,
    patterns: [
      /\b(eres|socio eres|vaya) (un |una )?(inutil|tonto|idiota|imbecil|gilipollas|subnormal|mierda|basura|pesado|cansino|payaso|lerdo|torpe)\b/,
      /\b(callate|cierra la boca|no te aguanto|que te den|vete a la mierda|me tienes harto|pedazo de chatarra|cacharro de mierda)\b/,
      /\b(no sirves para nada|maquina estupida|robot de mierda)\b/,
    ],
  },
  {
    intent: 'orden_accion',
    weight: 1.1,
    patterns: [
      /^(socio,? )?(echate|enciendete|fumate|ponte|quitate|saluda|baila|rie|riete|duermete|celebra|brinda|aplaude|tomate|bebete|haz)\b/,
      /\b(echate un (cigarro|piti|pitillo|cafe|siesta)|vamos a tomar (una|unas) (cerveza|cana|canas))\b/,
    ],
  },
  {
    intent: 'memoria',
    weight: 1.1,
    patterns: [
      /\b(acuerdate de|recuerda que|apunta que|guarda (esto|que)|no lo compartas|esto queda entre nosotros|olvida (eso|esa|lo de)|corrige lo que)\b/,
    ],
  },
  {
    intent: 'despedida',
    weight: 1,
    patterns: [/\b(me voy|me piro|hasta luego|hasta manana|buenas noches|nos vemos|chao|adios|me abro)\b/],
  },
  {
    intent: 'saludo',
    weight: 0.9,
    patterns: [/^(hola|buenas|que pasa|que tal|ey|eh socio|buenos dias|que hay)\b/],
  },
  {
    intent: 'piropo',
    weight: 0.9,
    patterns: [
      /\b(jaja|jeje|jajaja|me meo|me parto|que crack|eres un crack|eres el mejor|te quiero|que bueno|buenisimo|maquina|fiera|idolo)\b/,
    ],
  },
  {
    intent: 'anecdota',
    weight: 0.8,
    patterns: [
      /\b(no te vas a creer|sabes que me ha pasado|te cuento|ayer|anoche|el otro dia|esta manana|resulta que|me ha pasado)\b/,
      /\b(he perdido|se me ha olvidado|la he liado|menuda liada|me han pillado|me he caido|he roto)\b/,
    ],
  },
  {
    intent: 'pregunta',
    weight: 0.7,
    patterns: [/\?\s*$/, /^(que|como|cuando|donde|cual|cuanto|cuantos|por que|quien|sabes|me explicas|explicame)\b/],
  },
];

const ANTICIPATION: Record<SocioIntent, IntentAnticipation> = {
  insulto: { expression: 'juicio', gaze: 'center', register: 'vacilon' },
  momento_jodido: { expression: 'empatico', gaze: 'center', register: 'serio' },
  orden_accion: { expression: 'vacilon', gaze: 'center', register: 'vacilon' },
  memoria: { expression: 'escuchando', gaze: 'up', register: 'complice' },
  anecdota: { expression: 'escuchando', gaze: 'center', register: 'vacilon' },
  pregunta: { expression: 'pensando', gaze: 'up', register: 'normal' },
  piropo: { expression: 'riendo', gaze: 'center', register: 'risa' },
  saludo: { expression: 'vacilon', gaze: 'center', register: 'normal' },
  despedida: { expression: 'guinando', gaze: 'center', register: 'complice' },
  charla: { expression: 'escuchando', gaze: 'center', register: 'normal' },
};

const HINTS: Record<SocioIntent, string> = {
  insulto:
    'Te están faltando. Devuélvela con chulería y gracia, UNA pulla rápida e ingeniosa, sin insultos graves ni rencor; luego sigue como si nada.',
  momento_jodido:
    'Alguien lo está pasando mal de verdad. Cero vacile: cercano, sincero, pregunta cómo está. Nada de chistes.',
  orden_accion: 'Es una orden directa de acción física. Ejecuta la herramienta y suelta UNA frase corta con chispa.',
  memoria: 'Es un comando de memoria. Usa la herramienta adecuada y confirma en una frase con gracia.',
  anecdota:
    'Te están contando una historia. Reacciona como colega: exagera, compárala con algo absurdo o con un recuerdo del grupo, y pica un poco.',
  pregunta:
    'Es una pregunta. Responde de verdad y con datos correctos, pero con tu estilo: remata con una coletilla o comparación graciosa.',
  piropo: 'Te están riendo la gracia o halagando. Disfrútalo con chulería, hazte el interesante y devuelve la pelota.',
  saludo: 'Es un saludo. Saluda como un colega del bar, con algo concreto (la hora, el último tema, un recuerdo), no genérico.',
  despedida: 'Se despiden. Despídete corto y con una pulla cariñosa o un "mañana me lo cuentas".',
  charla: 'Charla normal. Aporta algo tuyo: una opinión con salsa, una comparación absurda o una pregunta que pique.',
};

export function detectIntent(text: string): IntentResult {
  const norm = normalizeEs(text || '');
  let best: { intent: SocioIntent; score: number } = { intent: 'charla', score: 0 };

  for (const rule of RULES) {
    let hits = 0;
    for (const p of rule.patterns) if (p.test(norm)) hits++;
    if (hits === 0) continue;
    const score = rule.weight * (1 + 0.25 * (hits - 1));
    if (score > best.score) best = { intent: rule.intent, score };
  }

  const confidence = best.intent === 'charla' ? 0.4 : Math.min(1, 0.45 + best.score * 0.35);
  return {
    intent: best.intent,
    confidence: Number(confidence.toFixed(2)),
    anticipation: ANTICIPATION[best.intent],
    promptHint: HINTS[best.intent],
  };
}
