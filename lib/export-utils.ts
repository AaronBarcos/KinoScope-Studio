import type {
  AnalysisQueryRecord,
  ProjectBrief,
  UploadedGeminiVideo,
  VideoSceneItem,
} from './video-utils.ts';
import { CUT_STAGE_LABELS, getFilmmakerRole } from './filmmaker-personas.ts';
import { formatFriendlyDuration, formatSecondsToTimecode } from './video-utils.ts';

export interface TimelineMarkerItem {
  seconds: number;
  endSeconds?: number;
  label: string;
  note: string;
  color: 'Amber' | 'Blue' | 'Rose';
  source: 'chat' | 'scene';
}

/**
 * Formats integer seconds as SMPTE timecode HH:MM:SS:FF (default 24 fps, 00:00:00:00 base).
 */
export function secondsToSmpte(
  totalSeconds: number,
  fps = 24,
  startHourOffset = 0
): string {
  const safeFps = Math.max(1, Math.round(fps));
  const clamped = Math.max(0, Number.isFinite(totalSeconds) ? totalSeconds : 0);
  const wholeSeconds = Math.floor(clamped);
  const frames = Math.min(
    safeFps - 1,
    Math.floor((clamped - wholeSeconds) * safeFps)
  );
  const hours = Math.floor(wholeSeconds / 3600) + startHourOffset;
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const seconds = wholeSeconds % 60;

  return [
    String(hours).padStart(2, '0'),
    String(minutes).padStart(2, '0'),
    String(seconds).padStart(2, '0'),
    String(frames).padStart(2, '0'),
  ].join(':');
}

function escapeCsvField(value: string): string {
  const clean = value.replace(/\r?\n/g, ' ').trim();
  if (/[",]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

/**
 * Extracts a short contextual snippet around a citation timestamp inside an answer.
 */
export function extractCitationSnippet(answer: string, label: string): string {
  if (!answer) return '';
  const lines = answer.split('\n').map((l) => l.trim()).filter(Boolean);
  const matchLine = lines.find((line) => line.includes(label));
  const raw = (matchLine || lines[0] || '')
    .replace(/^#{1,4}\s+/, '')
    .replace(/^[-*•]\s+/, '')
    .replace(/\*\*/g, '')
    .trim();
  return raw.length > 160 ? `${raw.slice(0, 157)}…` : raw;
}

/**
 * Collects unique markers from chat analyses and optional detected scenes.
 */
export function collectTimelineMarkers(
  analyses: AnalysisQueryRecord[],
  scenes: VideoSceneItem[] = []
): TimelineMarkerItem[] {
  const markers: TimelineMarkerItem[] = [];
  const seenChatSeconds = new Set<string>();

  for (const item of [...analyses].reverse()) {
    const roleLabel = getFilmmakerRole(item.roleId).shortLabel;
    for (const cit of item.citations || []) {
      const key = `${cit.seconds}-${roleLabel}`;
      if (seenChatSeconds.has(key)) continue;
      seenChatSeconds.add(key);
      markers.push({
        seconds: cit.seconds,
        label: `[${roleLabel}] ${cit.label}`,
        note: extractCitationSnippet(item.answer, cit.label) || item.prompt,
        color: 'Amber',
        source: 'chat',
      });
    }
  }

  for (const scene of scenes) {
    markers.push({
      seconds: scene.startSeconds,
      endSeconds: scene.endSeconds,
      label: `Escena ${scene.sceneNumber}: ${scene.title}`,
      note: scene.directorNote || scene.narrativeAction,
      color: 'Blue',
      source: 'scene',
    });
  }

  return markers.sort((a, b) => a.seconds - b.seconds);
}

/**
 * Generates a clean Markdown critique report ready to save, share, or print as PDF.
 */
export function buildCritiqueMarkdownReport(params: {
  video: Pick<UploadedGeminiVideo, 'displayName' | 'durationSeconds' | 'aspectRatio'>;
  brief?: ProjectBrief | null;
  chatTitle?: string;
  analyses: AnalysisQueryRecord[];
  scenes?: VideoSceneItem[];
}): string {
  const { video, brief, chatTitle, analyses, scenes = [] } = params;
  const lines: string[] = [];

  lines.push(`# Informe de crítica — ${video.displayName}`);
  lines.push('');
  lines.push(`- **Fecha**: ${new Date().toLocaleDateString('es-ES', { dateStyle: 'long' })}`);
  if (video.durationSeconds) {
    lines.push(`- **Duración**: ${formatFriendlyDuration(video.durationSeconds)} (${formatSecondsToTimecode(video.durationSeconds)})`);
  }
  if (video.aspectRatio) {
    lines.push(`- **Resolución**: ${video.aspectRatio}`);
  }
  if (chatTitle) {
    lines.push(`- **Sesión**: ${chatTitle}`);
  }

  if (brief && (brief.genre || brief.cutStage || brief.directorIntent)) {
    lines.push('');
    lines.push('## Ficha del proyecto');
    if (brief.genre) lines.push(`- **Género / tono**: ${brief.genre}`);
    if (brief.cutStage && CUT_STAGE_LABELS[brief.cutStage]) {
      lines.push(`- **Fase de montaje**: ${CUT_STAGE_LABELS[brief.cutStage]}`);
    }
    if (brief.directorIntent) {
      lines.push(`- **Intención de dirección**: ${brief.directorIntent}`);
    }
  }

  if (analyses.length > 0) {
    lines.push('');
    lines.push('## Notas de crítica y visión profesional');
    const chronological = [...analyses].reverse();
    chronological.forEach((item, index) => {
      const role = getFilmmakerRole(item.roleId);
      const scopeLabel =
        item.scope === 'scene' && item.startTimecode && item.endTimecode
          ? `Fragmento ${item.startTimecode}–${item.endTimecode}`
          : 'Cortometraje completo';
      lines.push('');
      lines.push(`### ${index + 1}. ${item.prompt}`);
      lines.push(`*Rol: ${role.label} · Ámbito: ${scopeLabel} · Modelo: ${item.model}*`);
      lines.push('');
      lines.push(item.answer.trim());
    });
  }

  if (scenes.length > 0) {
    lines.push('');
    lines.push('## Desglose de escenas');
    for (const sc of scenes) {
      lines.push('');
      lines.push(`### Escena ${sc.sceneNumber} (${sc.startTime} – ${sc.endTime}): ${sc.title}`);
      lines.push(`- **Acción**: ${sc.narrativeAction}`);
      if (sc.dramaticFunction) lines.push(`- **Función dramática**: ${sc.dramaticFunction}`);
      lines.push(`- **Plano y cámara**: ${sc.shotType} · ${sc.cameraMovement}`);
      lines.push(`- **Luz y color**: ${sc.lightingAndColor} (${sc.paletteHex.join(', ')})`);
      lines.push(`- **Sonido**: ${sc.soundDesign}`);
      if (sc.directorNote) lines.push(`- **Nota de dirección**: ${sc.directorNote}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

/**
 * Generates a DaVinci Resolve compatible CSV marker file.
 * Columns: Record In, Record Out, Color, Name, Notes
 */
export function buildDaVinciMarkersCsv(
  markers: TimelineMarkerItem[],
  fps = 24
): string {
  const header = ['Record In', 'Record Out', 'Color', 'Name', 'Notes'].join(',');
  const rows = markers.map((marker) => {
    const recIn = secondsToSmpte(marker.seconds, fps);
    const recOut = secondsToSmpte(
      marker.endSeconds && marker.endSeconds > marker.seconds
        ? marker.endSeconds
        : marker.seconds + 1,
      fps
    );
    const resolveColor = marker.color === 'Blue' ? 'Blue' : 'Yellow';
    return [
      escapeCsvField(recIn),
      escapeCsvField(recOut),
      escapeCsvField(resolveColor),
      escapeCsvField(marker.label),
      escapeCsvField(marker.note),
    ].join(',');
  });
  return [header, ...rows].join('\n');
}

/**
 * Generates a CMX 3600 EDL file with timeline markers (* LOC:) compatible with DaVinci Resolve and Premiere Pro.
 */
export function buildEdlMarkers(
  title: string,
  markers: TimelineMarkerItem[],
  fps = 24
): string {
  const safeTitle = title
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .trim()
    .slice(0, 48) || 'KINOSCOPE_NOTES';

  const lines: string[] = [
    `TITLE: ${safeTitle}`,
    'FCM: NON-DROP FRAME',
    '',
  ];

  markers.forEach((marker, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    const tcIn = secondsToSmpte(marker.seconds, fps);
    const tcOut = secondsToSmpte(
      marker.endSeconds && marker.endSeconds > marker.seconds
        ? marker.endSeconds
        : marker.seconds + 1,
      fps
    );
    const edlColor = marker.color === 'Blue' ? 'RESOLVE_COLOR_BLUE' : 'RESOLVE_COLOR_YELLOW';
    const cleanNote = `${marker.label} - ${marker.note}`
      .replace(/\r?\n/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);

    lines.push(`${num}  001      V     C        ${tcIn} ${tcOut} ${tcIn} ${tcOut}`);
    lines.push(`* LOC: ${tcIn} ${edlColor} ${cleanNote}`);
    lines.push('');
  });

  return lines.join('\n');
}

export function triggerFileDownload(
  filename: string,
  content: string,
  mimeType: string
): void {
  if (typeof window === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
