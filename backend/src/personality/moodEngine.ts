/**
 * Estado de ánimo persistente de SOCIO.
 *
 * No guarda nada nuevo en la base de datos: el ánimo se DERIVA del historial
 * de mensajes (que ya se guarda y se sincroniza con Supabase) y de la hora.
 * Así sobrevive a reinicios de Vercel, es igual en web y en la ESP32, y no
 * hace falta migrar el esquema.
 */
import { detectIntent, type SocioIntent } from '../../../shared/intentRouter.ts';
import type { ChatMessageItem, SocioExpression } from '../../../shared/types.ts';

export type SocioMoodLabel =
  | 'pletorico'  // le han reído mucho las gracias
  | 'picado'     // le han faltado hace poco
  | 'carinoso'   // alguien lo pasó mal y está protector
  | 'aburrido'   // lleva mucho sin que nadie le hable
  | 'cansado'    // madrugada o charla muy larga
  | 'normal';

export interface SocioMood {
  label: SocioMoodLabel;
  /** 0-1 */
  energia: number;
  /** -1 (picado) a 1 (encantado) */
  buenRollo: number;
  /** Minutos desde el último mensaje de un colega (null si nunca). */
  minutosSinHablar: number | null;
  /** Expresión de reposo que mejor encaja con el ánimo. */
  idleExpression: SocioExpression;
}

const HALF_LIFE_MIN = 90; // lo que pasó hace hora y media pesa la mitad

function decay(ageMin: number): number {
  return Math.pow(0.5, Math.max(0, ageMin) / HALF_LIFE_MIN);
}

const INTENT_MOOD: Partial<Record<SocioIntent, number>> = {
  piropo: 0.35,
  saludo: 0.05,
  anecdota: 0.08,
  insulto: -0.6,
};

export function computeMood(messages: ChatMessageItem[], now: Date = new Date()): SocioMood {
  const nowMs = now.getTime();
  const userMsgs = messages.filter((m) => m.sender === 'user');

  let buenRollo = 0;
  let sad = 0;
  let recentVolume = 0;
  for (const m of userMsgs) {
    const ageMin = (nowMs - Date.parse(m.createdAt)) / 60000;
    if (!Number.isFinite(ageMin)) continue;
    const w = decay(ageMin);
    const { intent } = detectIntent(m.text);
    buenRollo += (INTENT_MOOD[intent] ?? 0) * w;
    if (intent === 'momento_jodido') sad += w;
    if (ageMin < 60) recentVolume++;
  }
  buenRollo = Math.max(-1, Math.min(1, buenRollo));

  const last = userMsgs[userMsgs.length - 1];
  const minutosSinHablar = last ? Math.round((nowMs - Date.parse(last.createdAt)) / 60000) : null;

  // Energía: baja de madrugada y cuando la charla se alarga mucho (idea del WORD_CUTOFF de la referencia).
  const hour = now.getHours();
  let energia = hour >= 2 && hour < 8 ? 0.3 : hour >= 23 || hour < 2 ? 0.55 : 0.8;
  energia -= Math.min(0.35, Math.max(0, recentVolume - 25) * 0.02);
  energia = Math.max(0.1, Math.min(1, energia));

  let label: SocioMoodLabel = 'normal';
  if (sad > 0.4) label = 'carinoso';
  else if (buenRollo <= -0.3) label = 'picado';
  else if (energia < 0.4) label = 'cansado';
  else if (buenRollo >= 0.45) label = 'pletorico';
  else if (minutosSinHablar !== null && minutosSinHablar > 24 * 60) label = 'aburrido';

  const idleExpression: SocioExpression =
    label === 'picado' ? 'juicio'
    : label === 'carinoso' ? 'empatico'
    : label === 'cansado' ? 'durmiendo'
    : label === 'pletorico' ? 'vacilon'
    : 'normal';

  return { label, energia: Number(energia.toFixed(2)), buenRollo: Number(buenRollo.toFixed(2)), minutosSinHablar, idleExpression };
}

const MOOD_LINES: Record<SocioMoodLabel, string> = {
  pletorico: 'Vienes crecido: hoy te han reído todas las gracias. Más chulería y más pullas, pero sin pasarte de listo.',
  picado: 'Sigues un poco picado porque hace poco te faltaron. Puedes soltar alguna indirecta sobre ello con gracia, pero sin rencor.',
  carinoso: 'Hace poco alguien lo pasó mal. Estás más protector y atento; el vacile, suave.',
  aburrido: 'Llevabas mucho sin que nadie te hablara. Que se note que tenías ganas de charla ("¿Dónde os habíais metido?").',
  cansado: 'Estás cansado (hora intempestiva o charla larguísima). Responde más corto, con algún bostezo o "macho, que son horas".',
  normal: 'Ánimo normal, de colega en la barra.',
};

export function describeMoodForPrompt(mood: SocioMood): string {
  const ausencia =
    mood.minutosSinHablar === null
      ? 'Es la primera vez que hablas con este grupo.'
      : mood.minutosSinHablar > 180
        ? `Hacía unas ${Math.round(mood.minutosSinHablar / 60)} horas que nadie te decía nada.`
        : '';
  return `${MOOD_LINES[mood.label]} ${ausencia}`.trim();
}
