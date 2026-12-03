import React, { useState } from 'react';
import type {
  MemberProfile,
  MemoryCategorySlug,
  MemoryItem,
  MemoryScope,
  PendingMemoryItem,
} from '../../../shared/types.ts';
import { apiFetch } from '../../utils/apiClient.ts';
import { SocioIcon } from '../icons/SocioIcons.tsx';

interface MemoryDrawerProps {
  open: boolean;
  onClose: () => void;
  activeMember: MemberProfile | null;
  memories: MemoryItem[];
  pendingMemories: PendingMemoryItem[];
  onRefresh: () => Promise<void>;
}

const CATEGORY_LABELS: Record<MemoryCategorySlug, string> = {
  collective_authorized: 'Colectivo',
  personal_private: 'Privado',
  member_profile: 'Perfil',
  inside_jokes: 'Broma interna',
  stories_anecdotes: 'Anécdota',
  preferences: 'Preferencia',
  recent_context: 'Contexto',
  pending_confirmation: 'Pendiente',
};

export const MemoryDrawer: React.FC<MemoryDrawerProps> = ({
  open,
  onClose,
  activeMember,
  memories,
  pendingMemories,
  onRefresh,
}) => {
  const [filterScope, setFilterScope] = useState<'all' | MemoryScope>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MemoryItem[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newScope, setNewScope] = useState<MemoryScope>('collective');
  const [newCat, setNewCat] = useState<MemoryCategorySlug>('stories_anecdotes');
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');

  if (!open) return null;

  const displayed = (searchResults ?? memories).filter((m) =>
    filterScope === 'all' ? true : m.scope === filterScope
  );

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    try {
      const res = await apiFetch('/api/memories/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberId: activeMember?.id || null,
          query: searchQuery.trim(),
        }),
      });
      const data = await res.json();
      setSearchResults(data.memories || []);
    } finally {
      setSearching(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/api/memories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberId: activeMember?.id || null,
          title: newTitle.trim() || newContent.trim().slice(0, 40),
          content: newContent.trim(),
          scope: newScope,
          categorySlug: newScope === 'private' ? 'personal_private' : newCat,
          origin: 'manual',
        }),
      });
      setNewTitle('');
      setNewContent('');
      setShowAdd(false);
      setSearchResults(null);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleResolvePending = async (pendingId: string, approve: boolean, scope?: MemoryScope) => {
    await apiFetch(`/api/pending-memories/${pendingId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approve, scope }),
    });
    await onRefresh();
  };

  const handleForget = async (id: string) => {
    const qs = activeMember ? `?memberId=${encodeURIComponent(activeMember.id)}` : '';
    await apiFetch(`/api/memories/${id}${qs}`, { method: 'DELETE' });
    setSearchResults((prev) => (prev ? prev.filter((m) => m.id !== id) : null));
    await onRefresh();
  };

  const handleSaveEdit = async (id: string) => {
    if (!editContent.trim()) return;
    await apiFetch(`/api/memories/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId: activeMember?.id || null, content: editContent.trim() }),
    });
    setEditingId(null);
    setSearchResults(null);
    await onRefresh();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-lg flex-col border-l border-white/10 bg-[#0D0D0D] text-white">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-bold tracking-tight">Memoria de SOCIO</h2>
            <p className="text-xs text-neutral-400">
              {activeMember
                ? `Colega activo: ${activeMember.nickname}`
                : 'Modo grupo · selecciona un colega para ver memoria privada'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-400 hover:bg-white/5 hover:text-white"
            aria-label="Cerrar memoria"
          >
            <SocioIcon name="close" size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Pending Confirmations */}
          {pendingMemories.length > 0 && (
            <div className="space-y-2.5 border-b border-white/10 pb-4">
              <h3 className="text-xs font-semibold text-[#FF7900]">
                Pendiente de confirmar ({pendingMemories.length})
              </h3>
              {pendingMemories.map((p) => (
                <div key={p.id} className="rounded-xl bg-[#171717] p-3.5 space-y-2.5">
                  <div className="text-sm font-medium text-white">{p.title}</div>
                  <p className="text-xs text-neutral-300 leading-relaxed">{p.content}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleResolvePending(p.id, true, 'collective')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF7900] px-3 py-1.5 text-xs font-semibold text-[#080808] whitespace-nowrap shrink-0"
                    >
                      <SocioIcon name="users" size={14} />
                      Guardar en grupo
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResolvePending(p.id, true, 'private')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15 whitespace-nowrap shrink-0"
                    >
                      <SocioIcon name="lock" size={14} />
                      Solo privado
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResolvePending(p.id, false)}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-neutral-400 hover:text-white whitespace-nowrap shrink-0"
                    >
                      Descartar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Filter & Add Bar */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-[#171717] p-1">
              {(['all', 'collective', 'private'] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setFilterScope(sc)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    filterScope === sc
                      ? 'bg-[#FF7900] text-[#080808] font-semibold'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  {sc === 'all' ? 'Todos' : sc === 'collective' ? 'Grupo' : 'Privados'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#171717] px-3 py-2 text-xs font-medium text-white hover:border-[#FF7900]/60 whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <SocioIcon name="plus" size={14} className="text-[#FF7900]" />
              Añadir
            </button>
          </div>

          {/* Semantic Search */}
          <form onSubmit={handleSearch} className="flex gap-2">
            <div className="relative flex-1">
              <SocioIcon name="search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (!e.target.value.trim()) setSearchResults(null);
                }}
                placeholder="Buscar recuerdos por significado..."
                className="w-full rounded-xl border border-white/10 bg-[#171717] py-2.5 pl-9 pr-3 text-sm text-white placeholder-neutral-500 focus:border-[#FF7900] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="rounded-xl bg-[#171717] border border-white/10 px-4 text-xs font-medium text-white hover:border-white/25 whitespace-nowrap shrink-0"
            >
              {searching ? '...' : 'Buscar'}
            </button>
          </form>

          {/* Manual Memory Form */}
          {showAdd && (
            <form onSubmit={handleSaveManual} className="rounded-xl bg-[#171717] p-4 space-y-3 border border-white/10">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Título breve (ej. El día de la furgoneta)"
                className="w-full rounded-lg border border-white/10 bg-[#0D0D0D] px-3 py-2 text-sm text-white placeholder-neutral-500 focus:border-[#FF7900] focus:outline-none"
              />
              <textarea
                rows={3}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="Qué quieres que recuerde SOCIO..."
                className="w-full rounded-lg border border-white/10 bg-[#0D0D0D] px-3 py-2 text-sm text-white placeholder-neutral-500 focus:border-[#FF7900] focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <select
                    value={newScope}
                    onChange={(e) => setNewScope(e.target.value as MemoryScope)}
                    className="rounded-lg border border-white/10 bg-[#0D0D0D] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="collective">Colectivo (grupo)</option>
                    {activeMember && <option value="private">Privado ({activeMember.nickname})</option>}
                  </select>
                  {newScope === 'collective' && (
                    <select
                      value={newCat}
                      onChange={(e) => setNewCat(e.target.value as MemoryCategorySlug)}
                      className="rounded-lg border border-white/10 bg-[#0D0D0D] px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="stories_anecdotes">Anécdota</option>
                      <option value="inside_jokes">Broma interna</option>
                      <option value="preferences">Preferencia</option>
                      <option value="collective_authorized">General</option>
                    </select>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[#FF7900] px-4 py-1.5 text-xs font-semibold text-[#080808] whitespace-nowrap shrink-0"
                >
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          )}

          {/* Memories List */}
          {displayed.length === 0 ? (
            <div className="py-12 text-center text-sm text-neutral-500">
              No hay recuerdos guardados en este ámbito todavía. Dile por voz «SOCIO, acuérdate de...» o añádelo arriba.
            </div>
          ) : (
            <div className="divide-y divide-white/10">
              {displayed.map((mem) => (
                <div key={mem.id} className="py-3.5 space-y-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold text-white">{mem.title}</div>
                      <div className="flex items-center gap-1.5 text-xs text-neutral-400">
                        <span className={mem.scope === 'private' ? 'text-[#FF7900]' : 'text-neutral-300'}>
                          {mem.scope === 'private' ? 'Privado' : 'Grupo'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{CATEGORY_LABELS[mem.categorySlug] || mem.categorySlug}</span>
                        <span aria-hidden="true">·</span>
                        <span>{mem.origin}</span>
                        {typeof mem.similarity === 'number' && mem.similarity > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular text-[#FF7900]">
                              {Math.round(mem.similarity * 100)}%
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(mem.id);
                          setEditContent(mem.content);
                        }}
                        className="p-2 text-neutral-500 hover:text-white"
                        aria-label="Corregir recuerdo"
                      >
                        <SocioIcon name="edit" size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleForget(mem.id)}
                        className="p-2 text-neutral-500 hover:text-[#FF5A4E]"
                        aria-label="Olvidar recuerdo"
                      >
                        <SocioIcon name="trash" size={16} />
                      </button>
                    </div>
                  </div>

                  {editingId === mem.id ? (
                    <div className="space-y-2 pt-1">
                      <textarea
                        rows={2}
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="w-full rounded-lg border border-[#FF7900]/50 bg-[#171717] p-2 text-xs text-white"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1 text-xs text-neutral-400"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(mem.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#FF7900] px-3 py-1 text-xs font-semibold text-[#080808]"
                        >
                          <SocioIcon name="check" size={14} />
                          Guardar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-neutral-300 leading-relaxed">{mem.content}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
