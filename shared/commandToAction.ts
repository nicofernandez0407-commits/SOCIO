import type {
  ActionDescriptor,
  CharacterEventId,
  CommandEvaluationResult,
  DeclarativeAnimationSpec,
  SoundEffectId,
} from './types.ts';

function normalizeSpanish(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¡!¿?.,;:()"'`«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const CORE_ACTION_CATALOG: ActionDescriptor[] = [
  {
    id: 'smoke_cigar',
    name: 'Fumar un cigarro',
    semanticIntent: 'smoke_cigarette',
    synonyms: ['fumar', 'cigarro', 'cigarrillo', 'piti', 'pitillo', 'tabaco', 'calada', 'humo'],
    commonExpressions: [
      'echate un cigarro',
      'fumate uno',
      'enciendete uno',
      'enciendete un cigarro',
      'vamos a fumar',
      'date una calada',
      'fuma un piti',
      'echate un piti',
      'ponte un cigarro',
      'saca el tabaco',
    ],
    responses: [
      'Ahora sí que me has entendido.',
      'Venga, que llevo un rato esperando.',
      'Este momento necesitaba un cigarro.',
      'No me lo digas dos veces.',
    ],
    objectSlug: 'cigar',
    animationId: 'smoke_cigar',
    soundEffects: ['whoosh', 'puff'],
    priority: 72,
    estimatedDurationMs: 12000,
    interruptible: true,
    cooldownMs: 8000,
    allowInSpontaneous: true,
    behaviorState: 'SMOKING',
  },
  {
    id: 'drink_beer',
    name: 'Beber cerveza',
    semanticIntent: 'drink_beer',
    synonyms: ['cerveza', 'birra', 'cana', 'tercio', 'botellin', 'cervecita', 'trago'],
    commonExpressions: [
      'tomate una birra',
      'tomate una cerveza',
      'vamos a tomar una cerveza',
      'echate una cerveza',
      'echate una birra',
      'bebete algo',
      'abre una birra',
      'pegate un trago',
      'pide una cana',
    ],
    responses: [
      'Eso ya es hablar mi idioma.',
      'Una fresquita no se rechaza.',
      'Por fin alguien con criterio.',
      'A tu salud, socio.',
    ],
    objectSlug: 'beer_bottle',
    animationId: 'drink_beer',
    soundEffects: ['pop', 'sip'],
    priority: 74,
    estimatedDurationMs: 6400,
    interruptible: true,
    cooldownMs: 6000,
    allowInSpontaneous: true,
    behaviorState: 'DRINKING',
  },
  {
    id: 'toast',
    name: 'Brindar',
    semanticIntent: 'toast_celebrate_drink',
    synonyms: ['brindar', 'brindis', 'chin chin', 'salud'],
    commonExpressions: [
      'vamos a brindar',
      'brinda por ello',
      'haz un brindis',
      'choca esa botella',
      'brinda con nosotros',
      'brindemos',
    ],
    responses: [
      '¡Arriba esas botellas, socios!',
      'Por nosotros, que somos pocos y cobardes.',
      '¡Chin chin, fenómeno!',
    ],
    objectSlug: 'beer_bottle',
    animationId: 'toast',
    soundEffects: ['whoosh', 'clink'],
    priority: 76,
    estimatedDurationMs: 4200,
    interruptible: true,
    cooldownMs: 5000,
    allowInSpontaneous: false,
    behaviorState: 'DRINKING',
  },
  {
    id: 'drink_coffee',
    name: 'Tomar café',
    semanticIntent: 'drink_coffee',
    synonyms: ['cafe', 'cafelito', 'cortado', 'espresso', 'taza'],
    commonExpressions: [
      'tomate un cafe',
      'vamos a por un cafelito',
      'preparate un cafe',
      'echate un cafe',
      'tomate un cafelito',
      'necesitas un cafe',
      'bebe cafe',
    ],
    responses: [
      'Necesito esto para funcionar.',
      'Venga, dame un segundo.',
      'Esto sí que es productividad.',
      'Calentito y sin tonterías.',
    ],
    objectSlug: 'coffee_cup',
    animationId: 'drink_coffee',
    soundEffects: ['whoosh', 'sip'],
    priority: 73,
    estimatedDurationMs: 6000,
    interruptible: true,
    cooldownMs: 6000,
    allowInSpontaneous: true,
    behaviorState: 'COFFEE',
  },
  {
    id: 'wear_glasses',
    name: 'Ponerse gafas de sol',
    semanticIntent: 'wear_sunglasses',
    synonyms: ['gafas', 'gafas de sol', 'chulo', 'postureo', 'facha'],
    commonExpressions: [
      'ponte las gafas',
      'ponte chulo',
      'saca las gafas',
      'ponte las de sol',
      'modo jefe',
      'ponte las gafas de sol',
    ],
    responses: [
      'Ahora sí, respeto.',
      'Que se note quién ha llegado.',
      'Subiendo el nivel de la mesa.',
    ],
    objectSlug: 'sunglasses',
    animationId: 'wear_glasses',
    soundEffects: ['whoosh', 'glasses_snap'],
    priority: 71,
    estimatedDurationMs: 5400,
    interruptible: true,
    cooldownMs: 5000,
    allowInSpontaneous: true,
    behaviorState: 'TEASING',
  },
  {
    id: 'wave',
    name: 'Saludar',
    semanticIntent: 'wave_greeting',
    synonyms: ['saluda', 'saludar', 'hola', 'despidete'],
    commonExpressions: [
      'saluda',
      'di hola',
      'saluda a estos',
      'saluda a la gente',
      'haz un saludo',
      'saluda al grupo',
      'mueve la mano',
    ],
    responses: [
      '¿Qué pasa, tropa?',
      'Muy buenas, cuadrilla.',
      'Aquí está el jefe, saludando como toca.',
    ],
    objectSlug: null,
    animationId: 'wave',
    soundEffects: ['whoosh', 'pop'],
    priority: 75,
    estimatedDurationMs: 3200,
    interruptible: true,
    cooldownMs: 3000,
    allowInSpontaneous: false,
    behaviorState: 'TEASING',
  },
  {
    id: 'clap',
    name: 'Aplaudir',
    semanticIntent: 'applaud',
    synonyms: ['aplaude', 'aplaudir', 'aplauso', 'ovacion', 'bravo'],
    commonExpressions: [
      'aplaude',
      'dale un aplauso',
      'venga aplaude',
      'echale un aplauso',
      'aplaudele',
      'haz palmas',
    ],
    responses: [
      '¡Venga, menudo espectáculo!',
      'Eso se merece palmas, macho.',
      '¡Bravo, campeón!',
    ],
    objectSlug: null,
    animationId: 'clap',
    soundEffects: ['clap', 'pop'],
    priority: 74,
    estimatedDurationMs: 3400,
    interruptible: true,
    cooldownMs: 3000,
    allowInSpontaneous: false,
    behaviorState: 'CELEBRATING',
  },
  {
    id: 'slow_clap',
    name: 'Aplauso lento irónico',
    semanticIntent: 'sarcastic_slow_clap',
    synonyms: ['aplauso lento', 'ironia', 'sarcasmo'],
    commonExpressions: [
      'aplauso lento',
      'aplaude lento',
      'aplaude con ironia',
      'dale un aplauso sarcastico',
    ],
    responses: [
      'Enhorabuena… de verdad, qué proeza.',
      'Impresionante jugada, genio.',
    ],
    objectSlug: null,
    animationId: 'slow_clap',
    soundEffects: ['clap'],
    priority: 72,
    estimatedDurationMs: 4200,
    interruptible: true,
    cooldownMs: 4000,
    allowInSpontaneous: true,
    behaviorState: 'TEASING',
  },
  {
    id: 'scratch_face',
    name: 'Rascarse o tocarse la cara',
    semanticIntent: 'scratch_face',
    synonyms: ['rascate', 'rascarse', 'tocate la cara', 'rasca'],
    commonExpressions: [
      'rascate',
      'tocate la cara',
      'rascate la cara',
      'rascate un poco',
    ],
    responses: [
      'A ver, que me pica el moflete digital.',
      'Déjame pensar mientras me rasco.',
    ],
    objectSlug: null,
    animationId: 'scratch_face',
    soundEffects: ['tap'],
    priority: 65,
    estimatedDurationMs: 3100,
    interruptible: true,
    cooldownMs: 4500,
    allowInSpontaneous: true,
    behaviorState: 'IDLE_ANIMATION',
  },
  {
    id: 'yawn',
    name: 'Bostezar',
    semanticIntent: 'yawn',
    synonyms: ['bosteza', 'bostezar', 'bostezo'],
    commonExpressions: ['bosteza', 'echate un bostezo', 'haz como que tienes sueno'],
    responses: ['Qué aburrimiento lleváis encima…', 'Uf, vaya sueño me ha entrado.'],
    objectSlug: null,
    animationId: 'yawn',
    soundEffects: ['yawn_sigh'],
    priority: 60,
    estimatedDurationMs: 3400,
    interruptible: true,
    cooldownMs: 8000,
    allowInSpontaneous: true,
    behaviorState: 'IDLE_ANIMATION',
  },
  {
    id: 'sneeze',
    name: 'Estornudar',
    semanticIntent: 'sneeze',
    synonyms: ['estornuda', 'estornudar', 'achis'],
    commonExpressions: ['estornuda', 'haz achis', 'suelta un estornudo'],
    responses: ['¡Achís! Perdón, alergia a tanta tontería.', '¡Jesús para mí mismo!'],
    objectSlug: 'reaction_cloud',
    animationId: 'sneeze',
    soundEffects: ['sneeze'],
    priority: 68,
    estimatedDurationMs: 2600,
    interruptible: true,
    cooldownMs: 9000,
    allowInSpontaneous: true,
    behaviorState: 'SURPRISED',
  },
  {
    id: 'laugh',
    name: 'Reírse',
    semanticIntent: 'laugh',
    synonyms: ['riete', 'reir', 'carcajada', 'risas'],
    commonExpressions: [
      'riete',
      'echate unas risas',
      'echate una risa',
      'suelta una carcajada',
      'parte de risa',
    ],
    responses: [
      '¡JAJAJA, es que no puedo contigo!',
      'Qué barbaridad, me parto.',
      'Menudo cuadro tenéis montado.',
    ],
    objectSlug: null,
    animationId: 'laugh',
    soundEffects: ['boing', 'pop'],
    priority: 74,
    estimatedDurationMs: 3400,
    interruptible: true,
    cooldownMs: 3000,
    allowInSpontaneous: false,
    behaviorState: 'LAUGHING',
  },
  {
    id: 'sleep',
    name: 'Dormir / Siesta',
    semanticIntent: 'sleep_nap',
    synonyms: ['duerme', 'dormir', 'siesta', 'descansa'],
    commonExpressions: [
      'echate una siesta',
      'vete a dormir',
      'descansa',
      'duerme un rato',
      'ponte a dormir',
    ],
    responses: [
      'Venga, cinco minutos y ni uno más…',
      'Me echo una cabezadita, si pasa algo me tocáis.',
    ],
    objectSlug: 'reaction_cloud',
    animationId: 'sleep',
    soundEffects: ['snore_bubble'],
    priority: 66,
    estimatedDurationMs: 7200,
    interruptible: true,
    cooldownMs: 8000,
    allowInSpontaneous: false,
    behaviorState: 'SLEEPING',
  },
  {
    id: 'hiccup',
    name: 'Tener hipo',
    semanticIntent: 'hiccup',
    synonyms: ['hipo'],
    commonExpressions: ['ten hipo', 'haz que tienes hipo', 'pilla hipo'],
    responses: ['¡Hip! Ostia, qué susto.', '¡Hip! Esto de beber tan rápido…'],
    objectSlug: null,
    animationId: 'hiccup',
    soundEffects: ['hiccup'],
    priority: 62,
    estimatedDurationMs: 3800,
    interruptible: true,
    cooldownMs: 12000,
    allowInSpontaneous: true,
    behaviorState: 'SURPRISED',
  },
  {
    id: 'celebrate',
    name: 'Celebrar',
    semanticIntent: 'celebrate',
    synonyms: ['celebra', 'celebrar', 'celebracion', 'fiesta', 'confeti'],
    commonExpressions: [
      'celebralo',
      'haz una celebracion',
      'monta una fiesta',
      'tira confeti',
      'celebralo por todo lo alto',
    ],
    responses: [
      '¡A lo grande, como tiene que ser!',
      '¡Eso hay que celebrarlo, socio!',
      '¡Fiesta en la mesa!',
    ],
    objectSlug: 'celebration_confetti',
    animationId: 'celebrate',
    soundEffects: ['chime_celebrate', 'pop'],
    priority: 77,
    estimatedDurationMs: 4200,
    interruptible: true,
    cooldownMs: 5000,
    allowInSpontaneous: false,
    behaviorState: 'CELEBRATING',
  },
  {
    id: 'judge_look',
    name: 'Mirada de juicio',
    semanticIntent: 'judgmental_look',
    synonyms: ['juicio', 'juzgar', 'sospecha', 'mirada de juicio'],
    commonExpressions: [
      'pon cara de juicio',
      'mirada de juicio',
      'juzgale',
      'mirale mal',
      'pon cara de no me lo creo',
    ],
    responses: ['A ver, explícame esa película…', 'Sí, claro… y yo me lo creo.'],
    objectSlug: null,
    animationId: 'judge_look',
    soundEffects: ['tap'],
    priority: 64,
    estimatedDurationMs: 3000,
    interruptible: true,
    cooldownMs: 5000,
    allowInSpontaneous: true,
    behaviorState: 'TEASING',
  },
  {
    id: 'gossip_look',
    name: 'Mirada de cotilla',
    semanticIntent: 'curious_gossip_look',
    synonyms: ['cotilla', 'cotillear', 'chusmear', 'curioso'],
    commonExpressions: [
      'pon cara de cotilla',
      'mira de cotilla',
      'cotillea',
      'asomate a cotillear',
    ],
    responses: ['Ojo, que esto promete salseo…', 'Cuenta, cuenta, que pongo la oreja.'],
    objectSlug: null,
    animationId: 'gossip_look',
    soundEffects: ['pop'],
    priority: 62,
    estimatedDurationMs: 3200,
    interruptible: true,
    cooldownMs: 6000,
    allowInSpontaneous: true,
    behaviorState: 'TEASING',
  },
  {
    id: 'wink',
    name: 'Guiño',
    semanticIntent: 'wink',
    synonyms: ['guino', 'guina', 'complice'],
    commonExpressions: ['guina un ojo', 'haz un guino', 'guinanos un ojo'],
    responses: ['Trato hecho, socio.', 'Entre tú y yo queda.'],
    objectSlug: null,
    animationId: 'wink',
    soundEffects: ['pop'],
    priority: 64,
    estimatedDurationMs: 1800,
    interruptible: true,
    cooldownMs: 3000,
    allowInSpontaneous: true,
    behaviorState: 'TEASING',
  },
  {
    id: 'hangover',
    name: 'Expresión de resaca',
    semanticIntent: 'hangover_face',
    synonyms: ['resaca', 'hecho polvo', 'reventado'],
    commonExpressions: ['pon cara de resaca', 'cara de resaca', 'haz que tienes resaca'],
    responses: ['No gritéis que me retumba la pantalla…', 'Qué domingo más largo, macho.'],
    objectSlug: null,
    animationId: 'hangover',
    soundEffects: ['yawn_sigh'],
    priority: 62,
    estimatedDurationMs: 3800,
    interruptible: true,
    cooldownMs: 8000,
    allowInSpontaneous: true,
    behaviorState: 'IDLE_ANIMATION',
  },
  {
    id: 'indignant',
    name: 'Expresión de indignación',
    semanticIntent: 'indignant_face',
    synonyms: ['indignacion', 'indignado', 'ofendido', 'enfadado'],
    commonExpressions: [
      'pon cara de indignado',
      'indignate',
      'hazte el ofendido',
      'cara de indignacion',
    ],
    responses: ['¡Pero tú te estás escuchando?!', 'Hasta aquí hemos llegado, socio.'],
    objectSlug: null,
    animationId: 'indignant',
    soundEffects: ['boing'],
    priority: 64,
    estimatedDurationMs: 3200,
    interruptible: true,
    cooldownMs: 5000,
    allowInSpontaneous: true,
    behaviorState: 'TEASING',
  },

  // ---------------------------------------------------------------------------
  // Estados nuevos: se disparan pidiéndoselo («socio, emborráchate») y también
  // encadenados (3 birras seguidas → borracho → otra → pota → otra → KO).
  // ---------------------------------------------------------------------------
  {
    id: 'get_drunk',
    name: 'Ponerse borracho',
    semanticIntent: 'get_drunk',
    synonyms: ['borracho', 'borracha', 'emborrachate', 'pedo', 'ciego', 'pedal', 'chupito', 'chupitos', 'tajada', 'mamado'],
    commonExpressions: [
      'emborrachate',
      'estas borracho',
      'ponte borracho',
      'pilla un pedo',
      'pillate un pedo',
      'ponte ciego',
      'ponte pedo',
      'echate un chupito',
      'tomate un chupito',
      'haz de borracho',
      'una mas y nos vamos',
      'vas pedo',
    ],
    responses: [
      'Yo no estoy borracho, el que se mueve eres tú.',
      'Te quiero mucho, ¿eh? Pero mucho.',
      'Una más y nos vamos. Que es mentira, pero bueno.',
    ],
    objectSlug: 'beer_bottle',
    animationId: 'get_drunk',
    soundEffects: ['hiccup'],
    priority: 78,
    estimatedDurationMs: 14000,
    interruptible: true,
    cooldownMs: 8000,
    allowInSpontaneous: false,
    behaviorState: 'DRUNK',
  },
  {
    id: 'vomit',
    name: 'Vomitar',
    semanticIntent: 'vomit',
    synonyms: ['vomita', 'vomitar', 'vomitando', 'pota', 'potar', 'potando', 'arcada', 'arcadas'],
    commonExpressions: [
      'vomita',
      'echa la pota',
      'echate la pota',
      'echa hasta la primera papilla',
      'vas a vomitar',
      'te vas a potar',
      'potea',
      'haz que vomitas',
    ],
    responses: ['No ha pasado nada. Aquí no ha pasado nada.', 'Uff… eso era la tercera birra.', 'Ni una palabra a nadie.'],
    objectSlug: null,
    animationId: 'vomit',
    soundEffects: ['retch'],
    priority: 79,
    estimatedDurationMs: 5600,
    interruptible: true,
    cooldownMs: 8000,
    allowInSpontaneous: false,
    behaviorState: 'SICK',
  },
  {
    id: 'faint',
    name: 'Desmayarse',
    semanticIntent: 'faint',
    synonyms: ['desmayate', 'desmayo', 'desmayar', 'desmayarte', 'ko', 'grogui'],
    commonExpressions: [
      'desmayate',
      'te vas a desmayar',
      'hazte el muerto',
      'te has quedado ko',
      'quedate ko',
      'caete redondo',
      'haz que te desmayas',
      'se te va',
    ],
    responses: ['¿Quién ha apagado la luz?', '¿Me habéis echado algo en la birra?', 'Estoy bien, estoy bien… ¿qué día es?'],
    objectSlug: null,
    animationId: 'faint',
    soundEffects: ['thud'],
    priority: 79,
    estimatedDurationMs: 6800,
    interruptible: true,
    cooldownMs: 8000,
    allowInSpontaneous: false,
    behaviorState: 'KO',
  },
  {
    id: 'scared',
    name: 'Cagarse de miedo',
    semanticIntent: 'scared',
    synonyms: ['asustate', 'susto', 'buu', 'buuu', 'cagado', 'acojonado', 'miedica'],
    commonExpressions: [
      'que viene la poli',
      'viene la policia',
      'asustate',
      'haz que tienes miedo',
      'hay una arana',
      'que miedo',
      'que viene tu madre',
      'te vas a cagar',
    ],
    responses: ['Yo no he sido. Yo estaba en mi casa.', '¡¿Dónde?! ¡¿Dónde?!', 'Ni se te ocurra volver a hacer eso.'],
    objectSlug: null,
    animationId: 'scared',
    soundEffects: ['shiver'],
    priority: 78,
    estimatedDurationMs: 4600,
    interruptible: true,
    cooldownMs: 6000,
    allowInSpontaneous: false,
    behaviorState: 'SCARED',
  },
  {
    id: 'in_love',
    name: 'Enamorarse',
    semanticIntent: 'in_love',
    synonyms: ['enamorate', 'enamorado', 'enamorada', 'flechazo', 'amor'],
    commonExpressions: [
      'enamorate',
      'estas enamorado',
      'te quiero socio',
      'te quiero',
      'quien te gusta',
      'mira que guapa',
      'mira que guapo',
      'pon ojitos',
      'pon cara de enamorado',
    ],
    responses: ['Para, para, que me pongo tonto.', 'Ay… no me mires así.', 'Esto no se lo cuentes al grupo.'],
    objectSlug: null,
    animationId: 'in_love',
    soundEffects: ['heartbeat'],
    priority: 76,
    estimatedDurationMs: 5600,
    interruptible: true,
    cooldownMs: 6000,
    allowInSpontaneous: false,
    behaviorState: 'IN_LOVE',
  },
  {
    id: 'dizzy',
    name: 'Mareado (agitar el móvil)',
    semanticIntent: 'dizzy',
    synonyms: ['mareado', 'mareate', 'mareo', 'vueltas'],
    commonExpressions: ['mareate', 'estas mareado', 'da vueltas', 'ponte mareado', 'que te mareo'],
    responses: ['Para, para… que veo tres de ti.', '¡Que no soy una coctelera, macho!', 'Uf… el suelo se mueve. ¿O eres tú?'],
    objectSlug: null,
    animationId: 'dizzy',
    soundEffects: ['boing'],
    priority: 80,
    estimatedDurationMs: 4200,
    interruptible: true,
    cooldownMs: 2500,
    allowInSpontaneous: false,
    behaviorState: 'DRUNK',
  },
  {
    id: 'party',
    name: 'Bailar / de fiesta',
    semanticIntent: 'party_dance',
    synonyms: ['baila', 'bailar', 'bailate', 'temazo', 'perreo', 'discoteca'],
    commonExpressions: [
      'baila',
      'ponte a bailar',
      'echate un baile',
      'vamonos de fiesta',
      'nos vamos de fiesta',
      'fiesta fiesta',
      'pon musica',
      'que empiece la fiesta',
      'temazo',
      'mueve el esqueleto',
    ],
    responses: ['Esta canción la pongo yo en mi boda.', '¡Que no pare, que no pare!', 'Mírame los pasos, aprende.'],
    objectSlug: null,
    animationId: 'party',
    soundEffects: ['party_beat'],
    priority: 76,
    estimatedDurationMs: 10000,
    interruptible: true,
    cooldownMs: 6000,
    allowInSpontaneous: false,
    behaviorState: 'PARTY',
  },
];

// --- Disambiguation Patterns (Rule 6.2: Distinguish commands vs narrative/meta/invitations) ---
const NEGATIVE_OR_META_PATTERNS: RegExp[] = [
  /\b(ayer|anoche|antes|luego|manana|la semana pasada|el ano pasado|cuando era|habia|estaba)\b/,
  /\b(me fume|me tome|me bebi|fumaba|bebia|tomaba|dormia|celebramos|aplaudieron|estornude)\b/,
  /\b(estamos hablando de|hablando de|que opinas de|sobre las|sobre los|por que la gente)\b/,
  /\b(no te eches|no fumes|no bebas|no tomes|no te pongas|no aplaudas|no saludes|no hagas|para ya)\b/,
];

const INVITATION_QUESTION_PATTERNS: RegExp[] = [
  /^(te apetece|quieres|te pongo|te echo|te preparo|fumas|bebes|tomas|tienes ganas de)\b/,
  /\?\s*$/,
];

export class ActionValidator {
  public validateDescriptor(action: Partial<ActionDescriptor>): action is ActionDescriptor {
    if (!action.id || !action.name || !action.semanticIntent) return false;
    if (!Array.isArray(action.responses) || action.responses.length === 0) return false;
    if (typeof action.estimatedDurationMs !== 'number' || action.estimatedDurationMs < 400 || action.estimatedDurationMs > 45000) {
      return false;
    }
    return true;
  }
}

export class CommandHistory {
  private entries: Array<{ actionId: CharacterEventId; utterance: string; ts: number }> = [];
  private maxEntries = 25;

  public record(actionId: CharacterEventId, utterance: string): void {
    this.entries.push({ actionId, utterance, ts: Date.now() });
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
  }

  public getLastAction(): CharacterEventId | null {
    return this.entries.length > 0 ? this.entries[this.entries.length - 1].actionId : null;
  }

  public getRecentIds(windowMs = 60_000): CharacterEventId[] {
    const cutoff = Date.now() - windowMs;
    return this.entries.filter((e) => e.ts >= cutoff).map((e) => e.actionId);
  }
}

export class ResponseGenerator {
  private lastIndexByAction = new Map<string, number>();

  public pick(action: ActionDescriptor): string {
    const list = action.responses;
    if (list.length === 0) return 'Hecho, socio.';
    if (list.length === 1) return list[0];

    const prev = this.lastIndexByAction.get(action.id) ?? -1;
    let idx = Math.floor(Math.random() * list.length);
    if (idx === prev) {
      idx = (idx + 1) % list.length;
    }
    this.lastIndexByAction.set(action.id, idx);
    return list[idx];
  }
}

export class ActionRegistry {
  private actions = new Map<CharacterEventId, ActionDescriptor>();
  private validator = new ActionValidator();

  constructor(initial: ActionDescriptor[] = CORE_ACTION_CATALOG) {
    for (const act of initial) {
      this.actions.set(act.id, { ...act });
    }
  }

  public list(): ActionDescriptor[] {
    return Array.from(this.actions.values());
  }

  public get(id: CharacterEventId): ActionDescriptor | null {
    return this.actions.get(id) ?? null;
  }

  public register(action: ActionDescriptor): boolean {
    if (!this.validator.validateDescriptor(action)) return false;
    this.actions.set(action.id, { ...action });
    return true;
  }

  public registerFromSpec(spec: DeclarativeAnimationSpec): boolean {
    if (!spec.validated || spec.status !== 'active') return false;
    const descriptor: ActionDescriptor = {
      id: spec.slug,
      name: spec.name,
      semanticIntent: spec.slug,
      synonyms: spec.triggerIntents.map(normalizeSpanish),
      commonExpressions: spec.triggerIntents.map(normalizeSpanish),
      responses: spec.responses.length > 0 ? spec.responses : ['¡Hecho, socio!'],
      objectSlug: spec.objectSlug,
      animationId: spec.id,
      soundEffects: spec.soundCues.map((c) => c.sound) as SoundEffectId[],
      priority: 72,
      estimatedDurationMs: spec.durationMs,
      interruptible: spec.interruptible,
      cooldownMs: 5000,
      allowInSpontaneous: true,
      behaviorState: 'IDLE_ANIMATION',
    };
    return this.register(descriptor);
  }

  public unregister(id: CharacterEventId): void {
    this.actions.delete(id);
  }
}

export class CommandPriorityManager {
  public resolveConflict(
    current: ActionDescriptor | null,
    incoming: ActionDescriptor
  ): { accept: boolean; reason: string } {
    if (!current) return { accept: true, reason: 'no_active_action' };
    if (incoming.priority >= current.priority) {
      return { accept: true, reason: 'incoming_equal_or_higher_priority' };
    }
    return { accept: false, reason: 'lower_priority_than_active_action' };
  }
}

export class SemanticCommandParser {
  public parse(rawUtterance: string): { rawTrimmed: string; normalized: string; tokens: string[] } {
    const rawTrimmed = rawUtterance.trim();
    const normalized = normalizeSpanish(rawTrimmed);
    const tokens = normalized ? normalized.split(' ').filter(Boolean) : [];
    return { rawTrimmed, normalized, tokens };
  }
}

export class IntentRecognizer {
  public scoreActions(
    parsed: { normalized: string; tokens: string[] },
    actions: ActionDescriptor[]
  ): { action: ActionDescriptor | null; score: number } {
    let bestAction: ActionDescriptor | null = null;
    let bestScore = 0;

    for (const action of actions) {
      let score = 0;
      for (const expr of action.commonExpressions) {
        const normExpr = normalizeSpanish(expr);
        if (!normExpr) continue;
        if (parsed.normalized === normExpr) {
          score = Math.max(score, 1.0);
        } else if (parsed.normalized.includes(normExpr)) {
          score = Math.max(score, 0.92);
        }
      }
      if (score < 0.85) {
        let synonymHits = 0;
        for (const syn of action.synonyms) {
          const sNorm = normalizeSpanish(syn);
          if (!sNorm) continue;
          if (sNorm.includes(' ')) {
            if (parsed.normalized.includes(sNorm)) synonymHits += 2;
          } else if (parsed.tokens.includes(sNorm)) {
            synonymHits += 1;
          }
        }
        if (synonymHits > 0) {
          score = Math.max(score, Math.min(0.84, 0.56 + synonymHits * 0.14));
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestAction = action;
      }
    }

    return { action: bestAction, score: bestScore };
  }
}

export class CommandContextAnalyzer {
  public classify(
    rawTrimmed: string,
    norm: string,
    bestAction: ActionDescriptor,
    bestScore: number,
    responseGenerator: ResponseGenerator
  ): CommandEvaluationResult {
    for (const pat of NEGATIVE_OR_META_PATTERNS) {
      if (pat.test(norm)) {
        return {
          matched: true,
          shouldExecute: false,
          classification: 'narrative_or_meta',
          action: bestAction,
          confidence: bestScore,
          suggestedResponse: null,
          reason: 'matched_narrative_or_negative_context',
        };
      }
    }

    const hasImperativeCue =
      /\b(echate|fumate|enciendete|tomate|bebete|ponte|saca|saluda|aplaude|dale|brinda|rascate|tocate|bosteza|estornuda|riete|celebralo|celebrar|haz|venga|vamos a|emborrachate|vomita|desmayate|asustate|enamorate|baila|bailate|estas borracho|estas enamorado|te has quedado ko|quien te gusta|que viene)\b/.test(
        norm
      );

    for (const qPat of INVITATION_QUESTION_PATTERNS) {
      if (qPat.test(rawTrimmed.toLowerCase()) || qPat.test(norm)) {
        if (!hasImperativeCue) {
          return {
            matched: true,
            shouldExecute: false,
            classification: 'ambiguous_or_invitation',
            action: bestAction,
            confidence: bestScore * 0.8,
            suggestedResponse: null,
            reason: 'ambiguous_invitation_or_question',
          };
        }
      }
    }

    return {
      matched: true,
      shouldExecute: true,
      classification: 'command',
      action: bestAction,
      confidence: bestScore,
      suggestedResponse: responseGenerator.pick(bestAction),
      reason: 'imperative_or_direct_action_request',
    };
  }
}

export class ActionResolver {
  public resolve(
    registry: ActionRegistry,
    actionId: CharacterEventId
  ): ActionDescriptor | null {
    return registry.get(actionId);
  }
}

export class ActionExecutor {
  private seenExecutionIds = new Map<string, number>();
  private readonly ttlMs = 30_000;

  private prune(nowMs: number): void {
    for (const [id, ts] of this.seenExecutionIds.entries()) {
      if (nowMs - ts > this.ttlMs) {
        this.seenExecutionIds.delete(id);
      }
    }
  }

  public tryClaimExecution(executionId: string, nowMs = Date.now()): boolean {
    this.prune(nowMs);
    if (!executionId) return true;
    if (this.seenExecutionIds.has(executionId)) {
      return false;
    }
    this.seenExecutionIds.set(executionId, nowMs);
    return true;
  }

  public hasExecuted(executionId: string, nowMs = Date.now()): boolean {
    this.prune(nowMs);
    return this.seenExecutionIds.has(executionId);
  }

  public clear(): void {
    this.seenExecutionIds.clear();
  }
}

export class CommandToActionEngine {
  public readonly registry: ActionRegistry;
  public readonly history = new CommandHistory();
  public readonly responseGenerator = new ResponseGenerator();
  public readonly parser = new SemanticCommandParser();
  public readonly recognizer = new IntentRecognizer();
  public readonly contextAnalyzer = new CommandContextAnalyzer();
  public readonly resolver = new ActionResolver();
  public readonly executor = new ActionExecutor();
  public readonly priorityManager = new CommandPriorityManager();

  constructor(initialCatalog: ActionDescriptor[] = CORE_ACTION_CATALOG) {
    this.registry = new ActionRegistry(initialCatalog);
  }

  public registerDynamicAction(spec: DeclarativeAnimationSpec): boolean {
    return this.registry.registerFromSpec(spec);
  }

  public unregisterAction(id: CharacterEventId): void {
    this.registry.unregister(id);
  }

  public evaluateUtterance(rawUtterance: string): CommandEvaluationResult {
    const parsed = this.parser.parse(rawUtterance);
    if (!parsed.normalized) {
      return {
        matched: false,
        shouldExecute: false,
        classification: 'none',
        action: null,
        confidence: 0,
        suggestedResponse: null,
        reason: 'empty_utterance',
      };
    }

    const { action: bestAction, score: bestScore } = this.recognizer.scoreActions(
      parsed,
      this.registry.list()
    );

    if (!bestAction || bestScore < 0.55) {
      return {
        matched: false,
        shouldExecute: false,
        classification: 'none',
        action: null,
        confidence: 0,
        suggestedResponse: null,
        reason: 'no_matching_action',
      };
    }

    return this.contextAnalyzer.classify(
      parsed.rawTrimmed,
      parsed.normalized,
      bestAction,
      bestScore,
      this.responseGenerator
    );
  }

  public resolveActionById(
    actionId: CharacterEventId,
    record = true,
    executionId?: string
  ): { action: ActionDescriptor; response: string; executionId: string; deduplicated: boolean } | null {
    const action = this.resolver.resolve(this.registry, actionId);
    if (!action) return null;
    const execId = executionId || `exec_${action.id}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const claimed = this.executor.tryClaimExecution(execId);
    const response = this.responseGenerator.pick(action);
    if (record && claimed) {
      this.history.record(action.id, actionId);
    }
    return { action, response, executionId: execId, deduplicated: !claimed };
  }
}

export const sharedCommandEngine = new CommandToActionEngine();
