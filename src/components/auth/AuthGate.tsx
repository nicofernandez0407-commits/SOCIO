import React, { useEffect, useState } from 'react';
import {
  apiFetch,
  clearAuthSession,
  getAuthSession,
  isGroupMode,
  onSessionExpired,
  setGroupMode,
  saveAuthSession,
  setSocioAccessKey,
  type StoredAuthSession,
} from '../../utils/apiClient.ts';

/**
 * Pantalla de entrada de SOCIO: la primera vez pregunta «¿Quién eres?» (un colega
 * del grupo, «Estamos en grupo» o alguien nuevo). La elección se guarda en el
 * dispositivo; la sesión dura 30 días y se renueva sola al abrir la app.
 */

type AuthResponse = {
  member: { id: string; displayName: string };
  username: string | null;
  session: { token: string; expiresAt: string };
};

function toStored(data: AuthResponse): StoredAuthSession {
  return {
    token: data.session.token,
    memberId: data.member.id,
    username: data.username,
    displayName: data.member.displayName,
    expiresAt: data.session.expiresAt,
  };
}

function getDeviceId(): string {
  const key = 'socio_device_id';
  try {
    let id = localStorage.getItem(key);
    if (!id) {
      id = `web_${crypto.randomUUID().slice(0, 10)}`;
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return 'web_session';
  }
}

function bypassesLogin(): boolean {
  // The 466x466 hardware simulator runs unattended, like the ESP32 screen
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('hardware') === '1';
}

export function logoutSocio(): void {
  clearAuthSession();
  window.location.reload();
}

export const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<StoredAuthSession | null>(() => getAuthSession());
  const [groupMode, setGroupModeState] = useState<boolean>(() => isGroupMode());
  const [checking, setChecking] = useState<boolean>(() => Boolean(getAuthSession()));

  useEffect(() => onSessionExpired(() => setSession(null)), []);

  // Renew the saved session in the background (keeps people logged in for good)
  useEffect(() => {
    const saved = getAuthSession();
    if (!saved) return;
    let cancelled = false;
    apiFetch('/api/auth/me')
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const data = (await res.json()) as AuthResponse;
          const next = toStored(data);
          saveAuthSession(next);
          setSession(next);
        } else if (res.status === 401 || res.status === 404) {
          // apiFetch already cleared an invalid session; keep the saved one on other errors
          setSession(getAuthSession());
        }
      })
      .catch(() => {
        // Offline: keep using the saved session
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (bypassesLogin()) return <>{children}</>;

  if (session) {
    // Show the app straight away; the renewal check runs underneath
    return <React.Fragment key={session.memberId}>{children}</React.Fragment>;
  }
  if (groupMode) {
    return <React.Fragment key="group">{children}</React.Fragment>;
  }

  return (
    <WhoAreYouScreen
      onLoggedIn={setSession}
      onGroup={() => {
        setGroupMode();
        setGroupModeState(true);
      }}
      checking={checking}
    />
  );
};

type MemberOption = { id: string; displayName: string; nickname: string };

const panelClass =
  'w-full max-w-sm space-y-4 rounded-2xl border border-white/15 bg-[#0D0D0D] p-6 shadow-2xl';
const fieldClass =
  'w-full rounded-lg border border-white/15 bg-[#171717] px-3 py-2.5 text-sm text-white placeholder-neutral-500 focus:border-[#FF7900] focus:outline-none';

async function startMemberSession(memberId: string): Promise<StoredAuthSession> {
  const res = await apiFetch('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ memberId, deviceId: getDeviceId() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.session?.token) {
    throw new Error(data?.error || 'No se ha podido entrar.');
  }
  return {
    token: data.session.token,
    memberId,
    username: null,
    displayName: '',
    expiresAt: data.session.expiresAt,
  };
}

const WhoAreYouScreen: React.FC<{
  onLoggedIn: (s: StoredAuthSession) => void;
  onGroup: () => void;
  checking: boolean;
}> = ({ onLoggedIn, onGroup, checking }) => {
  const [view, setView] = useState<'pick' | 'new'>('pick');
  const [members, setMembers] = useState<MemberOption[] | null>(null);
  const [newName, setNewName] = useState('');
  const [newNick, setNewNick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/members')
      .then((res) => (res.ok ? res.json() : { members: [] }))
      .then((data) => {
        if (!cancelled) setMembers(Array.isArray(data.members) ? data.members : []);
      })
      .catch(() => {
        if (!cancelled) setMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const choose = async (member: MemberOption) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const stored = { ...(await startMemberSession(member.id)), displayName: member.displayName };
      saveAuthSession(stored);
      onLoggedIn(stored);
    } catch (err) {
      setError((err as Error).message || 'No se ha podido entrar.');
    } finally {
      setBusy(false);
    }
  };

  const createAndChoose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch('/api/members', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ displayName: newName.trim(), nickname: newNick.trim() || newName.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.member?.id) throw new Error(data?.error || 'No se ha podido crear.');
      setBusy(false);
      await choose(data.member);
    } catch (err) {
      setError((err as Error).message || 'No se ha podido crear.');
      setBusy(false);
    }
  };

  return (
    <div className="flex h-[100dvh] w-full items-center justify-center bg-black p-4 text-white">
      {view === 'pick' ? (
        <div className={panelClass}>
          <div className="space-y-1">
            <h1 className="text-xl font-semibold">¿Quién eres?</h1>
            <p className="text-xs text-neutral-400">
              Elige quién eres o si estáis en grupo. Solo te lo pregunto una vez en este dispositivo.
            </p>
          </div>

          <div className="max-h-[45dvh] space-y-2 overflow-y-auto">
            {members === null ? (
              <p className="py-3 text-xs text-neutral-400">Cargando colegas...</p>
            ) : members.length === 0 ? (
              <p className="py-3 text-xs text-neutral-400">Aún no hay colegas. Añádete abajo.</p>
            ) : (
              members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={busy}
                  onClick={() => choose(m)}
                  className="flex w-full items-center justify-between rounded-xl bg-[#171717] px-4 py-3 text-left hover:bg-[#202020] disabled:opacity-50"
                >
                  <span className="truncate text-sm font-medium">{m.displayName}</span>
                  {m.nickname && m.nickname !== m.displayName && (
                    <span className="ml-3 truncate text-xs text-neutral-400">{m.nickname}</span>
                  )}
                </button>
              ))
            )}
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onGroup}
            className="w-full rounded-lg bg-[#FF7900] py-2.5 text-sm font-semibold text-[#080808] disabled:opacity-50"
          >
            Estamos en grupo
          </button>

          {error && <p className="text-xs text-[#FF5A4E]">{error}</p>}

          <button type="button" onClick={() => setView('new')} className="text-xs text-[#FF7900] hover:underline">
            Soy nuevo
          </button>
        </div>
      ) : (
        <form onSubmit={createAndChoose} className={panelClass}>
          <div className="space-y-1">
            <h1 className="text-xl font-semibold">Preséntate</h1>
            <p className="text-xs text-neutral-400">Te añado al grupo y SOCIO se acordará de ti.</p>
          </div>
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Tu nombre"
            className={fieldClass}
          />
          <input
            value={newNick}
            onChange={(e) => setNewNick(e.target.value)}
            placeholder="Mote (opcional)"
            className={fieldClass}
          />
          {error && <p className="text-xs text-[#FF5A4E]">{error}</p>}
          <div className="flex justify-between gap-2">
            <button
              type="button"
              onClick={() => setView('pick')}
              className="rounded-lg border border-white/15 px-3 py-2 text-xs text-neutral-300 hover:bg-white/5"
            >
              Volver
            </button>
            <button
              type="submit"
              disabled={busy || !newName.trim()}
              className="rounded-lg bg-[#FF7900] px-4 py-2 text-xs font-semibold text-[#080808] disabled:opacity-50"
            >
              {busy ? 'Un momento...' : 'Entrar'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
