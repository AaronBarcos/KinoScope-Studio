'use client';

import React from 'react';
import {
  Play,
  MessageSquare,
  ListVideo,
  Sparkles,
  Loader2,
  Clapperboard,
} from 'lucide-react';
import { VideoSceneItem } from '@/lib/video-utils';

interface SceneBreakdownTableProps {
  scenes: VideoSceneItem[];
  onSeekToScene: (seconds: number, autoplay?: boolean) => void;
  onScopeToScene: (scene: VideoSceneItem) => void;
  currentTimeSec?: number;
  isGenerating?: boolean;
  isVideoExpired?: boolean;
  onGenerateBreakdown?: () => void;
}

export function SceneBreakdownTable({
  scenes,
  onSeekToScene,
  onScopeToScene,
  currentTimeSec = 0,
  isGenerating = false,
  isVideoExpired = false,
  onGenerateBreakdown,
}: SceneBreakdownTableProps) {
  if (scenes.length === 0) {
    return (
      <section
        aria-label="Desglose de escenas"
        className="rounded-2xl border border-white/10 bg-[#13151b] p-8 text-center space-y-3"
      >
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-400/10 border border-amber-400/20">
          <ListVideo className="h-5 w-5 text-amber-400" />
        </div>
        <h3 className="font-display text-lg font-semibold text-white">
          Aún no hay desglose de escenas
        </h3>
        <p className="mx-auto max-w-md text-sm text-zinc-400 leading-relaxed">
          Gemini 4 puede dividir tu cortometraje en escenas con su función dramática, paleta de color real y una nota de dirección por cada bloque.
        </p>
        {onGenerateBreakdown && !isVideoExpired && (
          <button
            type="button"
            disabled={isGenerating}
            onClick={onGenerateBreakdown}
            className="mt-2 inline-flex items-center gap-2 rounded-full bg-amber-400 px-5 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-amber-300 disabled:opacity-50 transition-colors"
          >
            {isGenerating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            <span>
              {isGenerating
                ? 'Analizando estructura del corto…'
                : 'Generar desglose de escenas'}
            </span>
          </button>
        )}
      </section>
    );
  }

  return (
    <section
      aria-label="Escenas del cortometraje"
      className="rounded-2xl border border-white/10 bg-[#13151b] p-5 shadow-xl space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListVideo className="w-4 h-4 text-amber-400" />
          <h3 className="font-display text-lg font-semibold text-white">
            Estructura y desglose ({scenes.length}{' '}
            {scenes.length === 1 ? 'escena' : 'escenas'})
          </h3>
        </div>
        <p className="text-xs text-zinc-400">
          Pulsa en una escena para verla o pedir crítica específica sobre ella
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {scenes.map((sc) => {
          const isActive =
            currentTimeSec >= sc.startSeconds && currentTimeSec < sc.endSeconds;
          return (
            <article
              key={sc.id}
              className={`rounded-2xl border p-4 transition-colors flex flex-col justify-between gap-3 ${
                isActive
                  ? 'border-amber-400/50 bg-amber-400/[0.06]'
                  : 'border-white/8 bg-white/[0.02] hover:border-white/15'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-300 tabular-nums">
                    Escena {sc.sceneNumber} · {sc.startTime}–{sc.endTime}
                  </span>

                  {/* Real color palette swatches */}
                  {sc.paletteHex && sc.paletteHex.length > 0 && (
                    <div
                      aria-label="Paleta cromática de la escena"
                      className="flex items-center gap-1"
                    >
                      {sc.paletteHex.map((hex, idx) => (
                        <span
                          key={`${sc.id}-swatch-${idx}`}
                          title={`Color dominante: ${hex}`}
                          style={{ backgroundColor: hex }}
                          className="h-3.5 w-3.5 rounded-full border border-white/25"
                        />
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <h4 className="text-sm font-semibold text-zinc-100">
                    {sc.title}
                  </h4>
                  {sc.dramaticFunction && (
                    <p className="text-xs font-medium text-sky-300/90">
                      {sc.dramaticFunction}
                    </p>
                  )}
                </div>

                <p className="text-xs text-zinc-300 leading-relaxed">
                  {sc.narrativeAction}
                </p>

                <div className="space-y-1 pt-1 text-xs text-zinc-400 leading-relaxed">
                  {(sc.shotType || sc.cameraMovement) && (
                    <p>
                      <span className="text-zinc-300 font-medium">Cámara:</span>{' '}
                      {[sc.shotType, sc.cameraMovement].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {(sc.lightingAndColor || sc.soundDesign) && (
                    <p>
                      <span className="text-zinc-300 font-medium">
                        Luz y sonido:
                      </span>{' '}
                      {[sc.lightingAndColor, sc.soundDesign]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>

                {sc.directorNote && (
                  <div className="mt-2 flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] px-3 py-2 text-xs text-amber-100/90 leading-relaxed">
                    <Clapperboard className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>{sc.directorNote}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/5">
                <button
                  type="button"
                  onClick={() => onSeekToScene(sc.startSeconds, true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 transition-colors"
                >
                  <Play className="w-3 h-3 text-amber-400" />
                  <span>Reproducir</span>
                </button>
                <button
                  type="button"
                  onClick={() => onScopeToScene(sc)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-400/15 hover:bg-amber-400/25 text-xs font-medium text-amber-200 transition-colors"
                >
                  <MessageSquare className="w-3 h-3" />
                  <span>Criticar esta escena</span>
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
