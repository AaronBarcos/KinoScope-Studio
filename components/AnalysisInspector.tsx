'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useMontage } from '@/hooks/use-montage';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Send,
  Square,
  AlertCircle,
  Loader2,
  Trash2,
  Sparkles,
  Play,
  Scissors,
  Plus,
  Copy,
  Check,
  Download,
  Brain,
  ChevronDown,
  GitCompare,
  Clock,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import {
  type AnalysisQueryRecord,
  type UploadedGeminiVideo,
  type VideoChat,
  THINKING_LEVEL_OPTIONS,
  formatSecondsToTimecode,
  getGeminiModelMeta,
  parseTimecodeToSeconds,
  validateSceneRange,
} from '@/lib/video-utils';
import {
  FILMMAKER_ROLES,
  type FilmmakerRoleId,
  getFilmmakerRole,
} from '@/lib/filmmaker-personas';

export interface StreamingTurnState {
  chatId: string;
  prompt: string;
  scope: 'full' | 'scene';
  startTimecode?: string;
  endTimecode?: string;
  roleId: FilmmakerRoleId;
  comparedVideoTitle?: string;
  statusText: string;
  thoughtText: string;
  answerText: string;
}

interface AnalysisInspectorProps {
  queryInputRef?: React.Ref<HTMLTextAreaElement>;
  activeVideoId?: string | null;
  activeVideoTitle?: string;
  isVideoExpired?: boolean;
  currentTimeSec: number;
  scope: 'full' | 'scene';
  startTimecode: string;
  endTimecode: string;
  maxDurationSec?: number;
  roleId: FilmmakerRoleId;
  onRoleChange: (roleId: FilmmakerRoleId) => void;
  comparableVideos: UploadedGeminiVideo[];
  comparedVideoId: string | null;
  onComparedVideoChange: (videoId: string | null) => void;
  isAnalyzing: boolean;
  streamingTurn: StreamingTurnState | null;
  errorBanner: string | null;
  onSubmitQuery: (prompt: string) => Promise<void>;
  onStopStreaming: () => void;
  onClearScope: () => void;
  analyses: AnalysisQueryRecord[];
  chats: VideoChat[];
  activeChatId?: string;
  onSelectChat: (chatId: string) => void;
  onCreateChat: () => void;
  onDeleteAnalysis: (analysisId: string) => void;
  onDeleteChat: () => void;
  onSeekToTimestamp: (seconds: number, autoplay?: boolean) => void;
  onScopeRange?: (startSec: number, endSec: number) => void;
  onExportMarkdown: () => void;
  onExportDaVinciCsv: () => void;
  onExportEdl: () => void;
  isExpanded: boolean;
  onToggleExpand: () => void;
}

const INLINE_TIMECODE_REGEX =
  /(\[\d{1,2}:\d{2}(?::\d{2})?(?:\s*[-–—]\s*\d{1,2}:\d{2}(?::\d{2})?)?\])/g;

function renderTextWithClickableTimestamps(
  node: React.ReactNode,
  onSeek: (sec: number, autoplay?: boolean) => void,
  onScopeRange?: (startSec: number, endSec: number) => void
): React.ReactNode {
  if (typeof node === 'string') {
    const segments = node.split(INLINE_TIMECODE_REGEX);
    if (segments.length === 1) return node;
    return segments.map((seg, idx) => {
      if (!seg) return null;
      const rangeMatch = seg.match(
        /^\[(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[-–—]\s*(\d{1,2}:\d{2}(?::\d{2})?))?\]$/
      );
      if (!rangeMatch) return <React.Fragment key={idx}>{seg}</React.Fragment>;
      const startSec = parseTimecodeToSeconds(rangeMatch[1]);
      if (startSec === null) return <React.Fragment key={idx}>{seg}</React.Fragment>;
      const endSec = rangeMatch[2] ? parseTimecodeToSeconds(rangeMatch[2]) : null;
      const validEnd = endSec !== null && endSec > startSec ? endSec : null;
      const label = validEnd
        ? `${formatSecondsToTimecode(startSec)}–${formatSecondsToTimecode(validEnd)}`
        : formatSecondsToTimecode(startSec);

      return (
        <button
          key={idx}
          type="button"
          onClick={() => {
            if (validEnd && onScopeRange) {
              onScopeRange(startSec, validEnd);
            }
            onSeek(startSec, true);
          }}
          title={
            validEnd
              ? `Saltar y acotar el fragmento ${label}`
              : `Saltar y reproducir en ${label}`
          }
          className="mx-0.5 inline-flex items-center gap-1 rounded-md bg-amber-400/15 px-1.5 py-0.5 text-xs font-semibold text-amber-200 hover:bg-amber-400 hover:text-zinc-950 transition-colors align-baseline tabular-nums"
        >
          <Play className="h-2.5 w-2.5 fill-current shrink-0" />
          <span>{label}</span>
        </button>
      );
    });
  }

  if (Array.isArray(node)) {
    return node.map((child, idx) => (
      <React.Fragment key={idx}>
        {renderTextWithClickableTimestamps(child, onSeek, onScopeRange)}
      </React.Fragment>
    ));
  }

  if (React.isValidElement<{ children?: React.ReactNode }>(node) && node.props?.children) {
    return React.cloneElement(node, {
      ...node.props,
      children: renderTextWithClickableTimestamps(
        node.props.children,
        onSeek,
        onScopeRange
      ),
    });
  }

  return node;
}

function CritiqueMarkdown({
  content,
  onSeek,
  onScopeRange,
}: {
  content: string;
  onSeek: (sec: number, autoplay?: boolean) => void;
  onScopeRange?: (startSec: number, endSec: number) => void;
}) {
  return (
    <div className="kino-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => (
            <p>{renderTextWithClickableTimestamps(children, onSeek, onScopeRange)}</p>
          ),
          li: ({ children }) => (
            <li>{renderTextWithClickableTimestamps(children, onSeek, onScopeRange)}</li>
          ),
          td: ({ children }) => (
            <td>{renderTextWithClickableTimestamps(children, onSeek, onScopeRange)}</td>
          ),
          th: ({ children }) => (
            <th>{renderTextWithClickableTimestamps(children, onSeek, onScopeRange)}</th>
          ),
          blockquote: ({ children }) => (
            <blockquote>
              {renderTextWithClickableTimestamps(children, onSeek, onScopeRange)}
            </blockquote>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export function AnalysisInspector({
  queryInputRef,
  activeVideoId,
  activeVideoTitle,
  isVideoExpired = false,
  currentTimeSec,
  scope,
  startTimecode,
  endTimecode,
  maxDurationSec,
  roleId,
  onRoleChange,
  comparableVideos,
  comparedVideoId,
  onComparedVideoChange,
  isAnalyzing,
  streamingTurn,
  errorBanner,
  onSubmitQuery,
  onStopStreaming,
  onClearScope,
  analyses,
  chats,
  activeChatId,
  onSelectChat,
  onCreateChat,
  onDeleteAnalysis,
  onDeleteChat,
  onSeekToTimestamp,
  onScopeRange,
  onExportMarkdown,
  onExportDaVinciCsv,
  onExportEdl,
  isExpanded,
  onToggleExpand,
}: AnalysisInspectorProps) {
  const montage = useMontage();
  const [promptText, setPromptText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [confirmDeleteChatId, setConfirmDeleteChatId] = useState<string | null>(null);
  const confirmDeleteChat = Boolean(activeChatId && confirmDeleteChatId === activeChatId);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);

  const activeRole = getFilmmakerRole(roleId);
  const suggestedPrompts =
    scope === 'scene' ? activeRole.suggestedScene : activeRole.suggestedFull;

  // Show chronological order (oldest -> newest)
  const chatMessages = [...analyses].reverse();

  // Close export popover on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [exportMenuOpen]);

  // Smart auto-scroll when new messages arrive or streaming chunks append
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !isNearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [
    chatMessages.length,
    streamingTurn?.answerText,
    streamingTurn?.thoughtText,
    streamingTurn?.statusText,
  ]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 96;
  };

  const sendQuestion = async (text: string) => {
    setFormError(null);
    if (!text.trim()) {
      setFormError('Escribe una pregunta antes de enviar.');
      return;
    }
    if (scope === 'scene') {
      const rangeCheck = validateSceneRange(
        startTimecode,
        endTimecode,
        maxDurationSec
      );
      if (!rangeCheck.valid) {
        setFormError(rangeCheck.error || 'El fragmento elegido no es válido.');
        return;
      }
    }
    isNearBottomRef.current = true;
    setPromptText('');
    await onSubmitQuery(text.trim());
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendQuestion(promptText);
  };

  const handleCopyAnswer = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleInsertCurrentTimestamp = () => {
    const tag = `[${formatSecondsToTimecode(currentTimeSec)}]`;
    setPromptText((prev) =>
      prev.trim().length === 0 ? `Sobre el momento ${tag}: ` : `${prev.trimEnd()} ${tag} `
    );
  };

  return (
    <aside
      aria-label="Sala de crítica cinematográfica"
      className="flex flex-col h-full rounded-3xl border border-white/10 bg-[#13151b] overflow-hidden shadow-xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-white/5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-400/10 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-amber-400" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-white truncate">
              Sala de crítica
            </h2>
            <p className="text-xs text-zinc-400 truncate">
              {activeRole.label} · {activeRole.description}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {analyses.length > 0 && (
            <div ref={exportMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setExportMenuOpen((v) => !v)}
                aria-label="Exportar notas"
                title="Exportar informe o marcadores para DaVinci / Premiere"
                className="rounded-lg p-2 text-zinc-400 hover:bg-white/5 hover:text-amber-200 transition-colors"
              >
                <Download className="h-4 w-4" />
              </button>
              {exportMenuOpen && (
                <div className="kino-fade-in absolute right-0 top-full z-30 mt-1.5 w-60 rounded-2xl border border-white/15 bg-[#161922] p-1.5 shadow-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportMarkdown();
                    }}
                    className="flex w-full flex-col rounded-xl px-3 py-2 text-left hover:bg-white/5 transition-colors"
                  >
                    <span className="text-xs font-medium text-zinc-100">
                      Informe de crítica (.md)
                    </span>
                    <span className="text-[11px] text-zinc-400">
                      Ficha, conversación y desglose completo
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportDaVinciCsv();
                    }}
                    className="flex w-full flex-col rounded-xl px-3 py-2 text-left hover:bg-white/5 transition-colors"
                  >
                    <span className="text-xs font-medium text-zinc-100">
                      Marcadores DaVinci Resolve (.csv)
                    </span>
                    <span className="text-[11px] text-zinc-400">
                      Importa citas [MM:SS] en tu timeline
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportEdl();
                    }}
                    className="flex w-full flex-col rounded-xl px-3 py-2 text-left hover:bg-white/5 transition-colors"
                  >
                    <span className="text-xs font-medium text-zinc-100">
                      Marcadores Premiere / EDL (.edl)
                    </span>
                    <span className="text-[11px] text-zinc-400">
                      Formato estándar CMX 3600 con notas
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={isExpanded ? 'Reducir panel de crítica' : 'Ampliar panel de crítica'}
            title={isExpanded ? 'Vista equilibrada' : 'Ampliar lectura'}
            className="hidden lg:inline-flex rounded-lg p-2 text-zinc-400 hover:bg-white/5 hover:text-white transition-colors"
          >
            {isExpanded ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>

          {chats.length > 0 && (
            confirmDeleteChat ? (
              <div className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-1 text-xs">
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => {
                    setConfirmDeleteChatId(null);
                    onDeleteChat();
                  }}
                  className="font-semibold text-rose-200 hover:text-white"
                >
                  Confirmar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteChatId(null)}
                  aria-label="Cancelar borrado"
                  className="text-zinc-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteChatId(activeChatId || '__current__')}
                disabled={isAnalyzing}
                aria-label="Borrar chat"
                title="Borrar conversación actual"
                className="rounded-lg p-2 text-zinc-400 hover:bg-white/5 hover:text-rose-300 transition-colors disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )
          )}
        </div>
      </div>

      {/* Chat switcher + Filmmaker role selector */}
      {activeVideoId && (
        <div className="border-b border-white/5 px-4 py-2.5 space-y-2.5 shrink-0 bg-[#111319]">
          <div className="flex items-center gap-2">
            <select
              aria-label="Conversación actual"
              value={activeChatId || ''}
              onChange={(event) => onSelectChat(event.target.value)}
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#161922] px-3 py-1.5 text-xs text-zinc-200 focus:border-amber-400/60 focus:outline-none"
            >
              {chats.length === 0 ? (
                <option value={activeChatId}>Nueva sesión de crítica</option>
              ) : (
                chats.map((chat, index) => (
                  <option key={chat.id} value={chat.id}>
                    {chat.title === 'Nuevo chat'
                      ? `Sesión (${chats.length - index})`
                      : chat.title}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={onCreateChat}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-400/20 transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nuevo</span>
            </button>
          </div>

          {/* Filmmaker critic role segmented strip */}
          <div
            role="tablist"
            aria-label="Perspectiva de cineasta"
            className="flex items-center gap-1 overflow-x-auto pb-0.5"
          >
            {FILMMAKER_ROLES.map((role) => {
              const selected = role.id === roleId;
              return (
                <button
                  key={role.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  disabled={isAnalyzing}
                  title={role.description}
                  onClick={() => onRoleChange(role.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors shrink-0 disabled:opacity-50 ${
                    selected
                      ? 'bg-amber-400 text-zinc-950 font-semibold'
                      : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
                  }`}
                >
                  {role.shortLabel}
                </button>
              );
            })}
          </div>

          {/* Optional v1 vs v2 cut comparison selector */}
          {comparableVideos.length > 0 && !isVideoExpired && (
            <div className="flex items-center gap-2 text-xs">
              <GitCompare className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
              <select
                aria-label="Comparar con otra versión del montaje"
                disabled={isAnalyzing}
                value={comparedVideoId || ''}
                onChange={(e) =>
                  onComparedVideoChange(e.target.value || null)
                }
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#161922] px-2.5 py-1 text-xs text-zinc-300 focus:border-amber-400/60 focus:outline-none"
              >
                <option value="">Sin comparativa (solo este corte)</option>
                {comparableVideos.map((v) => (
                  <option key={v.id} value={v.id}>
                    Comparar con: {v.displayName}
                  </option>
                ))}
              </select>
              {comparedVideoId && (
                <button
                  type="button"
                  onClick={() => onComparedVideoChange(null)}
                  aria-label="Quitar comparativa"
                  className="text-zinc-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Conversation list */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 min-h-[200px] overflow-y-auto p-4 sm:p-5 space-y-5"
      >
        {chatMessages.length === 0 && !streamingTurn ? (
          <div className="h-full flex flex-col justify-center items-center text-center py-6 px-2 space-y-4">
            <div className="space-y-1.5 max-w-sm">
              <p className="font-display text-lg font-semibold text-zinc-100">
                Visión de {activeRole.label.toLowerCase()}
              </p>
              <p className="text-sm text-zinc-400 leading-relaxed">
                {activeVideoTitle
                  ? `Pide una crítica concreta sobre «${activeVideoTitle}» o elige una pregunta abajo.`
                  : 'Sube tu cortometraje para iniciar una sesión de crítica.'}
              </p>
            </div>

            {!isVideoExpired && activeVideoId && (
              <div className="flex flex-wrap justify-center gap-2 max-w-md pt-1">
                {suggestedPrompts.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => void sendQuestion(item.prompt)}
                    className="px-3.5 py-2 rounded-full bg-white/[0.04] hover:bg-amber-400/15 border border-white/10 hover:border-amber-400/40 text-xs font-medium text-zinc-200 hover:text-amber-200 transition-colors"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {chatMessages.map((item) => {
              const turnRole = getFilmmakerRole(item.roleId);
              const turnModel = getGeminiModelMeta(item.model);
              const cachedTokens = item.usage?.totalCachedTokens ?? 0;
              const inputTokens = item.usage?.totalInputTokens ?? 0;
              const cachePct =
                cachedTokens > 0 && inputTokens > 0
                  ? Math.round((cachedTokens / inputTokens) * 100)
                  : 0;

              return (
                <div key={item.id} className="kino-fade-in space-y-3">
                  {/* User bubble */}
                  <div className="flex justify-end">
                    <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-amber-400 text-zinc-950 px-4 py-2.5 text-sm font-medium shadow-sm space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold opacity-75">
                        {item.scope === 'scene' && item.startTimecode && (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Scissors className="w-3 h-3" />
                            {item.startTimecode}–{item.endTimecode}
                          </span>
                        )}
                        {item.comparedVideoTitle && (
                          <span className="inline-flex items-center gap-1">
                            <GitCompare className="w-3 h-3" />
                            vs {item.comparedVideoTitle}
                          </span>
                        )}
                      </div>
                      <p className="whitespace-pre-wrap">{item.prompt}</p>
                    </div>
                  </div>

                  {/* Assistant bubble */}
                  <div className="rounded-2xl rounded-tl-sm border border-white/10 bg-white/[0.025] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <span className="font-medium text-amber-300/90">
                        {turnRole.label}
                      </span>
                      <span className="tabular-nums text-zinc-500">
                        {turnModel.shortLabel} ·{' '}
                        {THINKING_LEVEL_OPTIONS.find(
                          (o) => o.value === item.thinkingLevel
                        )?.shortLabel || 'Alto'}
                        {item.resolution === 'high' ? ' · HD' : ''}
                        {item.contentLayersMode === 'frames_only'
                          ? ' · Mute'
                          : ''}
                        {cachePct > 0 ? ` · Caché ${cachePct}%` : ''}
                      </span>
                    </div>

                    {item.thoughtSummary && (
                      <details className="rounded-xl border border-white/5 bg-black/25 px-3 py-2 text-xs text-zinc-400">
                        <summary className="cursor-pointer select-none flex items-center gap-1.5 font-medium text-zinc-300">
                          <Brain className="h-3.5 w-3.5 text-amber-400/80" />
                          <span>Razonamiento del crítico</span>
                          <ChevronDown className="h-3 w-3 ml-auto" />
                        </summary>
                        <p className="mt-2 whitespace-pre-wrap leading-relaxed text-zinc-400">
                          {item.thoughtSummary}
                        </p>
                      </details>
                    )}

                    <CritiqueMarkdown
                      content={item.answer}
                      onSeek={onSeekToTimestamp}
                      onScopeRange={onScopeRange}
                    />

                    {/* Footer: quick citation jumps & actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-white/5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.citations.slice(0, 8).map((cit) => (
                          <button
                            key={`${item.id}-${cit.seconds}-${cit.endSeconds ?? ''}`}
                            type="button"
                            onClick={() => {
                              if (cit.endSeconds && onScopeRange) {
                                onScopeRange(cit.seconds, cit.endSeconds);
                              }
                              onSeekToTimestamp(cit.seconds, true);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400/12 hover:bg-amber-400 text-amber-200 hover:text-zinc-950 text-xs font-medium transition-colors tabular-nums"
                          >
                            <Play className="w-2.5 h-2.5 fill-current" />
                            <span>
                              {cit.endLabel
                                ? `${cit.label}–${cit.endLabel}`
                                : cit.label}
                            </span>
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1 ml-auto">
                        {!isVideoExpired && (
                          <button
                            type="button"
                            disabled={!!montage.busy}
                            onClick={() => montage.propose([
                              'Aplica los consejos de montaje de esta crítica al vídeo activo.',
                              item.scope === 'scene' ? 'Fragmento '+item.startTimecode+'–'+item.endTimecode : '',
                              item.prompt.slice(0,2000),item.answer.slice(0,20000)
                            ].join('\n'))}
                            className="inline-flex items-center gap-1 rounded-lg bg-amber-400/10 px-2 py-1.5 text-xs text-amber-200 disabled:opacity-40"
                          >
                            <Scissors className="size-3.5"/> Probar montaje
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleCopyAnswer(item.id, item.answer)}
                          aria-label="Copiar respuesta"
                          title="Copiar crítica"
                          className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/5 hover:text-zinc-200 transition-colors"
                        >
                          {copiedId === item.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteAnalysis(item.id)}
                          aria-label="Eliminar mensaje"
                          title="Eliminar este intercambio"
                          className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/5 hover:text-rose-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Live Optimistic + Streaming Turn */}
            {streamingTurn && (
              <div className="kino-fade-in space-y-3">
                <div className="flex justify-end">
                  <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-amber-400 text-zinc-950 px-4 py-2.5 text-sm font-medium shadow-sm space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold opacity-75">
                      {streamingTurn.scope === 'scene' &&
                        streamingTurn.startTimecode && (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Scissors className="w-3 h-3" />
                            {streamingTurn.startTimecode}–
                            {streamingTurn.endTimecode}
                          </span>
                        )}
                      {streamingTurn.comparedVideoTitle && (
                        <span className="inline-flex items-center gap-1">
                          <GitCompare className="w-3 h-3" />
                          vs {streamingTurn.comparedVideoTitle}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap">{streamingTurn.prompt}</p>
                  </div>
                </div>

                <div className="rounded-2xl rounded-tl-sm border border-amber-400/30 bg-white/[0.03] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs text-amber-200">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                    <span>
                      {streamingTurn.statusText || 'Visionando el cortometraje…'}
                    </span>
                  </div>

                  {streamingTurn.thoughtText && (
                    <details
                      open={!streamingTurn.answerText}
                      className="rounded-xl border border-white/5 bg-black/25 px-3 py-2 text-xs text-zinc-400"
                    >
                      <summary className="cursor-pointer select-none flex items-center gap-1.5 font-medium text-zinc-300">
                        <Brain className="h-3.5 w-3.5 text-amber-400/80" />
                        <span>Razonamiento en curso</span>
                      </summary>
                      <p className="mt-2 whitespace-pre-wrap leading-relaxed text-zinc-400">
                        {streamingTurn.thoughtText}
                      </p>
                    </details>
                  )}

                  {streamingTurn.answerText && (
                    <CritiqueMarkdown
                      content={streamingTurn.answerText}
                      onSeek={onSeekToTimestamp}
                      onScopeRange={onScopeRange}
                    />
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={handleFormSubmit}
        className="p-4 border-t border-white/5 bg-[#101218] space-y-2.5 shrink-0"
      >
        {/* Quick contextual chips */}
        {chatMessages.length > 0 && !isVideoExpired && activeVideoId && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {suggestedPrompts.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={isAnalyzing}
                onClick={() => void sendQuestion(item.prompt)}
                className="px-3 py-1 rounded-full bg-white/[0.04] hover:bg-amber-400/15 border border-white/5 hover:border-amber-400/30 text-xs text-zinc-300 hover:text-amber-200 transition-colors shrink-0 disabled:opacity-40"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {/* Scope & instant timestamp toolbar */}
        {activeVideoId && !isVideoExpired && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              {scope === 'scene' ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-2.5 py-0.5 font-medium text-amber-200 tabular-nums">
                  <Scissors className="w-3 h-3" />
                  <span>
                    Escena {startTimecode}–{endTimecode}
                  </span>
                  <button
                    type="button"
                    onClick={onClearScope}
                    aria-label="Volver al cortometraje completo"
                    className="ml-0.5 hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ) : (
                <span className="text-zinc-500">Cortometraje completo</span>
              )}
            </div>

            <button type="button" disabled={!!montage.busy || isAnalyzing}
              onClick={() => montage.propose(promptText.trim() ?
                (scope==='scene' ? 'En el fragmento '+startTimecode+'–'+endTimecode+': ' : '') + promptText : '')}
              className="inline-flex items-center gap-1.5 text-amber-200 hover:text-amber-100 disabled:opacity-40">
              <Scissors className="size-3.5"/>{promptText.trim() ? 'Proponer montaje' : 'Montaje'}
            </button>
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={handleInsertCurrentTimestamp}
              title="Insertar el código de tiempo actual en tu pregunta"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-zinc-400 hover:bg-white/5 hover:text-amber-200 transition-colors tabular-nums disabled:opacity-40"
            >
              <Clock className="h-3 w-3" />
              <span>Citar {formatSecondsToTimecode(currentTimeSec)}</span>
            </button>
          </div>
        )}

        {(formError || errorBanner) && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-2xl bg-rose-500/10 border border-rose-500/20 p-3 text-xs text-rose-200"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{formError || errorBanner}</span>
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            ref={queryInputRef}
            aria-label="Pregunta sobre el cortometraje o escena"
            rows={2}
            value={promptText}
            disabled={!activeVideoId || isVideoExpired || isAnalyzing}
            onChange={(e) => {
              if (formError) setFormError(null);
              setPromptText(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleFormSubmit(e);
              }
            }}
            placeholder={
              !activeVideoId
                ? 'Sube un cortometraje para iniciar la sesión…'
                : isVideoExpired
                  ? 'El vídeo ha caducado (48 h). Pulsa «Renovar vídeo» para seguir aquí.'
                  : scope === 'scene'
                    ? `Pregunta al ${activeRole.label.toLowerCase()} sobre ${startTimecode}–${endTimecode}…`
                    : `Pregunta al ${activeRole.label.toLowerCase()} sobre tu cortometraje…`
            }
            className="flex-1 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400/60 focus:outline-none resize-none disabled:opacity-50"
          />

          {isAnalyzing ? (
            <button
              type="button"
              onClick={onStopStreaming}
              aria-label="Detener generación"
              className="h-11 px-4 rounded-2xl border border-rose-400/40 bg-rose-500/15 text-rose-200 font-semibold text-sm hover:bg-rose-500/25 transition-colors inline-flex items-center gap-2 shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span className="hidden sm:inline">Detener</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!activeVideoId || isVideoExpired || !promptText.trim()}
              aria-label="Enviar pregunta"
              className="h-11 px-5 rounded-2xl bg-amber-400 text-zinc-950 font-semibold text-sm hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors inline-flex items-center gap-2 shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Preguntar</span>
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
