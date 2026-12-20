'use client';

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  asEdit,
  compileMontage,
  type Edit,
  type Kind,
  type RenderEvent,
  type RenderRequest,
  type Segment,
  type SourceInfo,
} from '@/lib/montage';
import {
  cleanupOldRenders,
  readDraft,
  removeTemp,
  saveDraft,
  type Draft,
} from '@/lib/montage-storage';
import { isVideoExpired, type UploadedGeminiVideo } from '@/lib/video-utils';

export const labels: Record<Kind, string> = {
  remove: 'Recortar',
  move: 'Mover',
  fade: 'Fundido a negro',
  music: 'Música',
  voice: 'Voz en off',
};

type Props = {
  video: UploadedGeminiVideo;
  visible: boolean;
  onOpen: () => void;
  seekNonce?: number;
};

function runWorker(
  job: RenderRequest,
  signal: AbortSignal,
  progress: (fraction: number) => void
) {
  return new Promise<SourceInfo | Blob>((resolve, reject) => {
    const worker = new Worker(new URL('../lib/montage.worker.ts', import.meta.url));
    function abort() {
      worker.terminate();
      reject(new Error('Cancelado'));
    }
    signal.addEventListener('abort', abort, { once: true });
    function finish() {
      worker.terminate();
      signal.removeEventListener('abort', abort);
    }
    worker.onmessage = ({ data }: MessageEvent<RenderEvent>) => {
      if (data.type === 'progress') {
        progress(data.fraction);
        return;
      }
      finish();
      if (data.type === 'error') reject(new Error(data.message));
      else resolve(data.type === 'ready' ? data.info : data.file);
    };
    worker.onerror = () => {
      finish();
      reject(new Error('No se pudo iniciar el motor de montaje local.'));
    };
    try {
      worker.postMessage(job);
    } catch (e) {
      finish();
      reject(e);
    }
  });
}

async function request(path: string, body: unknown, signal: AbortSignal) {
  const res = await fetch('/api/montage' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error || 'No se pudo completar la petición. Vuelve a intentarlo.');
  }
  return res;
}

function useSession({ video, onOpen, visible, seekNonce }: Props) {
  const [info, setInfo] = useState<SourceInfo>();
  const [draft, setDraft] = useState<Draft>({ edits: [], volume: 1, instruction: '' });
  const [history, setHistory] = useState<Draft[]>([]);
  const [busy, setBusy] = useState('Comprobando el original…');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [progress, setProgress] = useState(0);
  const [preview, setPreview] = useState<{ url: string; name: string }>();
  const [view, setView] = useState<{ nonce?: number }>();
  const show = !!view && view.nonce === seekNonce;
  const setShow = (on: boolean) => setView(on ? { nonce: seekNonce } : undefined);
  const control = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement>(null);
  const monitor = useRef<HTMLDivElement>(null);
  const file = video.localFile;
  const { edits, volume } = draft;
  const expired = isVideoExpired(video);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function init() {
      if (!file) return;
      void cleanupOldRenders();
      const saved = await readDraft(video.id).catch(() => undefined);
      if (signal.aborted) return;
      if (saved && (!saved.signature || saved.signature === video.sourceSignature))
        setDraft(saved);
      const result = await runWorker({ file, volume: 1 }, signal, () => {});
      if (!(result instanceof Blob) && !signal.aborted) setInfo(result);
    }
    void init()
      .catch((e) => {
        if (!signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!signal.aborted) setBusy('');
      });
    return () => {
      controller.abort();
      control.current?.abort();
    };
  }, [file, video.id, video.sourceSignature]);

  useEffect(
    () => () => {
      if (preview) {
        URL.revokeObjectURL(preview.url);
        void removeTemp(preview.name);
      }
    },
    [preview]
  );

  function update(patch: Partial<Draft>, remember = true) {
    const next = { ...draft, ...patch, signature: video.sourceSignature };
    if (remember) setHistory((old) => [...old.slice(-19), draft]);
    setError('');
    setDraft(next);
    setPreview(undefined);
    setShow(false);
    void saveDraft(video.id, next, draft).catch(() =>
      setWarning('No se pudo guardar el borrador local. Descarga el resultado antes de salir.')
    );
  }
  function undo() {
    if (!history.length || busy) return;
    update(history[history.length - 1], false);
    setHistory(history.slice(0, -1));
  }
  function change(index: number, patch: Partial<Edit>) {
    if (patch.asset) patch = { ...patch, assetId: crypto.randomUUID() };
    update({ edits: edits.map((e, i) => (i === index ? { ...e, ...patch } : e)) });
  }
  function add(kind: Kind) {
    if (!info) return;
    const d = info.duration;
    const audio = kind === 'voice' || kind === 'music';
    const start = segments[0]?.from ?? 0;
    const available = (segments[0]?.until ?? d) - start;
    const end =
      start +
      Math.min(
        available,
        audio ? 12 : kind === 'fade' ? 1 : Math.round(available * 200) / 1000 || available / 2
      );
    const edit = asEdit({
      kind,
      title: labels[kind],
      start,
      end,
      to: kind === 'move' ? d : 0,
      detail: '',
      prompt: '',
    });
    update({ edits: [...edits, edit] });
  }
  function cancel() {
    control.current?.abort();
    control.current = null;
    setBusy('');
  }
  async function task(label: string, fn: (signal: AbortSignal) => Promise<void>) {
    if (busy || control.current) return;
    const controller = new AbortController();
    control.current = controller;
    setBusy(label);
    setError('');
    setProgress(0);
    try {
      await fn(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : 'No se pudo terminar la operación.');
    } finally {
      if (control.current === controller) {
        control.current = null;
        setBusy('');
      }
    }
  }

  function propose(prompt: string) {
    onOpen();
    requestAnimationFrame(() =>
      panel.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    );
    if (!info || expired || !prompt.trim()) return;
    void task('Gemini está preparando el montaje…', async (signal) => {
      const current = edits
        .filter((e) => e.enabled)
        .map(({ kind, start, end, to, title, detail, prompt, fadeMode }) => ({
          kind,
          start,
          end,
          to,
          title,
          detail,
          prompt,
          fadeMode,
        }));
      const res = await request(
        '',
        { prompt, current, fileName: video.name, duration: info.duration },
        signal
      );
      const data = (await res.json()) as { edits: Edit[] };
      if (signal.aborted) return;
      const remaining = edits.filter((x) => x.enabled);
      const next = data.edits.map((e) => {
        const candidates = remaining.filter((x) => x.kind === e.kind && x.prompt === e.prompt);
        const match = candidates.find((x) => x.start === e.start) ?? candidates[0];
        if (!match) return e;
        remaining.splice(remaining.indexOf(match), 1);
        return { ...match, ...e, gain: match.gain };
      });
      compileMontage(next, info.duration, false);
      update({ edits: next, instruction: prompt });
    });
  }

  function generate(index: number) {
    const e = edits[index];
    const voice = e.voice || 'Kore',
      style = e.style || '';
    void task('Generando ' + labels[e.kind].toLowerCase() + '…', async (signal) => {
      const res = await request(
        '/audio',
        { kind: e.kind, prompt: e.prompt, voice, style, seconds: e.end - e.start },
        signal
      );
      const asset = await res.blob();
      if (!asset.size) throw new Error('La pista está vacía.');
      if (!signal.aborted)
        change(index, { asset, assetName: e.kind === 'music' ? 'Lyria' : 'Voz · ' + voice });
    });
  }
  const enabled = edits.filter((e) => e.enabled).length;
  let issue = '';
  let duration = info?.duration ?? 0;
  let segments: Segment[] = [];
  if (info) {
    try {
      const sequence = compileMontage(edits, info.duration, false);
      duration = sequence.duration;
      segments = sequence.segments;
      compileMontage(edits, info.duration);
    } catch (e) {
      issue = (e as Error).message;
    }
  }
  function render() {
    if (!file || !info) return;
    void task('Creando MP4 en este equipo…', async (signal) => {
      const timeline = compileMontage(edits, info.duration);
      const tempName = 'kino-montage-' + crypto.randomUUID() + '.mp4';
      try {
        const output = await runWorker(
          { file, timeline, tempName, volume },
          signal,
          setProgress
        );
        if (!(output instanceof Blob) || signal.aborted)
          throw new Error('No se pudo obtener el MP4.');
        setPreview({ name: tempName, url: URL.createObjectURL(output) });
        setShow(true);
        monitor.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (e) {
        void removeTemp(tempName);
        throw e;
      }
    });
  }
  return {
    video,
    visible,
    info,
    draft,
    expired,
    busy,
    error,
    warning,
    issue,
    show,
    setShow,
    preview,
    panel,
    monitor,
    progress,
    update,
    change,
    add,
    propose,
    generate,
    cancel,
    render,
    enabled,
    duration,
    segments,
    undo,
    canUndo: !!history.length,
    canCancel: !!info && !!busy,
  };
}

const Context = createContext<ReturnType<typeof useSession> | null>(null);
export function MontageProvider({
  children,
  ...props
}: Props & { children: React.ReactNode }) {
  const session = useSession(props);
  return <Context.Provider value={session}>{children}</Context.Provider>;
}
export function useMontage() {
  const value = useContext(Context);
  if (!value) throw new Error('Falta el proveedor de montaje.');
  return value;
}
