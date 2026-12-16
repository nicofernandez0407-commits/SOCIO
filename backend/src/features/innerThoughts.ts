/**
 * Pensamientos que SOCIO no dice en voz alta (idea sacada de Open-LLM-VTuber).
 *
 * El modelo añade, a veces, al final de su respuesta escrita un pensamiento entre
 * dobles corchetes: «Venga, cuéntame. [[otra vez con la dieta…]]». Aquí se separa:
 * lo hablado va al TTS y al historial; el pensamiento se pinta aparte, en gris y
 * en cursiva. Nunca se usa en la voz en directo (allí lo diría en alto).
 */

export const THOUGHT_MAX_CHARS = 140;

export const INNER_THOUGHT_RULE = `PENSAMIENTOS QUE NO DICES (solo en respuestas escritas):
- Más o menos en 1 de cada 3 respuestas, añade AL FINAL un pensamiento corto entre dobles corchetes, por ejemplo: [[otra vez este con la dieta…]].
- Es lo que piensas pero te callas: más chulo, más sincero o más cotilla que lo que dices. Máximo 12 palabras, en minúscula, sin emojis.
- Nunca dentro de la frase, nunca dos pensamientos, nunca cuando la charla va en serio (seriousMode) y nunca algo cruel o privado de otro colega.`;

export interface SplitThought {
  spoken: string;
  thought: string | null;
}

/** Separa «texto [[pensamiento]]» en lo hablado y lo pensado. Tolera corchetes sin cerrar. */
export function extractInnerThought(raw: string): SplitThought {
  const text = String(raw ?? '');
  const thoughts: string[] = [];
  let spoken = text.replace(/\[\[([\s\S]*?)\]\]/g, (_m, inner: string) => {
    const clean = inner.trim();
    if (clean) thoughts.push(clean);
    return ' ';
  });
  // «[[pensamiento» sin cerrar al final de la respuesta
  const open = spoken.lastIndexOf('[[');
  if (open >= 0) {
    const tail = spoken.slice(open + 2).trim();
    if (tail) thoughts.push(tail);
    spoken = spoken.slice(0, open);
  }
  spoken = spoken.replace(/\]\]/g, '').replace(/\s{2,}/g, ' ').trim();
  let thought: string | null = thoughts[0] ?? null;
  if (thought) {
    thought = thought.replace(/^[«"'(\s]+|[»"')\s]+$/g, '').trim();
    if (thought.length > THOUGHT_MAX_CHARS) thought = `${thought.slice(0, THOUGHT_MAX_CHARS - 1).trimEnd()}…`;
    if (!thought) thought = null;
  }
  return { spoken, thought };
}
