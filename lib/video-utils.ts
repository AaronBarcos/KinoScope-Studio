export const MAX_FILE_API_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB per-file limit for Gemini File API
export const GEMINI_UPLOAD_CHUNK_GRANULARITY_BYTES = 8 * 1024 * 1024; // 8 MiB required by Gemini File API resumable uploads
export const DEFAULT_CHUNK_SIZE_BYTES = 16 * 1024 * 1024; // 16 MiB = 2 × 8 MiB granularity for direct browser-to-Gemini uploads

export const SUPPORTED_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/mpeg',
  'video/mov',
  'video/quicktime',
  'video/avi',
  'video/x-msvideo',
  'video/x-flv',
  'video/mpg',
  'video/webm',
  'video/wmv',
  'video/3gpp',
] as const;

export type GeminiModelId =
  | 'gemini-4-hydrogen'
  | 'gemini-4-neon'
  | 'gemini-4-carbon';

export type SupportedThinkingLevel = 'low' | 'medium' | 'high' | 'xhigh';
export type VideoResolutionSetting = 'low' | 'high';
export type VideoProcessingMode = 'auto' | 'static' | 'agentic';
export type VideoContentLayersMode =
  | 'frames_audio'
  | 'frames_only'
  | 'audio_transcript';

export type VideoCutStage = 'rough' | 'fine' | 'color_sound' | 'final';

export interface GeminiModelMeta {
  id: GeminiModelId;
  label: string;
  shortLabel: string;
  description: string;
  priceHint: string;
  supportedThinkingLevels: readonly SupportedThinkingLevel[];
  defaultThinkingLevel: SupportedThinkingLevel;
}

export const GEMINI_MODEL_OPTIONS: readonly GeminiModelMeta[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'Hydrogen',
    description: 'Rápido y económico para consultas diarias y desglose de escenas.',
    priceHint: 'Rápido · $1.50 / 1M',
    supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh'],
    defaultThinkingLevel: 'high',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    shortLabel: 'Neon',
    description: 'Criterio cinematográfico de frontera con respuesta ágil.',
    priceHint: 'Equilibrado · $3.00 / 1M',
    supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh'],
    defaultThinkingLevel: 'high',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    shortLabel: 'Carbon',
    description: 'Máxima profundidad analítica para críticas complejas y corte final.',
    priceHint: 'Profundo · $4.00 / 1M',
    supportedThinkingLevels: ['low', 'medium', 'high'],
    defaultThinkingLevel: 'high',
  },
] as const;

export const THINKING_LEVEL_OPTIONS: Array<{
  value: SupportedThinkingLevel;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    value: 'low',
    label: 'Rápido',
    shortLabel: 'Bajo',
    description: 'Respuestas directas con mínima latencia.',
  },
  {
    value: 'medium',
    label: 'Equilibrado',
    shortLabel: 'Medio',
    description: 'Buen balance entre criterio y rapidez.',
  },
  {
    value: 'high',
    label: 'Profundo',
    shortLabel: 'Alto',
    description: 'Análisis detallado de ritmo, planos, luz y subtexto.',
  },
  {
    value: 'xhigh',
    label: 'Exhaustivo',
    shortLabel: 'Máximo',
    description: 'Razonamiento extendido (Hydrogen y Neon).',
  },
];

export interface AnalysisSettings {
  model: GeminiModelId;
  fps: number;
  thinkingLevel: SupportedThinkingLevel;
  resolution: VideoResolutionSetting;
  processingMode: VideoProcessingMode;
  contentLayersMode: VideoContentLayersMode;
}

export const DEFAULT_ANALYSIS_SETTINGS: AnalysisSettings = {
  model: 'gemini-4-neon',
  fps: 1,
  thinkingLevel: 'high',
  resolution: 'low',
  processingMode: 'auto',
  contentLayersMode: 'frames_audio',
};

export interface ProjectBrief {
  genre?: string;
  cutStage?: VideoCutStage;
  directorIntent?: string;
  scriptFileName?: string;
  scriptText?: string;
  scriptPdfBase64?: string;
  scriptPdfMimeType?: string;
}

export interface VideoSceneItem {
  id: string;
  sceneNumber: number;
  title: string;
  startTime: string; // MM:SS
  endTime: string; // MM:SS
  startSeconds: number;
  endSeconds: number;
  shotType: string;
  cameraMovement: string;
  lightingAndColor: string;
  narrativeAction: string;
  soundDesign: string;
  dramaticFunction?: string;
  directorNote?: string;
  paletteHex: [string, string, string];
}

export interface UploadedGeminiVideo {
  id: string;
  name: string; // Gemini File API resource name e.g. "files/abc123xyz"
  displayName: string;
  uri: string;
  mimeType: string;
  sizeBytes: number;
  /** EXPIRED = the Gemini File API deleted it (48 h TTL). Chats are kept locally. */
  state: 'PROCESSING' | 'ACTIVE' | 'FAILED' | 'EXPIRED';
  durationSeconds?: number;
  aspectRatio?: string;
  /** Session-only blob URL of the user's local file, used just for on-screen playback. */
  localObjectUrl?: string;
  /** Browser-only handle to the original. Never serialize or send for montage. */
  localFile?: File;
  sourceSignature?: string;
  expirationTime?: string;
  createdAt: string;
}

export interface AnalysisUsageStats {
  totalInputTokens?: number;
  totalCachedTokens?: number;
  totalOutputTokens?: number;
  totalThoughtTokens?: number;
  totalToolUseTokens?: number;
  totalTokens?: number;
}

export interface TimestampCitation {
  label: string;
  seconds: number;
  endSeconds?: number;
  endLabel?: string;
}

export interface AnalysisQueryRecord {
  id: string;
  chatId: string;
  videoId: string;
  videoTitle: string;
  scope: 'full' | 'scene';
  startTimecode?: string;
  endTimecode?: string;
  startOffset?: string;
  endOffset?: string;
  fps: number;
  thinkingLevel: SupportedThinkingLevel;
  resolution?: VideoResolutionSetting;
  processingMode?: VideoProcessingMode;
  contentLayersMode?: VideoContentLayersMode;
  roleId?: string;
  comparedVideoTitle?: string;
  prompt: string;
  answer: string;
  thoughtSummary?: string;
  model: string;
  interactionId?: string;
  usage?: AnalysisUsageStats;
  createdAt: string;
  citations: TimestampCitation[];
}

export interface VideoChat {
  id: string;
  videoId: string;
  title: string;
  roleId?: string;
  lastInteractionId?: string;
  lastVideoContextKey?: string;
  createdAt: string;
}

export interface VideoChatState {
  chats: VideoChat[];
  analyses: AnalysisQueryRecord[];
}

export function getGeminiModelMeta(modelId?: string): GeminiModelMeta {
  return (
    GEMINI_MODEL_OPTIONS.find((m) => m.id === modelId) ||
    GEMINI_MODEL_OPTIONS[1] // gemini-4-neon
  );
}

/**
 * Normalizes legacy or current Gemini model names.
 * Replaces deprecated `gemini-4-argon` with `gemini-4-neon`.
 */
export function normalizeGeminiModelId(input?: unknown): {
  valid: boolean;
  model: GeminiModelId;
  error?: string;
} {
  if (input === undefined || input === null || input === '') {
    return { valid: true, model: DEFAULT_ANALYSIS_SETTINGS.model };
  }
  if (typeof input !== 'string') {
    return {
      valid: false,
      model: DEFAULT_ANALYSIS_SETTINGS.model,
      error: 'Modelo no válido. Elige gemini-4-hydrogen, gemini-4-neon o gemini-4-carbon.',
    };
  }
  const normalized = input.trim().toLowerCase();
  if (normalized === 'gemini-4-argon') {
    return { valid: true, model: 'gemini-4-neon' };
  }
  if (
    normalized === 'gemini-4-hydrogen' ||
    normalized === 'gemini-4-neon' ||
    normalized === 'gemini-4-carbon'
  ) {
    return { valid: true, model: normalized };
  }
  return {
    valid: false,
    model: DEFAULT_ANALYSIS_SETTINGS.model,
    error: `Modelo no soportado: ${input}. Usa gemini-4-hydrogen, gemini-4-neon o gemini-4-carbon.`,
  };
}

export function validateThinkingLevelForModel(
  input: unknown,
  model: GeminiModelId = DEFAULT_ANALYSIS_SETTINGS.model
): {
  valid: boolean;
  level: SupportedThinkingLevel;
  error?: string;
} {
  const modelMeta = getGeminiModelMeta(model);
  if (input === undefined || input === null || input === '') {
    return { valid: true, level: modelMeta.defaultThinkingLevel };
  }
  if (typeof input !== 'string') {
    return {
      valid: false,
      level: modelMeta.defaultThinkingLevel,
      error: 'Selecciona un nivel de razonamiento válido (low, medium, high o xhigh).',
    };
  }
  const lower = input.trim().toLowerCase();
  if (lower === 'minimal') {
    return {
      valid: false,
      level: modelMeta.defaultThinkingLevel,
      error: `El nivel "minimal" no está soportado en ${model}. Usa low, medium o high.`,
    };
  }
  if (lower === 'low' || lower === 'medium' || lower === 'high' || lower === 'xhigh') {
    if (!modelMeta.supportedThinkingLevels.includes(lower)) {
      return {
        valid: true,
        level: 'high',
      };
    }
    return { valid: true, level: lower };
  }
  return {
    valid: false,
    level: modelMeta.defaultThinkingLevel,
    error: 'Nivel de razonamiento no válido. Usa low, medium, high o xhigh.',
  };
}

/** Shared by API routes and persisted browser preferences. */
export function validateAnalysisSettings(input: {
  model?: unknown;
  fps?: unknown;
  thinkingLevel?: unknown;
  resolution?: unknown;
  processingMode?: unknown;
  contentLayersMode?: unknown;
}): { valid: true; settings: AnalysisSettings } | { valid: false; error: string } {
  const modelCheck = normalizeGeminiModelId(input.model);
  if (!modelCheck.valid) return { valid: false, error: modelCheck.error! };

  const fps = input.fps === undefined ? DEFAULT_ANALYSIS_SETTINGS.fps : input.fps;
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0 || fps > 24) {
    return {
      valid: false,
      error: 'Los FPS deben ser un número mayor que 0 y menor o igual que 24.',
    };
  }

  const thinking = validateThinkingLevelForModel(input.thinkingLevel, modelCheck.model);
  if (!thinking.valid) return { valid: false, error: thinking.error! };

  const rawRes = input.resolution === undefined ? DEFAULT_ANALYSIS_SETTINGS.resolution : input.resolution;
  if (rawRes !== 'low' && rawRes !== 'high') {
    return { valid: false, error: 'Resolución visual no válida. Elige low o high.' };
  }

  const rawProc =
    input.processingMode === undefined
      ? DEFAULT_ANALYSIS_SETTINGS.processingMode
      : input.processingMode;
  if (rawProc !== 'auto' && rawProc !== 'static' && rawProc !== 'agentic') {
    return { valid: false, error: 'Modo de lectura no válido. Elige auto, static o agentic.' };
  }

  const rawLayers =
    input.contentLayersMode === undefined
      ? DEFAULT_ANALYSIS_SETTINGS.contentLayersMode
      : input.contentLayersMode;
  if (
    rawLayers !== 'frames_audio' &&
    rawLayers !== 'frames_only' &&
    rawLayers !== 'audio_transcript'
  ) {
    return { valid: false, error: 'Capas de análisis no válidas.' };
  }

  return {
    valid: true,
    settings: {
      model: modelCheck.model,
      fps,
      thinkingLevel: thinking.level,
      resolution: rawRes,
      processingMode: rawProc,
      contentLayersMode: rawLayers,
    },
  };
}

/**
 * Returns true when the File API copy of the video is gone or past its expiration time.
 */
export function isVideoExpired(
  video: Pick<UploadedGeminiVideo, 'state' | 'expirationTime'>,
  now: number = Date.now()
): boolean {
  if (video.state === 'EXPIRED') return true;
  if (!video.expirationTime) return false;
  const exp = new Date(video.expirationTime).getTime();
  return Number.isFinite(exp) && exp <= now;
}

/**
 * Human friendly remaining time until the File API deletes the video (e.g. "47 h", "35 min").
 */
export function formatTimeRemaining(
  expirationTime?: string,
  now: number = Date.now()
): string | null {
  if (!expirationTime) return null;
  const exp = new Date(expirationTime).getTime();
  if (!Number.isFinite(exp)) return null;
  const diffMs = exp - now;
  if (diffMs <= 0) return null;
  const hours = Math.floor(diffMs / 3_600_000);
  if (hours >= 1) return `${hours} h`;
  const minutes = Math.max(1, Math.floor(diffMs / 60_000));
  return `${minutes} min`;
}

/**
 * Formats seconds as a friendly duration ("1 min 25 s", "45 s", "1 h 02 min").
 */
export function formatFriendlyDuration(totalSeconds?: number): string {
  if (!totalSeconds || !Number.isFinite(totalSeconds) || totalSeconds <= 0) return '';
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  if (m > 0) return sec > 0 ? `${m} min ${sec} s` : `${m} min`;
  return `${sec} s`;
}

/**
 * Parses a timecode string ("MM:SS", "HH:MM:SS", or "45s") into total integer seconds.
 * Returns null if the format is invalid or negative.
 */
export function parseTimecodeToSeconds(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (/^\d+(\.\d+)?s$/i.test(trimmed)) {
    const val = Math.floor(parseFloat(trimmed.slice(0, -1)));
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  if (/^\d+$/.test(trimmed)) {
    const val = parseInt(trimmed, 10);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) return null;

  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
  }

  if (parts.length === 2) {
    const minutes = parseInt(parts[0], 10);
    const seconds = parseInt(parts[1], 10);
    if (seconds >= 60) return null;
    return minutes * 60 + seconds;
  }

  const hours = parseInt(parts[0], 10);
  const minutes = parseInt(parts[1], 10);
  const seconds = parseInt(parts[2], 10);
  if (minutes >= 60 || seconds >= 60) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * Formats seconds into "MM:SS" or "HH:MM:SS"
 */
export function formatSecondsToTimecode(totalSeconds: number, forceHours = false): string {
  const clamped = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  if (hours > 0 || forceHours) {
    const hh = String(hours).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Converts a timecode ("01:25") or number of seconds (85) into Gemini's Duration string ("85s").
 */
export function toGeminiOffsetString(tcOrSeconds: string | number | undefined): string | undefined {
  if (tcOrSeconds === undefined || tcOrSeconds === null || tcOrSeconds === '') {
    return undefined;
  }
  if (typeof tcOrSeconds === 'number') {
    if (!Number.isFinite(tcOrSeconds) || tcOrSeconds < 0) return undefined;
    return `${Math.floor(tcOrSeconds)}s`;
  }
  const sec = parseTimecodeToSeconds(tcOrSeconds);
  if (sec === null) return undefined;
  return `${sec}s`;
}

/**
 * Validates a scene start and end timecode range.
 */
export function validateSceneRange(
  startTc: string,
  endTc: string,
  maxDurationSec?: number
): {
  valid: boolean;
  error?: string;
  startSec?: number;
  endSec?: number;
  startOffset?: string;
  endOffset?: string;
} {
  const startSec = parseTimecodeToSeconds(startTc);
  if (startSec === null) {
    return {
      valid: false,
      error: 'El tiempo de inicio debe tener formato MM:SS o HH:MM:SS válido (ej. 00:15).',
    };
  }

  const endSec = parseTimecodeToSeconds(endTc);
  if (endSec === null) {
    return {
      valid: false,
      error: 'El tiempo de fin debe tener formato MM:SS o HH:MM:SS válido (ej. 01:30).',
    };
  }

  if (endSec <= startSec) {
    return {
      valid: false,
      error: 'El código de tiempo final debe ser posterior al tiempo de inicio.',
    };
  }

  if (maxDurationSec !== undefined && maxDurationSec > 0 && endSec > Math.ceil(maxDurationSec)) {
    return {
      valid: false,
      error: `El intervalo supera la duración total del vídeo (${formatSecondsToTimecode(maxDurationSec)}).`,
    };
  }

  return {
    valid: true,
    startSec,
    endSec,
    startOffset: `${startSec}s`,
    endOffset: `${endSec}s`,
  };
}

/**
 * Extracts video duration in seconds from Gemini File API videoMetadata object.
 */
export function parseGeminiVideoDuration(
  videoMetadata?: Record<string, unknown> | null
): number | undefined {
  if (!videoMetadata || typeof videoMetadata !== 'object') return undefined;
  const raw =
    videoMetadata.videoDuration ??
    videoMetadata.duration ??
    videoMetadata.durationSeconds;

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.max(1, Math.round(raw));
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+(\.\d+)?s$/i.test(trimmed)) {
      const parsed = parseFloat(trimmed.slice(0, -1));
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.max(1, Math.round(parsed));
      }
    }
    const tcSec = parseTimecodeToSeconds(trimmed);
    if (tcSec !== null && tcSec > 0) {
      return tcSec;
    }
  }

  return undefined;
}

/**
 * Normalizes and clamps a scene [startSec, endSec] interval within [0, maxDurationSec]
 * so that 0 <= startSec < endSec <= maxDurationSec is always guaranteed without errors.
 */
export function normalizeSceneRange(
  startSec: number,
  endSec: number,
  maxDurationSec?: number,
  changedHandle?: 'start' | 'end'
): {
  startSec: number;
  endSec: number;
  startTimecode: string;
  endTimecode: string;
} {
  const safeMax = Math.max(
    1,
    Math.floor(
      typeof maxDurationSec === 'number' &&
        Number.isFinite(maxDurationSec) &&
        maxDurationSec > 0
        ? maxDurationSec
        : 60
    )
  );

  let s = Number.isFinite(startSec) ? Math.floor(startSec) : 0;
  let e = Number.isFinite(endSec) ? Math.floor(endSec) : safeMax;

  if (changedHandle === 'start') {
    s = Math.max(0, Math.min(safeMax - 1, s));
    e = Math.max(1, Math.min(safeMax, e));
    if (e <= s) {
      e = Math.min(safeMax, s + 1);
    }
  } else if (changedHandle === 'end') {
    e = Math.max(1, Math.min(safeMax, e));
    s = Math.max(0, Math.min(safeMax - 1, s));
    if (s >= e) {
      s = Math.max(0, e - 1);
    }
  } else {
    if (s < 0 || s >= safeMax) {
      s = 0;
    }
    if (e <= s || e > safeMax) {
      e = safeMax;
    }
  }

  return {
    startSec: s,
    endSec: e,
    startTimecode: formatSecondsToTimecode(s),
    endTimecode: formatSecondsToTimecode(e),
  };
}

/**
 * Validates a video file against Gemini File API constraints (max 2GB, video MIME type).
 */
export function validateVideoFile(file: {
  name: string;
  size: number;
  type: string;
}): { valid: boolean; error?: string; normalizedMimeType?: string } {
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    return { valid: false, error: 'El archivo seleccionado está vacío o no es válido.' };
  }

  if (file.size > MAX_FILE_API_BYTES) {
    return {
      valid: false,
      error: `El archivo supera el límite máximo de 2.00 GB de la File API de Gemini (${formatByteSize(file.size)}).`,
    };
  }

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const extToMime: Record<string, string> = {
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mpeg: 'video/mpeg',
    mpg: 'video/mpg',
    avi: 'video/x-msvideo',
    flv: 'video/x-flv',
    wmv: 'video/wmv',
    '3gp': 'video/3gpp',
  };

  const rawType = (file.type || '').toLowerCase();
  const inferredMime = extToMime[ext] || rawType;

  const isSupported =
    SUPPORTED_VIDEO_MIME_TYPES.includes(
      inferredMime as (typeof SUPPORTED_VIDEO_MIME_TYPES)[number]
    ) || rawType.startsWith('video/');

  if (!isSupported) {
    return {
      valid: false,
      error: 'Formato no compatible. Sube un archivo de vídeo válido (MP4, MOV, WebM, MPEG, AVI).',
    };
  }

  return {
    valid: true,
    normalizedMimeType: inferredMime || 'video/mp4',
  };
}

export type InteractionsVideoMimeType =
  | 'video/mp4'
  | 'video/mpeg'
  | 'video/mpg'
  | 'video/mov'
  | 'video/avi'
  | 'video/x-flv'
  | 'video/webm'
  | 'video/wmv'
  | 'video/3gpp';

/**
 * Normalizes MIME types for Gemini Interactions API VideoContent schema
 * (e.g., macOS QuickTime `video/quicktime` -> `video/mov`, `video/x-msvideo` -> `video/avi`).
 */
export function normalizeInteractionsVideoMimeType(
  mimeType?: string
): InteractionsVideoMimeType {
  const lower = (mimeType || '').trim().toLowerCase();
  if (lower === 'video/quicktime' || lower === 'video/mov') return 'video/mov';
  if (lower === 'video/x-msvideo' || lower === 'video/avi') return 'video/avi';
  if (lower === 'video/mpeg') return 'video/mpeg';
  if (lower === 'video/mpg') return 'video/mpg';
  if (lower === 'video/x-flv') return 'video/x-flv';
  if (lower === 'video/webm') return 'video/webm';
  if (lower === 'video/wmv' || lower === 'video/x-ms-wmv') return 'video/wmv';
  if (lower === 'video/3gpp') return 'video/3gpp';
  return 'video/mp4';
}

export interface InteractionsVideoContentBlock {
  type: 'video';
  uri: string;
  mime_type: InteractionsVideoMimeType;
  name?: string;
  resolution?: VideoResolutionSetting;
  processing:
    | 'agentic'
    | {
        type: 'static';
        start_offset?: string;
        end_offset?: string;
        fps?: number;
        content_layers?: Array<'frames' | 'audio' | 'transcript'>;
      };
}

/**
 * Builds an Interactions API VideoContent block supporting Agentic Video Understanding,
 * static clipping/FPS/content_layers, and per-item media resolution.
 */
export function buildInteractionsVideoContent(params: {
  fileUri: string;
  mimeType: string;
  name?: string;
  startOffset?: string;
  endOffset?: string;
  fps?: number;
  resolution?: VideoResolutionSetting;
  processingMode?: VideoProcessingMode;
  durationSeconds?: number;
  contentLayersMode?: VideoContentLayersMode;
}): InteractionsVideoContentBlock {
  const isClip = Boolean(params.startOffset || params.endOffset);
  const fps = params.fps ?? 1;
  const contentLayersMode = params.contentLayersMode ?? 'frames_audio';
  const processingMode = params.processingMode ?? 'auto';

  const useAgentic =
    !isClip &&
    contentLayersMode === 'frames_audio' &&
    (processingMode === 'agentic' ||
      (processingMode === 'auto' &&
        (params.durationSeconds ?? 0) >= 300 &&
        fps === 1));

  const contentLayers: Array<'frames' | 'audio' | 'transcript'> =
    contentLayersMode === 'frames_only'
      ? ['frames']
      : contentLayersMode === 'audio_transcript'
        ? ['audio', 'transcript']
        : ['frames', 'audio'];

  return {
    type: 'video',
    uri: params.fileUri,
    mime_type: normalizeInteractionsVideoMimeType(params.mimeType),
    ...(params.name ? { name: params.name } : {}),
    ...(params.resolution ? { resolution: params.resolution } : {}),
    processing: useAgentic
      ? 'agentic'
      : {
          type: 'static',
          ...(params.startOffset ? { start_offset: params.startOffset } : {}),
          ...(params.endOffset ? { end_offset: params.endOffset } : {}),
          ...(fps > 0 && fps <= 24 ? { fps } : {}),
          content_layers: contentLayers,
        },
  };
}

/**
 * Computes a deterministic fingerprint for the current video context in a chat.
 * If unchanged across turns, the server can reuse the video via `previous_interaction_id`
 * and maximize Gemini 4's 95% implicit cache discount.
 */
export function computeVideoContextKey(params: {
  fileUri: string;
  comparedFileUri?: string;
  startOffset?: string;
  endOffset?: string;
  fps: number;
  resolution: VideoResolutionSetting;
  processingMode: VideoProcessingMode;
  contentLayersMode: VideoContentLayersMode;
  scriptHash?: string;
}): string {
  return JSON.stringify([
    params.fileUri,
    params.comparedFileUri || '',
    params.startOffset || '',
    params.endOffset || '',
    params.fps,
    params.resolution,
    params.processingMode,
    params.contentLayersMode,
    params.scriptHash || '',
  ]);
}

/**
 * Extracts timestamp citations like [00:15], [01:24 - 01:40], or (02:10) from analysis text.
 */
export function extractTimestampCitations(text: string): TimestampCitation[] {
  if (!text) return [];
  const regex =
    /\[(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[-–—]\s*(\d{1,2}:\d{2}(?::\d{2})?))?\]|\((\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[-–—]\s*(\d{1,2}:\d{2}(?::\d{2})?))?\)/g;
  const seen = new Set<string>();
  const results: TimestampCitation[] = [];

  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const startTc = match[1] || match[3];
    const endTc = match[2] || match[4];
    if (!startTc) continue;
    const sec = parseTimecodeToSeconds(startTc);
    if (sec === null) continue;
    const endSec = endTc ? parseTimecodeToSeconds(endTc) : null;
    const validEnd = endSec !== null && endSec > sec ? endSec : undefined;
    const key = `${sec}-${validEnd ?? ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      results.push({
        label: formatSecondsToTimecode(sec),
        seconds: sec,
        ...(validEnd !== undefined
          ? { endSeconds: validEnd, endLabel: formatSecondsToTimecode(validEnd) }
          : {}),
      });
    }
  }

  return results.sort((a, b) => a.seconds - b.seconds);
}

/**
 * Formats bytes into human-readable KB / MB / GB with tabular precision.
 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Ensures the resumable upload chunk size is always a positive integer multiple
 * of Google's required chunk granularity (8 MiB by default for the Gemini File API).
 */
export function resolveUploadChunkSize(
  granularityBytes?: number,
  preferredChunkSize: number = DEFAULT_CHUNK_SIZE_BYTES
): number {
  const granularity =
    typeof granularityBytes === 'number' &&
    Number.isFinite(granularityBytes) &&
    granularityBytes > 0
      ? Math.floor(granularityBytes)
      : GEMINI_UPLOAD_CHUNK_GRANULARITY_BYTES;

  const target =
    typeof preferredChunkSize === 'number' &&
    Number.isFinite(preferredChunkSize) &&
    preferredChunkSize > 0
      ? Math.floor(preferredChunkSize)
      : DEFAULT_CHUNK_SIZE_BYTES;

  const multiplier = Math.max(1, Math.floor(target / granularity));
  return granularity * multiplier;
}

/**
 * Computes the next resumable chunk slice starting at `offset`.
 * Every non-final chunk has length equal to a positive multiple of `granularityBytes`.
 */
export function computeNextUploadChunk(
  offset: number,
  totalSize: number,
  chunkSize: number = DEFAULT_CHUNK_SIZE_BYTES,
  granularityBytes: number = GEMINI_UPLOAD_CHUNK_GRANULARITY_BYTES
): { start: number; end: number; isFinal: boolean } | null {
  if (
    !Number.isFinite(offset) ||
    !Number.isFinite(totalSize) ||
    offset < 0 ||
    totalSize <= 0 ||
    offset >= totalSize
  ) {
    return null;
  }

  const alignedChunkSize = resolveUploadChunkSize(granularityBytes, chunkSize);
  const end = Math.min(offset + alignedChunkSize, totalSize);
  return {
    start: offset,
    end,
    isFinal: end >= totalSize,
  };
}

export interface GeminiUploadedFileMetadata {
  name: string;
  displayName: string;
  uri: string;
  mimeType: string;
  sizeBytes: number;
  state: UploadedGeminiVideo['state'];
  durationSeconds?: number;
  createTime?: string;
  expirationTime?: string;
}

/**
 * Normalizes a finalized Gemini File API JSON response (either `{ file: {...} }` or flat)
 * into the client metadata shape used by KinoScope Studio.
 */
export function parseGeminiUploadedFilePayload(
  raw: unknown,
  fallback?: { displayName?: string; mimeType?: string; sizeBytes?: number }
): GeminiUploadedFileMetadata | null {
  if (!raw || typeof raw !== 'object') return null;
  const container = raw as {
    file?: Record<string, unknown>;
  } & Record<string, unknown>;
  const uploaded = (
    container.file && typeof container.file === 'object'
      ? container.file
      : container
  ) as Record<string, unknown>;

  const name = typeof uploaded.name === 'string' ? uploaded.name.trim() : '';
  if (!name) return null;

  const rawState =
    typeof uploaded.state === 'string' ? uploaded.state.toUpperCase() : '';
  const state: UploadedGeminiVideo['state'] =
    rawState === 'ACTIVE' || rawState === 'FAILED' || rawState === 'EXPIRED'
      ? rawState
      : 'PROCESSING';

  const parsedSize = Number(uploaded.sizeBytes);
  const sizeBytes =
    Number.isFinite(parsedSize) && parsedSize > 0
      ? parsedSize
      : fallback?.sizeBytes || 0;

  return {
    name,
    displayName:
      (typeof uploaded.displayName === 'string' && uploaded.displayName.trim()) ||
      fallback?.displayName ||
      name,
    uri: typeof uploaded.uri === 'string' ? uploaded.uri : '',
    mimeType:
      (typeof uploaded.mimeType === 'string' && uploaded.mimeType.trim()) ||
      fallback?.mimeType ||
      'video/mp4',
    sizeBytes,
    state,
    durationSeconds: parseGeminiVideoDuration(
      uploaded.videoMetadata as Record<string, unknown> | undefined
    ),
    createTime:
      typeof uploaded.createTime === 'string' ? uploaded.createTime : undefined,
    expirationTime:
      typeof uploaded.expirationTime === 'string'
        ? uploaded.expirationTime
        : undefined,
  };
}

/**
 * Computes byte slice ranges for chunked resumable uploading.
 */
export function calculateChunkPlan(
  fileSize: number,
  chunkSize: number = DEFAULT_CHUNK_SIZE_BYTES
): Array<{ index: number; start: number; end: number }> {
  if (fileSize <= 0 || chunkSize <= 0) return [];
  const chunks: Array<{ index: number; start: number; end: number }> = [];
  let offset = 0;
  let index = 0;
  while (offset < fileSize) {
    const end = Math.min(offset + chunkSize, fileSize);
    chunks.push({ index, start: offset, end });
    offset = end;
    index++;
  }
  return chunks;
}

/**
 * Reads duration and resolution of a local video file in the browser (no upload needed).
 */
export function probeLocalVideoMetadata(
  fileOrBlob: Blob
): Promise<{ durationSeconds?: number; aspectRatio?: string }> {
  if (typeof window === 'undefined') {
    return Promise.resolve({});
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(fileOrBlob);
    const tempVideo = document.createElement('video');
    tempVideo.preload = 'metadata';
    tempVideo.muted = true;

    const cleanup = () => {
      tempVideo.onloadedmetadata = null;
      tempVideo.onerror = null;
      tempVideo.removeAttribute('src');
      tempVideo.load();
      URL.revokeObjectURL(url);
    };

    const timeout = window.setTimeout(() => {
      cleanup();
      resolve({});
    }, 4000);

    tempVideo.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      const dur =
        Number.isFinite(tempVideo.duration) && tempVideo.duration > 0
          ? Math.max(1, Math.round(tempVideo.duration))
          : undefined;
      let aspectRatio: string | undefined;
      if (tempVideo.videoWidth > 0 && tempVideo.videoHeight > 0) {
        aspectRatio = `${tempVideo.videoWidth}×${tempVideo.videoHeight}`;
      }
      cleanup();
      resolve({ durationSeconds: dur, aspectRatio });
    };

    tempVideo.onerror = () => {
      window.clearTimeout(timeout);
      cleanup();
      resolve({});
    };

    tempVideo.src = url;
  });
}

/**
 * Safely parses a Fetch Response as JSON without throwing SyntaxError on HTML proxy error pages.
 */
export async function safeParseJsonResponse<T = Record<string, unknown>>(
  res: Response,
  fallbackContext = 'El servidor'
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const status = res.status;
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return {
      ok: false,
      status,
      data: null,
      error: `${fallbackContext} no pudo leer la respuesta de red (HTTP ${status}).`,
    };
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: res.ok,
      status,
      data: null,
      error: res.ok
        ? undefined
        : `${fallbackContext} devolvió una respuesta vacía (HTTP ${status}).`,
    };
  }

  if (trimmed.startsWith('<') || /^<!doctype/i.test(trimmed) || /^<html/i.test(trimmed)) {
    const titleMatch = trimmed.match(/<title[^>]*>([^<]+)<\/title>/i);
    const cleanTitle = titleMatch ? titleMatch[1].trim() : '';
    if (status === 403) {
      return {
        ok: false,
        status,
        data: null,
        error: 'Permiso denegado (HTTP 403). Verifica la clave GEMINI_API_KEY.',
      };
    }
    if (status === 404) {
      return {
        ok: false,
        status,
        data: null,
        error:
          'Ruta de API no encontrada (HTTP 404). Comprueba que la aplicación está desplegada correctamente.',
      };
    }
    if (status === 413) {
      return {
        ok: false,
        status,
        data: null,
        error: 'El bloque enviado supera el tamaño permitido por el servidor (HTTP 413).',
      };
    }
    return {
      ok: false,
      status,
      data: null,
      error: `${fallbackContext} devolvió HTML en lugar de JSON (HTTP ${status}${cleanTitle ? `: ${cleanTitle}` : ''}).`,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T;
    const errField =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? (parsed as Record<string, unknown>).error
        : undefined;
    const extractedError =
      typeof errField === 'string'
        ? errField
        : errField && typeof errField === 'object' && 'message' in errField
          ? String((errField as Record<string, unknown>).message)
          : undefined;

    return {
      ok: res.ok,
      status,
      data: parsed,
      error: res.ok ? undefined : extractedError || `Error HTTP ${status}`,
    };
  } catch {
    return {
      ok: false,
      status,
      data: null,
      error: `Respuesta con formato no válido (HTTP ${status}): ${trimmed.slice(0, 120)}`,
    };
  }
}

/**
 * Turns raw server / Gemini errors into short, clear Spanish messages.
 */
export function formatAnalysisErrorMessage(rawError: unknown): string {
  const msg = rawError instanceof Error ? rawError.message : String(rawError || '');

  if (
    msg.includes('AbortError') ||
    msg.toLowerCase().includes('aborted') ||
    msg.toLowerCase().includes('cancelad')
  ) {
    return 'Operación cancelada.';
  }

  if (
    /<!doctype/i.test(msg) ||
    msg.includes('Unexpected token') ||
    msg.includes('is not valid JSON')
  ) {
    return 'No se ha podido conectar con el servidor. Comprueba tu conexión y vuelve a intentarlo.';
  }

  if (msg.includes('GEMINI_API_KEY')) {
    return 'Falta configurar la clave de Gemini (GEMINI_API_KEY) en el servidor.';
  }

  if (
    msg.includes('VIDEO_EXPIRED') ||
    msg.includes('404') ||
    msg.includes('NOT_FOUND')
  ) {
    return 'Este cortometraje ha caducado en la IA (se guarda 48 horas). Usa «Renovar vídeo» para resubirlo conservando todos tus chats.';
  }

  if (
    msg.includes('403') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('permission-denied')
  ) {
    if (msg.toLowerCase().includes('file') || msg.includes('files/')) {
      return 'No se puede acceder a este vídeo con la clave actual. Usa «Renovar vídeo» para volver a subirlo.';
    }
    return 'Permiso denegado. Verifica tu clave GEMINI_API_KEY y el plan del modelo seleccionado.';
  }

  return msg || 'Algo ha salido mal. Vuelve a intentarlo en unos segundos.';
}
