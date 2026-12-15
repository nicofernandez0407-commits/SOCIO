import { LiveServerMessage, Modality, Session } from '@google/genai';
import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { sharedCommandEngine } from '../../../shared/commandToAction.ts';
import type { DigitalProp, MemoryScope, SocioExpression, VoiceRegister } from '../../../shared/types.ts';
import {
  extractWsAccessKeyFromProtocols,
  isSocioAccessKeyConfigured,
  verifySocioAccessKey,
  verifyWaveshareSecret,
} from '../api/auth.ts';
import {
  type DispatchedCharacterAction,
  getGeminiClient,
  runToolCall,
  SOCIO_TOOLS,
  syncCommandEngineFromDb,
} from '../gemini/client.ts';
import { executeWithModelFallback, parseGeminiErrorInfo } from '../gemini/resilience.ts';
import type { SocioDatabase } from '../memory/database.ts';
import { buildSocioSystemInstruction, MASTER_VOCAL_INSTRUCTION } from '../personality/masterPrompt.ts';
import { computeMood, describeMoodForPrompt } from '../personality/moodEngine.ts';

interface ClientMeta {
  deviceId: string;
  deviceKind: 'web_mobile' | 'web_desktop' | 'waveshare_esp32s3';
  memberId: string | null;
  scope: MemoryScope;
  session: Session | null;
  inputTranscriptBuf: string;
  outputTranscriptBuf: string;
  bargeInActive: boolean;
  isModelSpeaking: boolean;
  characterActionTriggeredInTurn: boolean;
  turnActionExecutionId: string;
  lastCompletedOutputText: string;
  lastCompletedOutputAtMs: number;
  lastProactiveNudgeAtMs: number;
  closing: boolean;
}

function nextTurnExecId(deviceId: string): string {
  return `live_${deviceId}_${crypto.randomUUID().slice(0, 12)}`;
}

export function buildProactivePromptCue(params: {
  reason: 'greeting' | 'lull';
  memberName: string | null;
  memories: Array<{ title: string; content: string }>;
}): string {
  const who = params.memberName ? params.memberName : 'el colega que tienes delante';
  const mem =
    params.memories.length > 0
      ? params.memories[Math.floor(Math.random() * params.memories.length)]
      : null;

  if (params.reason === 'greeting') {
    const openers = [
      `[Contexto silencioso: ${who} acaba de abrir la charla contigo y todavía no ha hablado. Toma la iniciativa con naturalidad en 1 o 2 frases cortas, saluda a tu estilo canalla del norte y lánzale un tema o pregúntale qué trama hoy.]`,
      mem
        ? `[Contexto silencioso: ${who} acaba de conectar contigo en silencio. Rompe el hielo sacando a colación con humor este recuerdo del grupo ("${mem.title}: ${mem.content}") o pregúntale qué hay de nuevo.]`
        : `[Contexto silencioso: ${who} te ha tocado para hablar pero se ha quedado callado. Vacílale con buen rollo en 1 frase corta y cuenta tú alguna pequeña observación para empezar.]`,
    ];
    return openers[Math.floor(Math.random() * openers.length)];
  }

  const lullCues = [
    `[Contexto silencioso: hay una pausa larga en la charla con ${who}. Participa por iniciativa propia: cuenta brevemente algo gracioso o una observación canalla cotidiana y pregúntale su opinión en 1-2 frases.]`,
    `[Contexto silencioso: ${who} lleva un rato callado. Tira tú de la conversación sacando un tema curioso, preguntándole por algún plan o metiéndote con cariño con su silencio.]`,
    mem
      ? `[Contexto silencioso: pausa tranquila en la conversación. Saca tú este recuerdo del grupo ("${mem.title}: ${mem.content}") con un comentario espontáneo y pregúntale qué fue de aquello.]`
      : `[Contexto silencioso: pausa en la charla. Cuenta en 2 frases una anécdota breve o reflexión irónica de colega para animar la conversación.]`,
  ];
  return lullCues[Math.floor(Math.random() * lullCues.length)];
}

export function attachLiveWebSocketServer(httpServer: HttpServer, db: SocioDatabase) {
  const wss = new WebSocketServer({
    noServer: true,
    // Echo a neutral protocol: echoing `socio-key.<key>` would send the secret back in the
    // handshake response. Old clients that only offer socio-key.* still get it echoed.
    handleProtocols: (protocols) => {
      if (protocols.has('socio.v1')) return 'socio.v1';
      for (const proto of protocols) {
        if (proto.startsWith('socio-key.')) {
          return proto;
        }
      }
      return false;
    },
  });
  const activeSocketsByDevice = new Map<string, WebSocket>();

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws/live') {
        // Leave non-/ws/live upgrades (e.g. Vite HMR) untouched
        return;
      }

      // Authenticate optional SOCIO_ACCESS_KEY BEFORE upgrading or superseding any deviceId session.
      // The physical device authenticates with its own secret instead (checked again below).
      const isDeviceWithSecret =
        url.searchParams.get('kind') === 'waveshare_esp32s3' &&
        verifyWaveshareSecret(request.headers['x-socio-device-secret']).ok;
      if (isSocioAccessKeyConfigured() && !isDeviceWithSecret) {
        const headerKey =
          typeof request.headers['x-socio-access-key'] === 'string'
            ? request.headers['x-socio-access-key']
            : null;
        const { key: protoKey } = extractWsAccessKeyFromProtocols(
          request.headers['sec-websocket-protocol']
        );
        const keyCheck = verifySocioAccessKey(headerKey ?? protoKey);
        if (!keyCheck.ok) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket, req: IncomingMessage) => {
    const url = new URL(req.url || '/ws/live', `http://${req.headers.host || 'localhost'}`);
    const deviceId = url.searchParams.get('deviceId') || `dev_${Date.now()}`;
    const deviceKind = (url.searchParams.get('kind') as ClientMeta['deviceKind']) || 'web_desktop';
    const deviceName = url.searchParams.get('deviceName') || (deviceKind === 'waveshare_esp32s3' ? 'Waveshare 1.75C' : 'Web Browser');
    const memberId = url.searchParams.get('memberId') || null;
    const scope: MemoryScope = url.searchParams.get('scope') === 'private' && memberId ? 'private' : 'collective';

    // Strict fail-closed authentication BEFORE superseding any existing active session for deviceId
    if (isSocioAccessKeyConfigured() && deviceKind !== 'waveshare_esp32s3') {
      const headerKey =
        typeof req.headers['x-socio-access-key'] === 'string'
          ? req.headers['x-socio-access-key']
          : null;
      const { key: protoKey } = extractWsAccessKeyFromProtocols(
        req.headers['sec-websocket-protocol']
      );
      const keyCheck = verifySocioAccessKey(headerKey ?? protoKey);
      if (!keyCheck.ok) {
        clientWs.send(JSON.stringify({ type: 'error', message: keyCheck.reason || 'Acceso no autorizado.' }));
        clientWs.close(1008, 'Unauthorized');
        return;
      }
    }

    if (deviceKind === 'waveshare_esp32s3') {
      const authRes = verifyWaveshareSecret(req.headers['x-socio-device-secret']);
      if (!authRes.ok) {
        clientWs.send(JSON.stringify({ type: 'error', message: authRes.reason || 'Dispositivo no autorizado.' }));
        clientWs.close(1008, 'Unauthorized device');
        return;
      }
    }

    // Close any superseded open WebSocket for the same deviceId so two Gemini Live sessions never double-speak
    const previousWs = activeSocketsByDevice.get(deviceId);
    if (previousWs && previousWs !== clientWs && previousWs.readyState <= WebSocket.OPEN) {
      try {
        previousWs.close(1000, 'Superseded by new live session');
      } catch {
        // Ignore close errors
      }
    }
    activeSocketsByDevice.set(deviceId, clientWs);

    db.registerDevice({ id: deviceId, name: deviceName, kind: deviceKind });
    db.claimAudioOutputDevice(deviceId);

    const meta: ClientMeta = {
      deviceId,
      deviceKind,
      memberId,
      scope,
      session: null,
      inputTranscriptBuf: '',
      outputTranscriptBuf: '',
      bargeInActive: false,
      isModelSpeaking: false,
      characterActionTriggeredInTurn: false,
      turnActionExecutionId: nextTurnExecId(deviceId),
      lastCompletedOutputText: '',
      lastCompletedOutputAtMs: 0,
      lastProactiveNudgeAtMs: 0,
      closing: false,
    };

    const safeSend = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      syncCommandEngineFromDb(db);
      const ai = getGeminiClient();
      const personality = db.getPersonalityConfig();
      const voiceConfig = db.getVoiceConfig();
      const activeMember = db.getMember(memberId);
      const allMembers = db.listMembers();
      const convId = db.getOrCreateConversation(memberId, scope);
      const recentMsgs = db.getRecentMessages(convId, 8);
      const recentQuery = recentMsgs.map((m) => m.text).slice(-3).join(' ');
      const memories = db.searchMemoriesSemantic({
        requestingMemberId: memberId,
        queryText: recentQuery || 'grupo colegas anécdotas',
        limit: 8,
      });

      const historySummary =
        recentMsgs.length > 0
          ? `\n\nCONTEXTO RECIENTE DE LA CHARLA:\n${recentMsgs
              .map((m) => `${m.sender === 'user' ? 'Colega' : 'SOCIO'}: ${m.text}`)
              .join('\n')}`
          : '';

      const systemInstruction =
        buildSocioSystemInstruction({
          personality,
          activeMember,
          allMembers,
          retrievedMemories: memories,
          register: voiceConfig.register,
          channel: deviceKind === 'waveshare_esp32s3' ? 'waveshare' : 'live',
          moodLine: describeMoodForPrompt(computeMood(db.getRecentMessages(convId, 60))),
        }) +
        `\n\nINSTRUCCIÓN VOCAL (OBLIGATORIA): ${MASTER_VOCAL_INSTRUCTION}` +
        historySummary;

      const targetLiveModel = voiceConfig.liveModel || 'gemini-3.8-live';
      const liveExec = await executeWithModelFallback({
        models: [targetLiveModel],
        maxAttemptsPerModel: 2,
        baseDelayMs: 420,
        maxTotalTimeMs: 4_500,
        fn: (liveModel) =>
          ai.live.connect({
            model: liveModel,
            config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voiceConfig.voiceName || 'Charon',
              },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction,
          tools: [{ functionDeclarations: SOCIO_TOOLS }],
        },
        callbacks: {
          onopen: () => {
            safeSend({
              type: 'ready',
              deviceId,
              voiceName: voiceConfig.voiceName,
              model: voiceConfig.liveModel || 'gemini-3.8-live',
            });
            db.logEvent('live_session_opened', { deviceId, deviceKind }, memberId, deviceId);
          },
          onmessage: async (message: LiveServerMessage) => {
            const content = message.serverContent;

            if (content?.inputTranscription?.text) {
              meta.bargeInActive = false;
              meta.inputTranscriptBuf += content.inputTranscription.text;
              safeSend({ type: 'input_transcript', text: content.inputTranscription.text, full: meta.inputTranscriptBuf });
            }

            if (content?.outputTranscription?.text && !meta.bargeInActive) {
              meta.outputTranscriptBuf += content.outputTranscription.text;
              safeSend({ type: 'output_transcript', text: content.outputTranscription.text, full: meta.outputTranscriptBuf });
            }

            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data && !meta.bargeInActive) {
                meta.isModelSpeaking = true;
                // O(1) active device check + current-socket check prevents double voice emission
                if (
                  activeSocketsByDevice.get(meta.deviceId) === clientWs &&
                  db.isActiveAudioOutputDevice(meta.deviceId)
                ) {
                  safeSend({ type: 'audio', data: part.inlineData.data, mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000' });
                }
              }
            }

            if (content?.interrupted) {
              meta.bargeInActive = false;
              meta.isModelSpeaking = false;
              meta.characterActionTriggeredInTurn = false;
              meta.turnActionExecutionId = nextTurnExecId(meta.deviceId);
              safeSend({ type: 'interrupted' });
              meta.outputTranscriptBuf = '';
            }

            if (content?.turnComplete) {
              meta.bargeInActive = false;
              meta.isModelSpeaking = false;
              const userLine = meta.inputTranscriptBuf.trim();
              const socioLine = meta.outputTranscriptBuf.trim();
              const nowMs = Date.now();
              if (userLine) {
                const msg = db.addMessage({
                  conversationId: convId,
                  memberId: meta.memberId,
                  deviceId: meta.deviceId,
                  sender: 'user',
                  text: userLine,
                });
                safeSend({ type: 'saved_message', message: msg });

                // Deterministic voice-to-action fallback if Gemini spoke without invoking trigger_character_action
                if (
                  !meta.characterActionTriggeredInTurn &&
                  !sharedCommandEngine.executor.hasExecuted(meta.turnActionExecutionId)
                ) {
                  syncCommandEngineFromDb(db);
                  const evalRes = sharedCommandEngine.evaluateUtterance(userLine);
                  if (
                    evalRes.shouldExecute &&
                    evalRes.action &&
                    sharedCommandEngine.executor.tryClaimExecution(meta.turnActionExecutionId)
                  ) {
                    meta.characterActionTriggeredInTurn = true;
                    safeSend({
                      type: 'character_action',
                      action: {
                        eventId: evalRes.action.id,
                        objectSlug: evalRes.action.objectSlug,
                        behaviorState: evalRes.action.behaviorState,
                        executionId: meta.turnActionExecutionId,
                        source: 'fallback_parser',
                      },
                    });
                  }
                }
              }
              const isImmediateRepeat =
                socioLine.length > 0 &&
                socioLine.toLowerCase() === meta.lastCompletedOutputText.toLowerCase() &&
                nowMs - meta.lastCompletedOutputAtMs < 4000;
              if (socioLine && !isImmediateRepeat) {
                meta.lastCompletedOutputText = socioLine;
                meta.lastCompletedOutputAtMs = nowMs;
                const msg = db.addMessage({
                  conversationId: convId,
                  memberId: meta.memberId,
                  deviceId: meta.deviceId,
                  sender: 'socio',
                  text: socioLine,
                  audioPlayed: true,
                });
                safeSend({ type: 'saved_message', message: msg });
              }
              meta.inputTranscriptBuf = '';
              meta.outputTranscriptBuf = '';
              meta.characterActionTriggeredInTurn = false;
              meta.turnActionExecutionId = nextTurnExecId(meta.deviceId);
              safeSend({ type: 'turn_complete' });
            }

            if (message.toolCall?.functionCalls && message.toolCall.functionCalls.length > 0) {
              const uiStateOut: {
                expression?: SocioExpression;
                endReaction?: SocioExpression;
                gaze?: 'center' | 'left' | 'right' | 'up';
                prop?: DigitalProp;
                register?: VoiceRegister;
                seriousMode?: boolean;
                characterAction?: DispatchedCharacterAction;
                libraryUpdated?: boolean;
              } = {};
              const functionResponses = [];
              for (const call of message.toolCall.functionCalls) {
                const result = await runToolCall(
                  db,
                  meta.memberId,
                  'voice',
                  call.name || '',
                  (call.args as Record<string, unknown>) || {},
                  uiStateOut,
                  meta.turnActionExecutionId
                );
                const alreadySpokeThisTurn =
                  meta.isModelSpeaking || meta.outputTranscriptBuf.trim().length > 0;
                const extra =
                  call.name === 'set_face_state'
                    ? {
                        silentNote: alreadySpokeThisTurn
                          ? 'Expresión aplicada en pantalla. Ya has hablado en este turno: NO repitas frases ni vuelvas a emitir audio.'
                          : 'Expresión aplicada en pantalla. Responde una sola vez con naturalidad y sin repetirte.',
                      }
                    : {};
                functionResponses.push({
                  id: call.id,
                  name: call.name,
                  response: { ...result, ...extra },
                });
              }
              if (
                uiStateOut.expression ||
                uiStateOut.endReaction ||
                uiStateOut.gaze ||
                uiStateOut.prop ||
                uiStateOut.register ||
                typeof uiStateOut.seriousMode === 'boolean'
              ) {
                safeSend({ type: 'face_state', ...uiStateOut });
              }
              if (uiStateOut.libraryUpdated) {
                safeSend({ type: 'library_updated' });
              }
              if (uiStateOut.characterAction && !uiStateOut.seriousMode) {
                meta.characterActionTriggeredInTurn = true;
                safeSend({ type: 'character_action', action: uiStateOut.characterAction });
              }
              if (meta.session) {
                meta.session.sendToolResponse({ functionResponses });
              }
            }
          },
          onerror: (err) => {
            console.error('Gemini Live error:', err);
            const info = parseGeminiErrorInfo(err);
            safeSend({
              type: 'error',
              code: info.code ?? 503,
              retryable: info.isTransient,
              degradeToTextBubble: info.isTransient,
              message: info.isTransient
                ? info.friendlyMessage
                : 'Error de conexión con Gemini Live. Continuamos por el botón de voz.',
            });
          },
          onclose: () => {
            if (!meta.closing) {
              safeSend({ type: 'closed', reason: 'gemini_closed' });
            }
          },
        },
      }),
      });
      const session = liveExec.value;

      if (meta.closing || activeSocketsByDevice.get(deviceId) !== clientWs) {
        try {
          session.close();
        } catch {
          // ignore close errors
        }
        return;
      }

      meta.session = session;
    } catch (err) {
      const info = parseGeminiErrorInfo(err);
      safeSend({
        type: 'error',
        code: info.code ?? 503,
        retryable: info.isTransient,
        degradeToTextBubble: info.isTransient,
        message: info.friendlyMessage,
      });
      clientWs.close(1011, 'Live init error');
      return;
    }

    clientWs.on('message', (raw) => {
      if (!meta.session) return;
      try {
        const payload = JSON.parse(raw.toString()) as {
          type?: string;
          reason?: 'greeting' | 'lull';
          audio?: string;
          text?: string;
        };

        if (payload.type === 'ping') {
          safeSend({ type: 'pong', ts: Date.now() });
          return;
        }

        if (payload.type === 'barge_in') {
          meta.bargeInActive = true;
          meta.isModelSpeaking = false;
          meta.characterActionTriggeredInTurn = false;
          meta.turnActionExecutionId = nextTurnExecId(meta.deviceId);
          meta.outputTranscriptBuf = '';
          safeSend({ type: 'interrupted' });
          return;
        }

        if (payload.type === 'proactive_nudge') {
          const nowMs = Date.now();
          if (
            meta.isModelSpeaking ||
            meta.bargeInActive ||
            nowMs - meta.lastProactiveNudgeAtMs < 12000
          ) {
            return;
          }
          meta.lastProactiveNudgeAtMs = nowMs;
          const activeMember = db.getMember(meta.memberId);
          const freshMemories = db.listAuthorizedMemories(meta.memberId).slice(0, 6);
          const cue = buildProactivePromptCue({
            reason: payload.reason === 'greeting' ? 'greeting' : 'lull',
            memberName: activeMember?.nickname || activeMember?.displayName || null,
            memories: freshMemories.map((m) => ({ title: m.title, content: m.content })),
          });
          meta.session.sendRealtimeInput({ text: cue });
          return;
        }

        if (payload.type === 'claim_audio') {
          db.claimAudioOutputDevice(meta.deviceId);
          safeSend({ type: 'audio_claimed', deviceId: meta.deviceId });
          return;
        }

        if (payload.type === 'text' && payload.text) {
          meta.bargeInActive = false;
          meta.session.sendRealtimeInput({ text: payload.text });
          return;
        }

        if (payload.audio) {
          meta.session.sendRealtimeInput({
            audio: {
              data: payload.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        }
      } catch (err) {
        console.warn('Invalid WS message:', (err as Error).message);
      }
    });

    clientWs.on('close', () => {
      meta.closing = true;
      if (activeSocketsByDevice.get(deviceId) === clientWs) {
        activeSocketsByDevice.delete(deviceId);
      }
      try {
        meta.session?.close();
      } catch {
        // ignore close errors
      }
      db.logEvent('live_session_closed', { deviceId }, memberId, deviceId);
    });
  });

  return wss;
}
