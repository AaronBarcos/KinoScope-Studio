'use client';

import React, { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, Sparkles, X, Eye, Cpu, Layers } from 'lucide-react';
import {
  type AnalysisSettings,
  GEMINI_MODEL_OPTIONS,
  THINKING_LEVEL_OPTIONS,
  getGeminiModelMeta,
} from '@/lib/video-utils';
import {
  ANALYSIS_PRESETS,
  matchAnalysisPreset,
} from '@/lib/filmmaker-personas';

interface Props {
  settings: AnalysisSettings;
  onChange: (settings: AnalysisSettings) => void;
  disabled: boolean;
  sampledDuration: number;
  scope: 'full' | 'scene';
}

export function AnalysisSettingsPanel({
  settings,
  onChange,
  disabled,
  sampledDuration,
  scope,
}: Props) {
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const activePreset = matchAnalysisPreset(settings);
  const activeModel = getGeminiModelMeta(settings.model);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const handleModelChange = (nextModel: AnalysisSettings['model']) => {
    const meta = getGeminiModelMeta(nextModel);
    const nextThinking = meta.supportedThinkingLevels.includes(
      settings.thinkingLevel
    )
      ? settings.thinkingLevel
      : 'high';
    onChange({
      ...settings,
      model: nextModel,
      thinkingLevel: nextThinking,
    });
  };

  const estimatedFrames = Math.ceil(sampledDuration * settings.fps);

  return (
    <div
      ref={popoverRef}
      className="relative flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#13151b]/90 px-3.5 py-2.5"
    >
      {/* Connected filmmaker presets segmented bar */}
      <div
        role="group"
        aria-label="Modos rápidos de análisis"
        className="flex flex-wrap items-center gap-1"
      >
        <span className="mr-1.5 hidden items-center gap-1.5 text-xs font-medium text-zinc-400 sm:inline-flex">
          <Sparkles className="h-3.5 w-3.5 text-amber-400" />
          Modo
        </span>
        {ANALYSIS_PRESETS.map((preset) => {
          const selected = activePreset?.id === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              disabled={disabled}
              title={preset.description}
              aria-pressed={selected}
              onClick={() => onChange({ ...preset.settings })}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                selected
                  ? 'bg-amber-400/15 text-amber-200 ring-1 ring-inset ring-amber-400/50'
                  : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Compact summary + Advanced trigger */}
      <div className="flex items-center gap-2 ml-auto">
        <span className="hidden text-xs text-zinc-400 md:inline tabular-nums">
          {activeModel.shortLabel} ·{' '}
          {THINKING_LEVEL_OPTIONS.find((o) => o.value === settings.thinkingLevel)
            ?.shortLabel || 'Alto'}
          {settings.resolution === 'high' ? ' · HD' : ''}
          {settings.contentLayersMode === 'frames_only'
            ? ' · Solo imagen'
            : settings.contentLayersMode === 'audio_transcript'
              ? ' · Solo audio'
              : ''}
          {settings.fps !== 1 ? ` · ${settings.fps} FPS` : ''}
        </span>

        <button
          type="button"
          disabled={disabled}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
            open || !activePreset
              ? 'border-amber-400/50 bg-amber-400/10 text-amber-200'
              : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>Ajustes</span>
        </button>
      </div>

      {/* Expandable Advanced Popover */}
      {open && (
        <div
          role="dialog"
          aria-label="Ajustes avanzados de Gemini 4"
          className="kino-fade-in absolute right-0 top-full z-40 mt-2 w-[min(92vw,540px)] rounded-2xl border border-white/15 bg-[#151821] p-5 shadow-2xl space-y-5"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Ajustes del motor Gemini 4
              </h3>
              <p className="text-xs text-zinc-400">
                Se aplican a las próximas preguntas y se guardan en este navegador.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Cerrar ajustes"
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Model selector */}
          <fieldset disabled={disabled} className="space-y-2">
            <legend className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <Cpu className="h-3.5 w-3.5 text-amber-400" />
              Modelo Gemini 4
            </legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {GEMINI_MODEL_OPTIONS.map((model) => {
                const selected = settings.model === model.id;
                return (
                  <button
                    key={model.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleModelChange(model.id)}
                    className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                      selected
                        ? 'border-amber-400/60 bg-amber-400/10 text-amber-100'
                        : 'border-white/10 bg-white/[0.02] text-zinc-300 hover:bg-white/5'
                    }`}
                  >
                    <span className="block text-xs font-semibold">
                      {model.shortLabel}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-zinc-400">
                      {model.priceHint}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-zinc-400">{activeModel.description}</p>
          </fieldset>

          {/* Thinking level */}
          <fieldset disabled={disabled} className="space-y-2">
            <legend className="text-xs font-semibold text-zinc-200">
              Profundidad de razonamiento
            </legend>
            <div className="grid grid-cols-4 gap-1.5">
              {THINKING_LEVEL_OPTIONS.map((option) => {
                const supported = activeModel.supportedThinkingLevels.includes(
                  option.value
                );
                const selected = settings.thinkingLevel === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={!supported}
                    aria-pressed={selected}
                    title={
                      supported
                        ? option.description
                        : 'No disponible en Gemini 4 Carbon (usa Alto)'
                    }
                    onClick={() =>
                      onChange({ ...settings, thinkingLevel: option.value })
                    }
                    className={`rounded-xl border px-2.5 py-2 text-center text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
                      selected
                        ? 'border-amber-400/60 bg-amber-400/10 text-amber-200'
                        : 'border-white/10 bg-white/[0.02] text-zinc-300 hover:bg-white/5'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Resolution & Processing mode */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <Eye className="h-3.5 w-3.5 text-amber-400" />
                Detalle visual
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  aria-pressed={settings.resolution === 'low'}
                  onClick={() => onChange({ ...settings, resolution: 'low' })}
                  className={`rounded-xl border px-2.5 py-2 text-left text-xs transition-colors ${
                    settings.resolution === 'low'
                      ? 'border-amber-400/60 bg-amber-400/10 text-amber-200'
                      : 'border-white/10 bg-white/[0.02] text-zinc-300 hover:bg-white/5'
                  }`}
                >
                  <span className="block font-semibold">Estándar</span>
                  <span className="text-[11px] text-zinc-400">70 tok/frame</span>
                </button>
                <button
                  type="button"
                  aria-pressed={settings.resolution === 'high'}
                  onClick={() => onChange({ ...settings, resolution: 'high' })}
                  className={`rounded-xl border px-2.5 py-2 text-left text-xs transition-colors ${
                    settings.resolution === 'high'
                      ? 'border-amber-400/60 bg-amber-400/10 text-amber-200'
                      : 'border-white/10 bg-white/[0.02] text-zinc-300 hover:bg-white/5'
                  }`}
                >
                  <span className="block font-semibold">Alta def.</span>
                  <span className="text-[11px] text-zinc-400">280 tok/frame</span>
                </button>
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                Usa Alta def. para revisar enfoque, luz en pieles, colorimetría o expresiones en una escena.
              </p>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="processing-mode-select"
                className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200"
              >
                <Layers className="h-3.5 w-3.5 text-amber-400" />
                Lectura del vídeo
              </label>
              <select
                id="processing-mode-select"
                value={settings.processingMode}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    processingMode: e.target
                      .value as AnalysisSettings['processingMode'],
                  })
                }
                className="w-full rounded-xl border border-white/15 bg-[#0e1016] px-3 py-2 text-xs text-white focus:border-amber-400/60 focus:outline-none"
              >
                <option value="auto">Automático (Agéntico en cortos &ge; 5 min)</option>
                <option value="agentic">Inteligente / Agéntico (hasta -88 % tokens)</option>
                <option value="static">Estático (fotograma fijo por FPS)</option>
              </select>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                {scope === 'scene'
                  ? 'Al analizar un fragmento acotado se usa siempre modo estático con tus FPS.'
                  : 'El modo inteligente explora audio y planos bajo demanda en cortos largos.'}
              </p>
            </div>
          </div>

          {/* Content layers & FPS */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="content-layers-select"
                className="block text-xs font-semibold text-zinc-200"
              >
                Qué pistas escucha/ve
              </label>
              <select
                id="content-layers-select"
                value={settings.contentLayersMode}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    contentLayersMode: e.target
                      .value as AnalysisSettings['contentLayersMode'],
                  })
                }
                className="w-full rounded-xl border border-white/15 bg-[#0e1016] px-3 py-2 text-xs text-white focus:border-amber-400/60 focus:outline-none"
              >
                <option value="frames_audio">Imagen + Audio (completo)</option>
                <option value="frames_only">Solo imagen (montaje en mute)</option>
                <option value="audio_transcript">Solo audio y diálogos</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="analysis-fps"
                className="block text-xs font-semibold text-zinc-200"
              >
                Densidad de fotogramas (estático)
              </label>
              <select
                id="analysis-fps"
                value={settings.fps}
                onChange={(e) =>
                  onChange({ ...settings, fps: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-white/15 bg-[#0e1016] px-3 py-2 text-xs text-white focus:border-amber-400/60 focus:outline-none"
              >
                {[0.25, 0.5, 1, 2, 4, 5, 8, 12, 24].map((fps) => (
                  <option key={fps} value={fps}>
                    {fps.toLocaleString('es-ES')} FPS
                    {fps === 1 ? ' · estándar' : ''}
                  </option>
                ))}
              </select>
              {sampledDuration > 0 && (
                <p className="text-[11px] text-zinc-400 tabular-nums">
                  ≈ {estimatedFrames.toLocaleString('es-ES')} fotogramas en el tramo actual.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
