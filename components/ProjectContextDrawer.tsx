'use client';

import React, { useRef, useState } from 'react';
import {
  FileText,
  ChevronDown,
  ChevronUp,
  Upload,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type { ProjectBrief, VideoCutStage } from '@/lib/video-utils';
import { CUT_STAGE_LABELS } from '@/lib/filmmaker-personas';

interface ProjectContextDrawerProps {
  brief: ProjectBrief;
  onChange: (next: ProjectBrief) => void;
  disabled?: boolean;
}

const MAX_SCRIPT_BYTES = 4 * 1024 * 1024; // 4 MB limit for PDF/text script attachments

export function ProjectContextDrawer({
  brief,
  onChange,
  disabled = false,
}: ProjectContextDrawerProps) {
  const [expanded, setExpanded] = useState(false);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasContext = Boolean(
    brief.genre?.trim() ||
      brief.cutStage ||
      brief.directorIntent?.trim() ||
      brief.scriptFileName ||
      brief.scriptText?.trim()
  );

  const handleScriptUpload = async (file: File | null) => {
    setScriptError(null);
    if (!file) return;
    if (file.size > MAX_SCRIPT_BYTES) {
      setScriptError('El guion supera el límite de 4 MB.');
      return;
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const isPdf = file.type === 'application/pdf' || ext === 'pdf';

    try {
      if (isPdf) {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        const base64 = btoa(binary);
        onChange({
          ...brief,
          scriptFileName: file.name,
          scriptPdfBase64: base64,
          scriptPdfMimeType: 'application/pdf',
          scriptText: undefined,
        });
      } else {
        const text = await file.text();
        onChange({
          ...brief,
          scriptFileName: file.name,
          scriptText: text.slice(0, 25_000),
          scriptPdfBase64: undefined,
          scriptPdfMimeType: undefined,
        });
      }
    } catch {
      setScriptError('No se ha podido leer el archivo de guion.');
    }
  };

  const clearScript = () => {
    setScriptError(null);
    onChange({
      ...brief,
      scriptFileName: undefined,
      scriptText: undefined,
      scriptPdfBase64: undefined,
      scriptPdfMimeType: undefined,
    });
  };

  return (
    <section
      aria-label="Ficha de dirección y guion"
      className="rounded-2xl border border-white/10 bg-[#13151b]/90 overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.02] transition-colors"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <FileText className="h-4 w-4 text-amber-400 shrink-0" />
          <div className="min-w-0">
            <span className="text-xs font-semibold text-zinc-100">
              Ficha de dirección y guion
            </span>
            <span className="ml-2 text-xs text-zinc-400">
              {hasContext ? (
                <span className="text-emerald-300">
                  {[
                    brief.cutStage ? CUT_STAGE_LABELS[brief.cutStage] : null,
                    brief.genre?.trim() ? brief.genre.trim() : null,
                    brief.scriptFileName ? `Guion: ${brief.scriptFileName}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Intención configurada'}
                </span>
              ) : (
                'Opcional: indica qué buscas transmitir o adjunta el guion (PDF/TXT)'
              )}
            </span>
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="h-4 w-4 text-zinc-400 shrink-0" />
        ) : (
          <ChevronDown className="h-4 w-4 text-zinc-400 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="kino-fade-in border-t border-white/10 px-4 py-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="brief-cut-stage"
                className="block text-xs font-medium text-zinc-300"
              >
                Fase del montaje
              </label>
              <select
                id="brief-cut-stage"
                disabled={disabled}
                value={brief.cutStage || ''}
                onChange={(e) =>
                  onChange({
                    ...brief,
                    cutStage: (e.target.value || undefined) as
                      | VideoCutStage
                      | undefined,
                  })
                }
                className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-xs text-zinc-100 focus:border-amber-400/60 focus:outline-none"
              >
                <option value="">Sin especificar</option>
                {(Object.keys(CUT_STAGE_LABELS) as VideoCutStage[]).map((key) => (
                  <option key={key} value={key}>
                    {CUT_STAGE_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="brief-genre"
                className="block text-xs font-medium text-zinc-300"
              >
                Género y tono buscado
              </label>
              <input
                id="brief-genre"
                type="text"
                disabled={disabled}
                value={brief.genre || ''}
                onChange={(e) => onChange({ ...brief, genre: e.target.value })}
                placeholder="Ej. Drama psicológico intimista, ritmo pausado"
                className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400/60 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="brief-intent"
              className="block text-xs font-medium text-zinc-300"
            >
              Intención de dirección y dudas concretas
            </label>
            <textarea
              id="brief-intent"
              rows={2}
              disabled={disabled}
              value={brief.directorIntent || ''}
              onChange={(e) =>
                onChange({ ...brief, directorIntent: e.target.value })
              }
              placeholder="Ej. Quiero que el espectador dude de la protagonista hasta el minuto 04:20. Dudo si la escena del coche se alarga demasiado."
              className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400/60 focus:outline-none resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md,.fountain,application/pdf,text/plain"
                className="sr-only"
                onChange={(e) => {
                  void handleScriptUpload(e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={disabled}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 transition-colors disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5 text-amber-400" />
                <span>
                  {brief.scriptFileName
                    ? 'Cambiar guion'
                    : 'Adjuntar guion (PDF o TXT)'}
                </span>
              </button>

              {brief.scriptFileName && (
                <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span className="max-w-[200px] truncate">
                    {brief.scriptFileName}
                  </span>
                  {brief.scriptPdfBase64 && (
                    <span className="text-[11px] text-zinc-400">(sesión actual)</span>
                  )}
                  <button
                    type="button"
                    onClick={clearScript}
                    aria-label="Quitar guion"
                    className="rounded p-0.5 text-zinc-400 hover:text-rose-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              )}
            </div>

            {hasContext && (
              <button
                type="button"
                onClick={() => onChange({})}
                className="text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
              >
                Limpiar ficha
              </button>
            )}
          </div>

          {scriptError && (
            <p role="alert" className="flex items-center gap-1.5 text-xs text-rose-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{scriptError}</span>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
