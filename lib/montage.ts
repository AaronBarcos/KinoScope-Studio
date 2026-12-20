export const kinds = ['remove', 'move', 'fade', 'music', 'voice'] as const;
export type Kind = (typeof kinds)[number];
export type Decision = {
  kind: Kind;
  start: number;
  end: number;
  to: number;
  title: string;
  detail: string;
  prompt: string;
  fadeMode?: 'through' | 'in' | 'out';
};
export type Edit = Decision & {
  enabled: boolean;
  gain: number;
  asset?: Blob;
  assetId?: string;
  assetName?: string;
  voice?: string;
  style?: string;
};
export type Segment = { from: number; until: number; at: number };
export type Cue = { at: number; length: number; gain: number; asset: Blob };
export type Timeline = {
  segments: Segment[];
  fades: { at: number; length: number; mode?: Edit['fadeMode'] }[];
  cues: Cue[];
  duration: number;
};

export function checkDecision(x: Decision, duration: number) {
  if (
    !x ||
    !kinds.includes(x.kind) ||
    ![x.start, x.end, x.to, duration].every(Number.isFinite) ||
    x.start < 0 ||
    x.end > duration ||
    x.end <= x.start ||
    (x.fadeMode !== undefined && !['through', 'in', 'out'].includes(x.fadeMode)) ||
    ![x.title, x.detail, x.prompt].every((t) => typeof t === 'string' && t.length <= 2000)
  ) {
    throw new Error(
      'Revisa los tiempos. Cada intervalo debe estar dentro del original y terminar después del inicio.'
    );
  }
  if (
    x.kind === 'move' &&
    (x.to < 0 || x.to > duration || (x.to >= x.start && x.to <= x.end))
  ) {
    throw new Error('Elige un destino fuera del fragmento que quieres mover.');
  }
}

export function asEdit(x: Decision): Edit {
  return {
    kind: x.kind,
    start: x.start,
    end: x.end,
    to: x.to,
    title: x.title,
    detail: x.detail,
    prompt: x.prompt,
    fadeMode: x.fadeMode,
    enabled: true,
    gain: x.kind === 'music' ? 0.25 : 0.85,
  };
}

// All edit addresses are seconds on the unmodified source, even after reordering.
export function compileMontage(
  edits: Edit[],
  duration: number,
  requireAudio = true
): Timeline {
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error('Falta la duración del original.');
  const active = edits.filter((e) => e.enabled);
  const cuts = active
    .filter((e) => e.kind === 'move' || e.kind === 'remove')
    .sort((a, b) => a.start - b.start);
  const points = new Set([0, duration]);
  for (const e of active) checkDecision(e, duration);
  for (const [i, e] of cuts.entries()) {
    if (i && cuts[i - 1].end > e.start)
      throw new Error('Hay dos cortes superpuestos. Ajusta los tiempos o desactiva uno.');
    points.add(e.start);
    points.add(e.end);
    if (e.kind === 'move') {
      if (cuts.some((c) => c.start < e.to && e.to < c.end)) {
        throw new Error(
          'El destino está dentro de otro corte. Selecciona un punto del original que se conserve.'
        );
      }
      points.add(e.to);
    }
  }
  const segments: Segment[] = [];
  let length = 0;
  function append(from: number, until: number) {
    segments.push({ from, until, at: length });
    length += until - from;
  }
  const sorted = Array.from(points).sort((a, b) => a - b);
  for (const [i, from] of sorted.entries()) {
    for (const c of cuts) if (c.kind === 'move' && c.to === from) append(c.start, c.end);
    if (i + 1 < sorted.length && !cuts.some((c) => c.start <= from && from < c.end))
      append(from, sorted[i + 1]);
  }
  if (length < 0.05) throw new Error('Debes conservar parte del vídeo.');
  const cues: Cue[] = [];
  const fades: Timeline['fades'] = [];
  for (const e of active) {
    if (e.kind === 'remove' || e.kind === 'move') continue;
    const segment = segments.find((c) => c.from <= e.start && e.start < c.until);
    if (!segment)
      throw new Error(
        '«' +
          e.title +
          '» empieza en un tramo eliminado. Desactiva el cambio o ajusta su inicio.'
      );
    const at = segment.at + (e.start - segment.from);
    const span = { at, length: Math.min(length - at, e.end - e.start) };
    if (e.kind === 'fade') fades.push({ ...span, mode: e.fadeMode });
    else if (e.asset) cues.push({ ...span, asset: e.asset, gain: e.gain });
    else if (requireAudio)
      throw new Error('Genera o importa el audio de «' + e.title + '» o desactiva esa pista.');
  }
  return { segments, cues, fades, duration: length };
}

export function fadeAt(timeline: Timeline, time: number) {
  let gain = 1;
  for (const f of timeline.fades) {
    if (time >= f.at && time < f.at + f.length) {
      const progress = (time - f.at) / f.length;
      gain = Math.min(
        gain,
        f.mode === 'in'
          ? progress
          : f.mode === 'out'
            ? 1 - progress
            : Math.abs(2 * progress - 1)
      );
    }
  }
  return gain;
}

export type SourceInfo = { duration: number; width: number; height: number; fps: number };
export type RenderRequest = {
  file: Blob;
  timeline?: Timeline;
  tempName?: string;
  volume: number;
};
export type RenderEvent =
  | { type: 'ready'; info: SourceInfo }
  | { type: 'progress'; fraction: number }
  | { type: 'complete'; file: Blob }
  | { type: 'error'; message: string };
