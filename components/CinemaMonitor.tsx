'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Film,
  Upload,
  FolderOpen,
  Scissors,
  Clock,
  Sparkles,
  Loader2,
  Play,
  Pause,
  Repeat,
  Volume2,
  VolumeX,
  RefreshCw,
  Crosshair,
} from 'lucide-react';
import {
  formatFriendlyDuration,
  formatSecondsToTimecode,
  formatTimeRemaining,
  isVideoExpired,
  normalizeSceneRange,
  UploadedGeminiVideo,
  VideoSceneItem,
} from '@/lib/video-utils';

export interface SeekRequest {
  seconds: number;
  autoplay?: boolean;
  nonce: number;
}

interface CinemaMonitorProps {
  video: UploadedGeminiVideo | null;
  scenes: VideoSceneItem[];
  currentTimeSec: number;
  seekRequest?: SeekRequest | null;
  onTimeChange: (sec: number) => void;
  scope: 'full' | 'scene';
  startSec?: number;
  endSec?: number;
  onRangeChange?: (start: number, end: number, handle?: 'start' | 'end') => void;
  onDurationDetected?: (
    videoId: string,
    durationSec: number,
    aspectRatio?: string
  ) => void;
  onAttachLocalVideoFile?: (videoId: string, file: File) => void;
  hasSavedLocalHandle?: boolean;
  onReconnectSavedHandle?: () => void;
  onOpenUpload?: () => void;
  onRenewExpiredVideo?: (video: UploadedGeminiVideo) => void;
  isGeneratingBreakdown?: boolean;
  onGenerateBreakdown?: () => void;
  disableGlobalShortcuts?: boolean;
}

const PLAYBACK_RATES = [0.5, 1, 1.25, 1.5] as const;

export function CinemaMonitor({
  video,
  scenes,
  currentTimeSec,
  seekRequest = null,
  onTimeChange,
  scope,
  startSec = 0,
  endSec = 60,
  onRangeChange,
  onDurationDetected,
  onAttachLocalVideoFile,
  hasSavedLocalHandle = false,
  onReconnectSavedHandle,
  onOpenUpload,
  onRenewExpiredVideo,
  isGeneratingBreakdown = false,
  onGenerateBreakdown,
  disableGlobalShortcuts = false,
}: CinemaMonitorProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopSelection, setLoopSelection] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [isDraggingLocal, setIsDraggingLocal] = useState(false);

  const safeDuration = Math.max(1, video?.durationSeconds || 60);
  const normalized = normalizeSceneRange(startSec, endSec, safeDuration);
  const clampedStartSec = normalized.startSec;
  const clampedEndSec = normalized.endSec;

  const expired = video ? isVideoExpired(video) : false;
  const remaining = video ? formatTimeRemaining(video.expirationTime) : null;

  // Respond to explicit seek+play requests (e.g. clicking [MM:SS] citations in chat)
  useEffect(() => {
    if (!seekRequest) return;
    const el = videoRef.current;
    if (!el) return;
    const clampedTarget = Math.max(0, Math.min(safeDuration, seekRequest.seconds));
    try {
      el.currentTime = clampedTarget;
    } catch {
      // Ignore seek before metadata ready
    }
    if (seekRequest.autoplay) {
      void el.play().catch(() => {
        // Browser autoplay policy fallback
      });
    }
  }, [seekRequest, safeDuration]);

  // Keep native video element synced when scrubbing timeline externally
  useEffect(() => {
    const el = videoRef.current;
    if (el && Math.abs(el.currentTime - currentTimeSec) > 0.75) {
      try {
        el.currentTime = currentTimeSec;
      } catch {
        // Ignore seek before metadata ready
      }
    }
  }, [currentTimeSec]);

  // Apply playbackRate & muted changes
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
    el.muted = isMuted;
  }, [playbackRate, isMuted]);

  // NLE-style global shortcuts: Space (play/pause), J/K/L (-5s / pause / +5s), I/O (mark in/out)
  useEffect(() => {
    if (!video || disableGlobalShortcuts) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const el = videoRef.current;
      const key = event.key.toLowerCase();

      if (event.code === 'Space' && el) {
        if (target?.tagName === 'BUTTON') return;
        event.preventDefault();
        if (el.paused) {
          void el.play().catch(() => {});
        } else {
          el.pause();
        }
      } else if (key === 'k' && el) {
        event.preventDefault();
        el.pause();
      } else if (key === 'j') {
        event.preventDefault();
        const next = Math.max(0, (el ? Math.floor(el.currentTime) : currentTimeSec) - 5);
        if (el) el.currentTime = next;
        onTimeChange(next);
      } else if (key === 'l') {
        event.preventDefault();
        const next = Math.min(
          safeDuration,
          (el ? Math.floor(el.currentTime) : currentTimeSec) + 5
        );
        if (el) el.currentTime = next;
        onTimeChange(next);
      } else if (key === 'i' && onRangeChange) {
        event.preventDefault();
        const t = el ? Math.floor(el.currentTime) : currentTimeSec;
        onRangeChange(t, clampedEndSec, 'start');
      } else if (key === 'o' && onRangeChange) {
        event.preventDefault();
        const t = el ? Math.floor(el.currentTime) : currentTimeSec;
        onRangeChange(clampedStartSec, t, 'end');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    video,
    disableGlobalShortcuts,
    currentTimeSec,
    safeDuration,
    clampedStartSec,
    clampedEndSec,
    onRangeChange,
    onTimeChange,
  ]);

  const handleTogglePlay = async () => {
    const el = videoRef.current;
    if (!el) return;
    setPlaybackError(null);
    if (el.paused) {
      try {
        await el.play();
      } catch {
        setPlaybackError('No se pudo reproducir el vídeo. Usa los controles nativos.');
      }
    } else {
      el.pause();
    }
  };

  const handleQuickClipAroundPlayhead = () => {
    if (!onRangeChange) return;
    const center = videoRef.current
      ? Math.floor(videoRef.current.currentTime)
      : currentTimeSec;
    const nextStart = Math.max(0, center - 5);
    const nextEnd = Math.min(safeDuration, Math.max(nextStart + 1, center + 5));
    onRangeChange(nextStart, nextEnd, 'start');
  };

  const handlePreviewSelection = async () => {
    const el = videoRef.current;
    if (!el) return;
    if (previewing) {
      el.pause();
      setPreviewing(false);
      return;
    }
    el.currentTime = clampedStartSec;
    onTimeChange(clampedStartSec);
    setPlaybackError(null);
    try {
      await el.play();
      setPreviewing(true);
    } catch {
      setPlaybackError(
        'No se ha podido reproducir el fragmento. Prueba con los controles del vídeo.'
      );
    }
  };

  if (!video) {
    return (
      <div className="rounded-3xl border border-white/10 bg-[#13151b] p-8 sm:p-12 text-center shadow-xl">
        <div className="w-16 h-16 rounded-2xl bg-amber-400/10 border border-amber-400/20 flex items-center justify-center mx-auto mb-4">
          <Film className="w-8 h-8 text-amber-400" />
        </div>
        <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
          Sube tu cortometraje para empezar
        </h2>
        <p className="mt-2 text-sm sm:text-base text-zinc-400 max-w-md mx-auto leading-relaxed">
          Arrastra tu montaje y obtén notas honestas de dirección, montaje, fotografía, sonido y guion con marcas de tiempo exactas.
        </p>
        {onOpenUpload && (
          <button
            type="button"
            onClick={onOpenUpload}
            className="mt-6 inline-flex items-center gap-2.5 px-6 py-3 rounded-full bg-amber-400 text-zinc-950 font-semibold text-sm hover:bg-amber-300 transition-colors shadow-lg shadow-amber-400/10"
          >
            <Upload className="w-4 h-4" />
            <span>Elegir cortometraje</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <section
      aria-label="Monitor de visionado"
      className="rounded-3xl border border-white/10 bg-[#13151b] overflow-hidden shadow-xl flex flex-col"
    >
      {/* Top bar: Video title & 48h status */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-400/10 flex items-center justify-center shrink-0">
            <Film className="w-4 h-4 text-amber-400" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-zinc-100 truncate">
              {video.displayName}
            </h2>
            <p className="text-xs text-zinc-400 flex flex-wrap items-center gap-2 tabular-nums">
              {video.durationSeconds ? (
                <span>{formatFriendlyDuration(video.durationSeconds)}</span>
              ) : null}
              {video.aspectRatio ? (
                <span className="text-zinc-500">{video.aspectRatio}</span>
              ) : null}
              {expired ? (
                <span className="text-amber-300 font-medium">
                  Caducado en la IA (pasaron 48 h)
                </span>
              ) : remaining ? (
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <Clock className="w-3 h-3" />
                  Activo {remaining}
                </span>
              ) : (
                <span className="text-emerald-400">Listo para crítica</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {expired && onRenewExpiredVideo && (
            <button
              type="button"
              onClick={() => onRenewExpiredVideo(video)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-400 text-zinc-950 hover:bg-amber-300 text-xs font-semibold transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Renovar vídeo</span>
            </button>
          )}

          {onGenerateBreakdown && !expired && (
            <button
              type="button"
              onClick={onGenerateBreakdown}
              disabled={isGeneratingBreakdown}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-200 transition-colors disabled:opacity-50"
            >
              {isGeneratingBreakdown ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>
                {isGeneratingBreakdown
                  ? 'Analizando escenas…'
                  : scenes.length > 0
                    ? 'Redetectar escenas'
                    : 'Desglose de escenas'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Video canvas */}
      <div
        onDragOver={(e) => {
          if (!video.localObjectUrl && onAttachLocalVideoFile) {
            e.preventDefault();
            setIsDraggingLocal(true);
          }
        }}
        onDragLeave={() => setIsDraggingLocal(false)}
        onDrop={(e) => {
          if (!video.localObjectUrl && onAttachLocalVideoFile) {
            e.preventDefault();
            setIsDraggingLocal(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) onAttachLocalVideoFile(video.id, dropped);
          }
        }}
        className={`relative bg-black aspect-video max-h-[50vh] w-full flex items-center justify-center transition-colors ${
          isDraggingLocal ? 'ring-2 ring-inset ring-amber-400 bg-amber-950/20' : ''
        }`}
      >
        {video.localObjectUrl ? (
          <video
            key={`${video.id}-${video.localObjectUrl}`}
            ref={videoRef}
            src={video.localObjectUrl}
            controls
            playsInline
            preload="metadata"
            className="w-full h-full object-contain bg-black"
            onPlay={() => {
              setIsPlaying(true);
              setPlaybackError(null);
            }}
            onPause={() => {
              setIsPlaying(false);
              setPreviewing(false);
            }}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime;
              if (scope === 'scene' && loopSelection && t >= clampedEndSec) {
                e.currentTarget.currentTime = clampedStartSec;
                onTimeChange(clampedStartSec);
                return;
              }
              if (previewing && t >= clampedEndSec) {
                if (loopSelection) {
                  e.currentTarget.currentTime = clampedStartSec;
                  onTimeChange(clampedStartSec);
                } else {
                  e.currentTarget.pause();
                  setPreviewing(false);
                }
              }
              onTimeChange(Math.floor(t));
            }}
            onLoadedMetadata={(e) => {
              const dur = e.currentTarget.duration;
              e.currentTarget.playbackRate = playbackRate;
              e.currentTarget.muted = isMuted;
              if (dur && Number.isFinite(dur) && dur > 0) {
                const rounded = Math.max(1, Math.round(dur));
                const ratio =
                  e.currentTarget.videoWidth > 0 &&
                  e.currentTarget.videoHeight > 0
                    ? `${e.currentTarget.videoWidth}×${e.currentTarget.videoHeight}`
                    : undefined;
                onDurationDetected?.(video.id, rounded, ratio);
              }
            }}
          />
        ) : (
          <div className="p-6 text-center max-w-md space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto">
              <Film className="w-6 h-6 text-amber-400" />
            </div>
            <p className="text-base font-medium text-zinc-100">
              {expired
                ? 'Este cortometraje caducó tras 48 horas'
                : 'El cortometraje sigue activo en la IA para responder preguntas'}
            </p>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
              {expired
                ? 'Tus chats, notas y escenas siguen a salvo aquí. Renuévalo para seguir preguntando en el mismo hilo.'
                : 'Puedes seguir preguntando en el chat ahora mismo. Para verlo reproducirse aquí, arrastra el archivo sobre esta pantalla o selecciónalo.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {expired && onRenewExpiredVideo && (
                <button
                  type="button"
                  onClick={() => onRenewExpiredVideo(video)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-amber-400 hover:bg-amber-300 text-xs font-semibold text-zinc-950 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Renovar conservando chats</span>
                </button>
              )}

              {hasSavedLocalHandle && onReconnectSavedHandle && (
                <button
                  type="button"
                  onClick={onReconnectSavedHandle}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-xs font-medium text-amber-200 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Reconectar vídeo en 1 clic</span>
                </button>
              )}

              {onAttachLocalVideoFile && (
                <>
                  <input
                    ref={localFileInputRef}
                    type="file"
                    accept="video/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onAttachLocalVideoFile(video.id, file);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => localFileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium text-zinc-100 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                    <span>Mostrar archivo local</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Editing room controls footer */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/10 bg-[#101218] px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {video.localObjectUrl && (
            <>
              <button
                type="button"
                onClick={() => void handleTogglePlay()}
                title="Reproducir / Pausar (Espacio)"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/5 px-2.5 py-1.5 text-zinc-200 hover:bg-white/10 transition-colors"
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5 text-amber-400" />
                ) : (
                  <Play className="h-3.5 w-3.5 text-amber-400" />
                )}
                <span className="tabular-nums">
                  {formatSecondsToTimecode(currentTimeSec)}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={isMuted}
                onClick={() => setIsMuted((m) => !m)}
                title={
                  isMuted
                    ? 'Activar audio'
                    : 'Silenciar para juzgar el montaje sin sonido'
                }
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 transition-colors ${
                  isMuted
                    ? 'bg-amber-400/15 text-amber-200 ring-1 ring-inset ring-amber-400/40'
                    : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                {isMuted ? (
                  <VolumeX className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {isMuted ? 'Mute' : 'Audio'}
                </span>
              </button>

              <select
                aria-label="Velocidad de reproducción"
                value={playbackRate}
                onChange={(e) => setPlaybackRate(Number(e.target.value))}
                className="rounded-lg border border-white/10 bg-[#161922] px-2 py-1.5 text-xs text-zinc-200 tabular-nums focus:border-amber-400/60 focus:outline-none"
              >
                {PLAYBACK_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}×
                  </option>
                ))}
              </select>
            </>
          )}

          {scope === 'scene' ? (
            <span className="inline-flex items-center gap-1 text-amber-200 tabular-nums">
              <Scissors className="h-3.5 w-3.5 text-amber-400" />
              {formatSecondsToTimecode(clampedStartSec)}–
              {formatSecondsToTimecode(clampedEndSec)}
            </span>
          ) : (
            <span className="hidden text-zinc-500 xl:inline">
              Espacio: play · J/K/L: ±5 s · I/O: acotar escena
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 ml-auto">
          {onRangeChange && (
            <button
              type="button"
              onClick={handleQuickClipAroundPlayhead}
              title="Acota automáticamente ±5 segundos alrededor del instante actual"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-zinc-200 hover:bg-white/10 transition-colors"
            >
              <Crosshair className="h-3.5 w-3.5 text-amber-400" />
              <span>Acotar ±5s aquí</span>
            </button>
          )}

          {scope === 'scene' && video.localObjectUrl && (
            <>
              <button
                type="button"
                aria-pressed={loopSelection}
                onClick={() => setLoopSelection((l) => !l)}
                title="Repetir en bucle el fragmento seleccionado"
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 transition-colors ${
                  loopSelection
                    ? 'bg-amber-400/15 text-amber-200 ring-1 ring-inset ring-amber-400/40'
                    : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                <Repeat className="h-3.5 w-3.5" />
                <span>Bucle</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePreviewSelection()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400/15 px-2.5 py-1.5 font-medium text-amber-200 hover:bg-amber-400/25 transition-colors"
              >
                {previewing ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                <span>{previewing ? 'Pausar' : 'Ver selección'}</span>
              </button>
            </>
          )}
        </div>

        {playbackError && (
          <p role="alert" className="w-full text-rose-300">
            {playbackError}
          </p>
        )}
      </div>
    </section>
  );
}
