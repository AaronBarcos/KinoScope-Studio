'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Download,
  Film,
  Loader2,
  Music2,
  Play,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useMontage, labels } from '@/hooks/use-montage';
import { kinds, type Edit } from '@/lib/montage';
import { formatFriendlyDuration } from '@/lib/video-utils';

export { MontageProvider } from '@/hooks/use-montage';
const action =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-40';
const primary =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-sm text-zinc-950 font-semibold hover:bg-amber-300 disabled:opacity-40';
const input =
  'min-w-0 rounded-lg bg-black/20 text-zinc-100 border border-white/10 px-2.5 py-2 text-sm focus:border-amber-400';
const selected =
  'inline-flex gap-2 items-center px-3 py-2 text-xs text-amber-200 bg-amber-400/15 rounded-xl';
const time = (s: number) => formatFriendlyDuration(Math.round(s));

export function MontageMonitor({ children }: { children: React.ReactNode }) {
  const { preview, show, setShow, monitor, visible, duration, info, segments } = useMontage();
  const player = React.useRef<HTMLVideoElement>(null);
  const viewing = !!preview && show && visible;
  return (
    <div ref={monitor} className="scroll-mt-24">
      {visible && preview && (
        <div className="mb-2 flex items-center gap-2 rounded-2xl bg-[#13151b] p-2">
          <button
            className={!viewing ? selected : action}
            aria-pressed={!viewing}
            onClick={() => setShow(false)}
          >
            Original · {time(info?.duration || 0)}
          </button>
          <ArrowRightLeft className="size-4 text-zinc-500" />
          <button
            className={viewing ? selected : action}
            aria-pressed={viewing}
            onClick={() => setShow(true)}
          >
            Propuesta · {time(duration)}
          </button>
        </div>
      )}
      {viewing ? (
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#13151b]">
          <video
            ref={player}
            aria-label="Vista previa del montaje"
            className="aspect-video w-full bg-black"
            controls
            playsInline
            src={preview.url}
          />
          <div className="p-3">
            <p className="mb-2 text-xs text-zinc-400">
              Orden del montaje · Pulsa un tramo para revisar la unión
            </p>
            <div className="flex flex-wrap gap-1">
              {segments.map((part, i) => (
                <button
                  key={part.at}
                  className="flex-auto rounded-lg bg-amber-400/10 px-2 py-2 text-xs text-amber-100 hover:bg-amber-400/25"
                  onClick={() => {
                    if (!player.current) return;
                    player.current.currentTime = Math.max(0, part.at - 0.75);
                    void player.current.play().catch(() => undefined);
                  }}
                >
                  {i + 1} · {Number(part.from.toFixed(2))}–{Number(part.until.toFixed(2))} s
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        children
      )}
    </div>
  );
}

function AudioPreview({ asset }: { asset: Blob }) {
  const audio = React.useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const next = URL.createObjectURL(asset);
    if (audio.current) audio.current.src = next;
    return () => URL.revokeObjectURL(next);
  }, [asset]);
  return <audio aria-label="Escuchar pista" ref={audio} controls className="w-full h-9" />;
}

function Track({ edit, index }: { edit: Edit; index: number }) {
  const { change, generate } = useMontage();
  const speech = edit.kind === 'voice';
  return (
    <div className="space-y-3 border-t border-white/10 pt-3">
      <label className="block text-xs text-zinc-300">
        {speech ? 'Guion de la locución' : 'Descripción musical'}
        <textarea
          className={input + ' mt-1 block w-full'}
          rows={2}
          maxLength={2000}
          placeholder={speech ? 'Escribe el texto para la voz…' : 'Piano íntimo, tempo lento…'}
          value={edit.prompt}
          onChange={(e) => change(index, { prompt: e.target.value })}
        />
      </label>
      {speech && (
        <div className="flex gap-2">
          <select
            aria-label="Voz"
            className={input + ' bg-zinc-900'}
            value={edit.voice || 'Kore'}
            onChange={(e) => change(index, { voice: e.target.value })}
          >
            {['Kore', 'Puck', 'Aoede', 'Charon'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <input
            className={input + ' flex-1'}
            aria-label="Estilo de voz"
            placeholder="Tono y ritmo"
            maxLength={200}
            value={edit.style || ''}
            onChange={(e) => change(index, { style: e.target.value })}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={action}
          disabled={!edit.prompt.trim() || edit.end <= edit.start}
          onClick={() => generate(index)}
        >
          <Sparkles className="size-4 text-amber-300" />
          {edit.asset ? 'Regenerar' : 'Generar'} con IA
        </button>
        <label
          className={
            action + ' cursor-pointer focus-within:ring-2 focus-within:ring-amber-400'
          }
        >
          <Music2 className="size-4" />
          Importar audio
          <input
            type="file"
            className="sr-only"
            accept="audio/*"
            aria-label={'Importar ' + labels[edit.kind]}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) change(index, { asset: file, assetName: file.name });
              e.target.value = '';
            }}
          />
        </label>
      </div>
      <p className="text-xs text-zinc-400">
        La generación consume cuota. Se usará la pista desde su inicio hasta el fin del
        intervalo o del audio.
      </p>
      {edit.asset && (
        <>
          <div className="break-all text-xs text-emerald-300">{edit.assetName}</div>
          <AudioPreview asset={edit.asset} />
          <Volume
            title="Volumen de pista"
            value={edit.gain}
            onChange={(gain) => change(index, { gain })}
          />
        </>
      )}
    </div>
  );
}

function Volume({
  title,
  value,
  onChange,
}: {
  title: string;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="flex flex-wrap gap-2 items-center text-xs text-zinc-300">
      {title}
      <input
        type="range"
        min="0"
        max="1"
        step=".01"
        className="w-24 accent-amber-400"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-9 tabular-nums">{Math.round(value * 100)}%</span>
    </label>
  );
}

function Change({ edit, index }: { edit: Edit; index: number }) {
  const { change, update, draft, info } = useMontage();
  const audio = edit.kind === 'voice' || edit.kind === 'music';
  return (
    <article
      className={
        'min-w-0 space-y-3 rounded-2xl border p-4 ' +
        (edit.enabled
          ? 'border-amber-400/25 bg-amber-400/[0.035]'
          : 'border-white/10 bg-white/[0.02]')
      }
    >
      <div className="flex items-start gap-2">
        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="size-4 mt-1 shrink-0 accent-amber-400"
            checked={edit.enabled}
            onChange={(e) => change(index, { enabled: e.target.checked })}
          />
          <span className="min-w-0">
            <span className="block text-xs text-amber-200">{labels[edit.kind]}</span>
            <strong className="break-words font-medium text-zinc-100">{edit.title}</strong>
          </span>
        </label>
        <button
          className="p-1 text-zinc-500 hover:text-rose-300"
          aria-label={'Eliminar cambio ' + (index + 1)}
          onClick={() => update({ edits: draft.edits.filter((_, i) => i !== index) })}
        >
          <Trash2 className="size-4" />
        </button>
      </div>
      {edit.detail && (
        <p className="break-words text-xs leading-relaxed text-zinc-300">{edit.detail}</p>
      )}
      {edit.enabled && (
        <>
          <div className="flex flex-wrap gap-2">
            {(['start', 'end', 'to'] as const)
              .filter((key) => key !== 'to' || edit.kind === 'move')
              .map((key) => (
                <label key={key} className="min-w-20 flex-1 text-xs text-zinc-400">
                  {key === 'start' ? 'Inicio' : key === 'end' ? 'Fin' : 'Destino'} (s)
                  <input
                    type="number"
                    step=".01"
                    min="0"
                    max={info?.duration}
                    className={input + ' mt-1 block w-full tabular-nums'}
                    value={Number.isFinite(edit[key]) ? edit[key] : ''}
                    onChange={(e) => change(index, { [key]: e.target.valueAsNumber })}
                  />
                </label>
              ))}
          </div>
          {edit.kind === 'fade' && (
            <select
              aria-label="Tipo de fundido"
              className={input + ' w-full bg-zinc-900'}
              value={edit.fadeMode || 'through'}
              onChange={(e) => change(index, { fadeMode: e.target.value as Edit['fadeMode'] })}
            >
              <option value="through">Pasar por negro y volver</option>
              <option value="in">Entrada desde negro</option>
              <option value="out">Salida a negro</option>
            </select>
          )}
          {audio && <Track edit={edit} index={index} />}
        </>
      )}
    </article>
  );
}

export function MontagePanel() {
  const m = useMontage();
  const [text, setText] = useState('');
  const { video, info, preview, busy, draft, issue, panel } = m;
  return (
    <section
      ref={panel}
      aria-label="Revisión de montaje"
      className="space-y-4 rounded-3xl border border-white/10 bg-[#13151b] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold text-zinc-100">
            <Film className="size-4 text-amber-300" /> Montaje asistido
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            {info
              ? info.width +
                ' × ' +
                info.height +
                ' · ' +
                time(info.duration) +
                ' → ' +
                time(m.duration) +
                ' · ' +
                m.enabled +
                ' de ' +
                draft.edits.length +
                ' cambios activos'
              : video.localFile
                ? 'Comprobación de MP4 local'
                : 'Vincula el archivo original en el reproductor para empezar.'}
          </p>
        </div>
        {info && (
          <div className="flex flex-wrap items-center gap-3">
            <Volume
              title="Audio original"
              value={draft.volume}
              onChange={(volume) => {
                if (!busy) m.update({ volume });
              }}
            />
            {preview ? (
              <a
                href={preview.url}
                download={video.displayName.replace(/\.[^.]+$/, '') + '-montaje.mp4'}
                className={primary}
              >
                <Download className="size-4" />
                Descargar MP4
              </a>
            ) : (
              <button
                disabled={!!busy || !!issue || (!m.enabled && draft.volume === 1)}
                className={primary}
                onClick={m.render}
              >
                <Play className="size-4" />
                Crear vista previa
              </button>
            )}
          </div>
        )}
      </div>
      {busy && (
        <div
          role="status"
          className="flex items-center gap-3 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-100"
        >
          <Loader2 className="size-4 animate-spin" />
          <span className="flex-1">
            {busy}{' '}
            {busy.startsWith('Creando') &&
              Math.round(m.progress * 100) + ' % · Mantén abierta la pestaña.'}
          </span>
          {m.canCancel && (
            <button className={action} onClick={m.cancel}>
              Cancelar
            </button>
          )}
        </div>
      )}
      {(m.error || m.warning || issue) && (
        <div role="alert" className="text-sm text-rose-200">
          {[m.error, m.warning, issue].filter(Boolean).join(' ')}
        </div>
      )}
      {info && (
        <fieldset disabled={!!busy} className="min-w-0 space-y-4">
          {!m.expired ? (
            <div className="flex flex-wrap gap-2">
              <input
                aria-label="Instrucciones de montaje"
                className={input + ' flex-1 basis-64'}
                value={text}
                maxLength={4000}
                onChange={(e) => setText(e.target.value)}
                placeholder="Pide un montaje o un ajuste, por ejemplo, acorta la introducción…"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && text.trim()) m.propose(text);
                }}
              />
              <button
                className={action}
                disabled={!text.trim()}
                onClick={() => m.propose(text)}
              >
                <Sparkles className="size-4 text-amber-300" />
                Proponer con Gemini
              </button>
            </div>
          ) : (
            <p className="text-xs text-zinc-300">
              Renueva el vídeo para pedir sugerencias a Gemini. La edición local sigue
              disponible.
            </p>
          )}
          {draft.instruction && (
            <details className="text-xs text-zinc-400">
              <summary className="cursor-pointer">Última instrucción de montaje</summary>
              <p className="mt-2 whitespace-pre-wrap break-words">{draft.instruction}</p>
            </details>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Scissors className="size-4 text-zinc-400" />
            {kinds.map((k) => (
              <button
                key={k}
                className={action}
                disabled={draft.edits.length >= 30}
                onClick={() => m.add(k)}
              >
                <Plus className="size-3.5" />
                {labels[k]}
              </button>
            ))}
            <button className={action + ' ml-auto'} disabled={!m.canUndo} onClick={m.undo}>
              Deshacer
            </button>
          </div>
          <p className="text-xs leading-relaxed text-zinc-400">
            Tiempos en segundos del original. Activa los cambios que quieras conservar. La
            vista previa se genera en tu equipo y es el mismo MP4 que descargarás.
          </p>
          <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
            {draft.edits.map((e, i) => (
              <Change key={i + '-' + e.kind} edit={e} index={i} />
            ))}
          </div>
        </fieldset>
      )}
    </section>
  );
}
