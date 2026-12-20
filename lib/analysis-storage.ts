'use client';

/**
 * Persistent browser storage for KinoScope Studio:
 *  - uploaded videos metadata (videos live in Gemini File API for 48 h)
 *  - independent chats (including server-side interaction IDs for Gemini 4 stateful caching)
 *  - AI scene breakdowns with real color palettes & director notes
 *  - optional project briefs (genre, cut stage, director intent, script text)
 */

import type {
  AnalysisQueryRecord,
  AnalysisSettings,
  ProjectBrief,
  UploadedGeminiVideo,
  VideoChat,
  VideoChatState,
  VideoSceneItem,
} from './video-utils.ts';
import {
  DEFAULT_ANALYSIS_SETTINGS,
  validateAnalysisSettings,
} from './video-utils.ts';

const LOCAL_VIDEOS_KEY = 'kinoscope_saved_videos_v1';
const LOCAL_ANALYSES_KEY = 'kinoscope_saved_analyses_v1';
const LOCAL_CHATS_KEY = 'kinoscope_saved_chats_v2';
const LOCAL_BREAKDOWNS_KEY = 'kinoscope_saved_breakdowns_v1';
const LOCAL_SETTINGS_KEY = 'kinoscope_analysis_settings_v2';
const LEGACY_SETTINGS_KEY = 'kinoscope_analysis_settings_v1';
const LOCAL_BRIEFS_KEY = 'kinoscope_project_briefs_v1';

const MAX_SCENES_COUNT = 50;

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAnalysisSettings(): AnalysisSettings {
  const parsed =
    readJson<unknown>(LOCAL_SETTINGS_KEY, null) ??
    readJson<unknown>(LEGACY_SETTINGS_KEY, null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return DEFAULT_ANALYSIS_SETTINGS;
  }
  const result = validateAnalysisSettings(parsed as Record<string, unknown>);
  return result.valid ? result.settings : DEFAULT_ANALYSIS_SETTINGS;
}

export function saveAnalysisSettings(settings: AnalysisSettings): void {
  writeJson(LOCAL_SETTINGS_KEY, settings);
}

export function loadVideosFromLocalStorage(): UploadedGeminiVideo[] {
  const parsed = readJson<unknown>(LOCAL_VIDEOS_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(
      (item): item is UploadedGeminiVideo =>
        item &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.displayName === 'string'
    )
    .map((item) => ({
      id: item.id,
      name: item.name,
      displayName: item.displayName,
      uri: item.uri,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      state: item.state,
      durationSeconds: item.durationSeconds,
      aspectRatio: item.aspectRatio,
      expirationTime: item.expirationTime,
      createdAt: item.createdAt,
      // Blob URLs never survive a reload
      localObjectUrl: undefined,
      sourceSignature: item.sourceSignature,
    }));
}

export function saveVideosToLocalStorage(videos: UploadedGeminiVideo[]): void {
  writeJson(
    LOCAL_VIDEOS_KEY,
    videos.map((v) => ({ ...v, localObjectUrl: undefined, localFile: undefined }))
  );
}

export function loadAnalysesFromLocalStorage(): AnalysisQueryRecord[] {
  const parsed = readJson<unknown>(LOCAL_ANALYSES_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is AnalysisQueryRecord =>
      item &&
      typeof item.id === 'string' &&
      typeof item.prompt === 'string' &&
      typeof item.answer === 'string'
  );
}

export function saveAnalysesToLocalStorage(records: AnalysisQueryRecord[]): void {
  writeJson(LOCAL_ANALYSES_KEY, records);
}

export function getChatAnalyses(
  analyses: AnalysisQueryRecord[],
  chat: Pick<VideoChat, 'id' | 'videoId'>
): AnalysisQueryRecord[] {
  return analyses.filter((item) => item.chatId === chat.id && item.videoId === chat.videoId);
}

export function loadChatStateFromLocalStorage(): VideoChatState {
  const saved = readJson<VideoChatState | null>(LOCAL_CHATS_KEY, null);
  const chats = Array.isArray(saved?.chats)
    ? saved.chats.filter(
        (chat) =>
          chat &&
          typeof chat.id === 'string' &&
          typeof chat.videoId === 'string' &&
          typeof chat.title === 'string' &&
          typeof chat.createdAt === 'string'
      )
    : [];
  const rawAnalyses = Array.isArray(saved?.analyses)
    ? saved.analyses
    : loadAnalysesFromLocalStorage();
  const analyses = rawAnalyses
    .filter(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        typeof item.videoId === 'string' &&
        typeof item.prompt === 'string' &&
        typeof item.answer === 'string'
    )
    .map((item) => ({
      ...item,
      chatId: item.chatId || `chat_legacy_${item.videoId}`,
      thinkingLevel: (typeof item.thinkingLevel === 'string'
        ? item.thinkingLevel.toLowerCase()
        : 'high') as AnalysisQueryRecord['thinkingLevel'],
    }));

  // Preserve the old per-video history as one chat, matching by ID rather than title.
  for (const item of [...analyses].reverse()) {
    if (chats.some((chat) => chat.id === item.chatId && chat.videoId === item.videoId)) continue;
    chats.push({
      id: item.chatId,
      videoId: item.videoId,
      title: item.prompt.slice(0, 60) || 'Chat anterior',
      createdAt: item.createdAt,
    });
  }
  return { chats, analyses };
}

export function saveChatStateToLocalStorage(state: VideoChatState): void {
  writeJson(LOCAL_CHATS_KEY, state);
}

export function loadBreakdownsMapFromLocalStorage(): Record<string, VideoSceneItem[]> {
  const parsed = readJson<unknown>(LOCAL_BREAKDOWNS_KEY, {});
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed as Record<string, VideoSceneItem[]>;
}

export function saveBreakdownsMapToLocalStorage(
  map: Record<string, VideoSceneItem[]>
): void {
  const bounded: Record<string, VideoSceneItem[]> = {};
  for (const [videoId, scenes] of Object.entries(map)) {
    bounded[videoId] = scenes.slice(0, MAX_SCENES_COUNT);
  }
  writeJson(LOCAL_BREAKDOWNS_KEY, bounded);
}

export function loadProjectBriefsMap(): Record<string, ProjectBrief> {
  const parsed = readJson<unknown>(LOCAL_BRIEFS_KEY, {});
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed as Record<string, ProjectBrief>;
}

export function saveProjectBriefsMap(map: Record<string, ProjectBrief>): void {
  // Strip large binary PDF base64 before storing in localStorage so quota isn't exceeded.
  const serializable: Record<string, ProjectBrief> = {};
  for (const [videoId, brief] of Object.entries(map)) {
    if (!brief) continue;
    serializable[videoId] = {
      genre: brief.genre,
      cutStage: brief.cutStage,
      directorIntent: brief.directorIntent,
      scriptFileName: brief.scriptPdfBase64 ? undefined : brief.scriptFileName,
      scriptText: brief.scriptText?.slice(0, 25_000),
    };
  }
  writeJson(LOCAL_BRIEFS_KEY, serializable);
}

/**
 * Rebinds an expired video project to a freshly uploaded Gemini File API resource
 * while preserving the stable `videoId`, chats, breakdown, and project brief.
 * Resets cached interaction IDs on that video's chats so the next turn binds the new URI.
 */
export function rebindExpiredVideoInState(params: {
  targetVideoId: string;
  replacement: UploadedGeminiVideo;
  videos: UploadedGeminiVideo[];
  chatState: VideoChatState;
}): { videos: UploadedGeminiVideo[]; chatState: VideoChatState } {
  const { targetVideoId, replacement, videos, chatState } = params;

  const updatedVideos = videos
    .filter((v) => v.id === targetVideoId || v.name !== replacement.name)
    .map((v) =>
      v.id === targetVideoId
        ? {
            ...v,
            name: replacement.name,
            uri: replacement.uri,
            mimeType: replacement.mimeType,
            sizeBytes: replacement.sizeBytes,
            state: 'ACTIVE' as const,
            durationSeconds: replacement.durationSeconds || v.durationSeconds,
            aspectRatio: replacement.aspectRatio || v.aspectRatio,
            localObjectUrl: replacement.localObjectUrl || v.localObjectUrl,
            localFile: replacement.localFile,
            sourceSignature: replacement.sourceSignature,
            expirationTime: replacement.expirationTime,
          }
        : v
    );

  const updatedChats = chatState.chats.map((chat) =>
    chat.videoId === targetVideoId
      ? {
          ...chat,
          lastInteractionId: undefined,
          lastVideoContextKey: undefined,
        }
      : chat
  );

  return {
    videos: updatedVideos,
    chatState: { ...chatState, chats: updatedChats },
  };
}

/**
 * Removes all orphaned chats, analyses, breakdowns, and project briefs for a deleted video.
 */
export function purgeVideoDataFromState(params: {
  videoId: string;
  videoName?: string;
  chatState: VideoChatState;
  breakdowns: Record<string, VideoSceneItem[]>;
  briefs: Record<string, ProjectBrief>;
}): {
  chatState: VideoChatState;
  breakdowns: Record<string, VideoSceneItem[]>;
  briefs: Record<string, ProjectBrief>;
} {
  const { videoId, videoName, chatState, breakdowns, briefs } = params;

  const nextChatState: VideoChatState = {
    chats: chatState.chats.filter((c) => c.videoId !== videoId),
    analyses: chatState.analyses.filter((a) => a.videoId !== videoId),
  };

  const nextBreakdowns = { ...breakdowns };
  delete nextBreakdowns[videoId];
  if (videoName) delete nextBreakdowns[videoName];

  const nextBriefs = { ...briefs };
  delete nextBriefs[videoId];

  return {
    chatState: nextChatState,
    breakdowns: nextBreakdowns,
    briefs: nextBriefs,
  };
}
