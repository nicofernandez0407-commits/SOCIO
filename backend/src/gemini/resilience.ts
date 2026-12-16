export interface GeminiErrorInfo {
  code: number | null;
  status: string | null;
  rawMessage: string;
  isTransient: boolean;
  isModelUnsupported: boolean;
  friendlyMessage: string;
}

export class SocioGeminiUnavailableError extends Error {
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly attemptedModels: string[];
  readonly userMessage: string;
  readonly causeError: unknown;

  constructor(params: {
    userMessage?: string;
    attemptedModels: string[];
    httpStatus?: number;
    causeError?: unknown;
  }) {
    const msg =
      params.userMessage ||
      'Los servidores de Gemini están temporalmente saturados (503). Inténtalo de nuevo en unos segundos.';
    super(msg);
    this.name = 'SocioGeminiUnavailableError';
    this.httpStatus = params.httpStatus ?? 503;
    this.retryable = true;
    this.attemptedModels = params.attemptedModels;
    this.userMessage = msg;
    this.causeError = params.causeError;
  }
}

export function parseGeminiErrorInfo(err: unknown): GeminiErrorInfo {
  const errObj = err as {
    status?: number;
    code?: number | string;
    message?: string;
    error?: { code?: number; status?: string; message?: string };
  } | null;

  let rawMessage = '';
  if (typeof err === 'string') {
    rawMessage = err;
  } else if (errObj && typeof errObj.message === 'string') {
    rawMessage = errObj.message;
  } else if (errObj?.error?.message) {
    rawMessage = errObj.error.message;
  }

  let code: number | null =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.code === 'number'
        ? errObj.code
        : typeof errObj?.error?.code === 'number'
          ? errObj.error.code
          : null;

  let status: string | null =
    typeof errObj?.error?.status === 'string'
      ? errObj.error.status
      : typeof errObj?.code === 'string'
        ? errObj.code
        : null;

  // Attempt to unwrap raw JSON payloads like {"error":{"code":503,"message":"...","status":"UNAVAILABLE"}}
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    const candidate = rawMessage.slice(jsonStart);
    try {
      const parsed = JSON.parse(candidate) as {
        error?: { code?: number; status?: string; message?: string };
        code?: number;
        status?: string;
        message?: string;
      };
      const nested = parsed.error ?? parsed;
      if (typeof nested.code === 'number') code = nested.code;
      if (typeof nested.status === 'string') status = nested.status;
      if (typeof nested.message === 'string' && nested.message.trim()) {
        rawMessage = nested.message.trim();
      }
    } catch {
      // Ignore malformed partial JSON and rely on regex extraction below
    }
  }

  if (code === null) {
    const codeMatch = rawMessage.match(/\b(503|502|504|429|404|400|401|403)\b/);
    if (codeMatch) {
      code = Number(codeMatch[1]);
    }
  }
  if (!status) {
    const statusMatch = rawMessage.match(
      /\b(UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|INTERNAL|NOT_FOUND|INVALID_ARGUMENT|PERMISSION_DENIED)\b/
    );
    if (statusMatch) {
      status = statusMatch[1];
    }
  }

  const lower = rawMessage.toLowerCase();
  const isSaturation =
    code === 503 ||
    code === 502 ||
    code === 504 ||
    status === 'UNAVAILABLE' ||
    status === 'INTERNAL' ||
    status === 'DEADLINE_EXCEEDED' ||
    /high demand|overloaded|temporarily unavailable|service unavailable|try again later/i.test(lower);

  const isRateLimit =
    code === 429 ||
    status === 'RESOURCE_EXHAUSTED' ||
    /rate limit|quota|too many requests|resource exhausted/i.test(lower);

  const isNetworkGlitch =
    /econnreset|etimedout|eai_again|socket hang up|fetch failed|network/i.test(lower);

  const isTransient = isSaturation || isRateLimit || isNetworkGlitch;

  const isModelUnsupported =
    code === 404 ||
    code === 400 ||
    status === 'NOT_FOUND' ||
    status === 'INVALID_ARGUMENT' ||
    /model .* not found|not supported for|unknown model/i.test(lower);

  let friendlyMessage = 'Error temporal al comunicar con SOCIO. Inténtalo de nuevo.';
  if (isRateLimit) {
    friendlyMessage =
      'Se ha alcanzado un límite temporal de peticiones en Gemini. Espera unos segundos y reintenta.';
  } else if (isSaturation || isNetworkGlitch) {
    friendlyMessage =
      'Los servidores de Gemini tienen un pico de demanda ahora mismo. Inténtalo de nuevo en unos segundos.';
  } else if (code === 401 || code === 403 || status === 'PERMISSION_DENIED') {
    friendlyMessage = 'Error de permisos o clave de API en el servidor de Gemini.';
  } else if (rawMessage && !rawMessage.trim().startsWith('{')) {
    friendlyMessage = rawMessage;
  }

  return {
    code,
    status,
    rawMessage,
    isTransient,
    isModelUnsupported,
    friendlyMessage,
  };
}

export interface FallbackExecutionOptions<T> {
  models: string[];
  maxAttemptsPerModel?: number;
  baseDelayMs?: number;
  maxTotalTimeMs?: number;
  attemptTimeoutMs?: number;
  deadlineMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  /**
   * Tiempo mínimo (ms) que se reserva para el siguiente modelo de la cadena.
   * Evita que un modelo principal lento consuma todo el presupuesto y deje
   * al fallback con intentos de 500-800 ms condenados a fallar.
   */
  fallbackReserveMs?: number;
  fn: (model: string, attemptIndex: number) => Promise<T>;
}

export interface FallbackExecutionResult<T> {
  value: T;
  modelUsed: string;
  fallbackUsed: boolean;
  attempts: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Modelos con la cuota agotada (429 RESOURCE_EXHAUSTED). Mientras dure el
 * enfriamiento se mandan al final de la cadena para no gastar tiempo en ellos.
 * Vive en memoria de la instancia: suficiente en Vercel, donde las instancias se reutilizan.
 */
const modelCooldownUntil = new Map<string, number>();

export function parseRetryDelayMs(rawMessage: string): number {
  const m1 = rawMessage.match(/retry in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i);
  if (m1) {
    const ms = ((Number(m1[1] || 0) * 60 + Number(m1[2] || 0)) * 60 + Number(m1[3] || 0)) * 1000;
    if (ms > 0) return ms;
  }
  const m2 = rawMessage.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  if (m2) return Number(m2[1]) * 1000;
  return 60_000;
}

export function markModelExhausted(model: string, retryDelayMs: number, nowMs = Date.now()): void {
  // Hasta 6 h: los límites diarios del plan gratuito piden esperar horas, y llamar
  // antes solo gasta tiempo y llena el log de errores 429.
  const capped = Math.min(Math.max(retryDelayMs, 15_000), 6 * 60 * 60_000);
  modelCooldownUntil.set(model, nowMs + capped);
}

export function isModelCoolingDown(model: string, nowMs = Date.now()): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (until <= nowMs) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

/** true si todos los modelos indicados están sin cuota ahora mismo. */
export function allModelsCoolingDown(models: string[], nowMs = Date.now()): boolean {
  return models.length > 0 && models.every((m) => isModelCoolingDown(m, nowMs));
}

export function resetModelCooldowns(): void {
  modelCooldownUntil.clear();
}

function isQuotaError(info: GeminiErrorInfo): boolean {
  return (
    info.code === 429 ||
    info.status === 'RESOURCE_EXHAUSTED' ||
    /quota|rate limit|too many requests|resource exhausted/i.test(info.rawMessage)
  );
}

export function isLocalAttemptTimeout(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return msg.startsWith('DEADLINE_EXCEEDED: intento agotado');
}

async function runWithAttemptTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`DEADLINE_EXCEEDED: intento agotado tras ${Math.round(timeoutMs)} ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

export async function executeWithModelFallback<T>(
  opts: FallbackExecutionOptions<T>
): Promise<FallbackExecutionResult<T>> {
  const requested = Array.from(new Set(opts.models.filter((m) => Boolean(m && m.trim()))));
  // Los modelos sin cuota pasan al final (siguen como último recurso).
  const uniqueModels = [
    ...requested.filter((m) => !isModelCoolingDown(m)),
    ...requested.filter((m) => isModelCoolingDown(m)),
  ];
  if (uniqueModels.length === 0) {
    throw new Error('No hay modelos Gemini configurados para ejecutar la petición.');
  }

  const maxAttemptsPerModel = opts.maxAttemptsPerModel ?? 2;
  const baseDelayMs = opts.baseDelayMs ?? 380;
  const maxTotalTimeMs = opts.maxTotalTimeMs ?? 20_000;
  const fallbackReserveMs = Math.max(0, opts.fallbackReserveMs ?? 0);
  const sleep = opts.sleepFn ?? defaultSleep;
  const startedAt = Date.now();
  const effectiveDeadlineMs =
    typeof opts.deadlineMs === 'number'
      ? Math.min(startedAt + maxTotalTimeMs, opts.deadlineMs)
      : startedAt + maxTotalTimeMs;

  const attemptedModels: string[] = [];
  let totalAttempts = 0;
  let lastErr: unknown = null;
  let lastInfo: GeminiErrorInfo | null = null;

  for (let mIdx = 0; mIdx < uniqueModels.length; mIdx++) {
    const model = uniqueModels[mIdx];
    const hasMoreModels = mIdx < uniqueModels.length - 1;
    const remainingBeforeModel = effectiveDeadlineMs - Date.now();
    if (remainingBeforeModel <= 120 && totalAttempts > 0) {
      break;
    }
    attemptedModels.push(model);

    for (let attempt = 1; attempt <= maxAttemptsPerModel; attempt++) {
      const remainingBeforeAttempt = effectiveDeadlineMs - Date.now();
      if (remainingBeforeAttempt <= 120 && totalAttempts > 0) {
        break;
      }
      totalAttempts += 1;

      // Si quedan modelos detrás, este intento no puede comerse la reserva del fallback.
      const usableMs =
        hasMoreModels && fallbackReserveMs > 0
          ? Math.max(1_500, remainingBeforeAttempt - fallbackReserveMs)
          : remainingBeforeAttempt;
      const attemptBudgetMs =
        typeof opts.attemptTimeoutMs === 'number' && opts.attemptTimeoutMs > 0
          ? Math.min(opts.attemptTimeoutMs, Math.max(200, usableMs))
          : typeof opts.deadlineMs === 'number' || fallbackReserveMs > 0
            ? Math.max(200, usableMs)
            : 0;

      try {
        const value = await runWithAttemptTimeout(opts.fn(model, attempt), attemptBudgetMs);
        return {
          value,
          modelUsed: model,
          fallbackUsed: mIdx > 0,
          attempts: totalAttempts,
        };
      } catch (err) {
        lastErr = err;
        lastInfo = parseGeminiErrorInfo(err);

        // If a specialized model rejects an argument/format (400/404) and we have another model, jump straight to fallback
        if (lastInfo.isModelUnsupported && hasMoreModels) {
          break;
        }

        // Non-transient auth/validation errors with no fallback reason -> rethrow immediately
        if (!lastInfo.isTransient) {
          throw err;
        }

        const remainingMs = effectiveDeadlineMs - Date.now();
        // Cuota agotada: recordarlo y no reintentar este modelo.
        if (isQuotaError(lastInfo)) {
          markModelExhausted(model, parseRetryDelayMs(lastInfo.rawMessage + ' ' + String((err as Error)?.message ?? '')));
          if (hasMoreModels) break;
        }

        // Un modelo que ya agotó su ventana no merece un segundo intento: saltamos al siguiente.
        const timedOut = isLocalAttemptTimeout(err);
        if (timedOut && hasMoreModels) {
          break;
        }
        const hasRetryOnSameModel = attempt < maxAttemptsPerModel;

        if (remainingMs <= 120) {
          break;
        }

        if (hasRetryOnSameModel) {
          const jitter = Math.floor(Math.random() * 140);
          const delay = Math.min(remainingMs - 80, baseDelayMs * attempt + jitter);
          if (delay > 0) await sleep(delay);
        } else if (hasMoreModels) {
          // Brief pause before failing over to lighter model
          const delay = Math.min(remainingMs - 80, 220);
          if (delay > 0) await sleep(delay);
        }
      }
    }
  }

  if (lastInfo?.isTransient) {
    throw new SocioGeminiUnavailableError({
      userMessage: lastInfo.friendlyMessage,
      attemptedModels,
      httpStatus: 503,
      causeError: lastErr,
    });
  }

  throw lastErr instanceof Error ? lastErr : new Error(lastInfo?.friendlyMessage || 'Error en Gemini.');
}
