import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getChatAnalyses,
  loadAnalysisSettings,
  loadChatStateFromLocalStorage,
  loadProjectBriefsMap,
  purgeVideoDataFromState,
  rebindExpiredVideoInState,
  saveChatStateToLocalStorage,
  saveProjectBriefsMap,
} from './analysis-storage.ts';
import type {
  AnalysisQueryRecord,
  ProjectBrief,
  UploadedGeminiVideo,
  VideoChat,
  VideoSceneItem,
} from './video-utils.ts';

const storage = new Map<string, string>();
const legacyKey = 'kinoscope_saved_analyses_v1';
const chatsKey = 'kinoscope_saved_chats_v2';
const legacySettingsKey = 'kinoscope_analysis_settings_v1';

test.beforeEach(() => {
  storage.clear();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value);
        },
      },
    },
  });
});

test.afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
});

function message(
  id: string,
  videoId = 'video-1',
  chatId = 'chat-1'
): AnalysisQueryRecord {
  return {
    id,
    videoId,
    chatId,
    videoTitle: 'corto.mp4',
    scope: 'full',
    fps: 1,
    thinkingLevel: 'high',
    prompt: `Pregunta ${id}`,
    answer: `Respuesta ${id}`,
    model: 'gemini-4-neon',
    createdAt: '2026-12-17T10:00:00.000Z',
    citations: [],
  };
}

function chat(id: string, videoId = 'video-1'): VideoChat {
  return {
    id,
    videoId,
    title: id,
    roleId: 'director',
    lastInteractionId: 'v1_prev_123',
    lastVideoContextKey: 'ctx_1',
    createdAt: '2026-12-17T10:00:00.000Z',
  };
}

test('legacy settings migrate cleanly to Gemini 4 defaults without failing', () => {
  storage.set(
    legacySettingsKey,
    JSON.stringify({ fps: 2, thinkingLevel: 'MEDIUM' })
  );
  const loaded = loadAnalysisSettings();
  assert.equal(loaded.model, 'gemini-4-neon');
  assert.equal(loaded.fps, 2);
  assert.equal(loaded.thinkingLevel, 'medium');
  assert.equal(loaded.resolution, 'low');
});

test('legacy history becomes one stable chat per video without merging identical titles', () => {
  const legacy = [message('newest'), message('other', 'video-2'), message('oldest')].map(
    (item) => ({ ...item, chatId: undefined })
  );
  storage.set(legacyKey, JSON.stringify(legacy));

  const migrated = loadChatStateFromLocalStorage();
  assert.equal(migrated.chats.length, 2);
  const firstChat = migrated.chats.find((item) => item.videoId === 'video-1')!;
  assert.equal(firstChat.title, 'Pregunta oldest');
  assert.deepEqual(
    getChatAnalyses(migrated.analyses, firstChat).map((item) => item.id),
    ['newest', 'oldest']
  );
  assert.equal(storage.has(chatsKey), false);
});

test('multiple chats preserve lastInteractionId and survive saving and reloading', () => {
  const state = {
    chats: [chat('chat-2'), chat('chat-1')],
    analyses: [message('a')],
  };
  saveChatStateToLocalStorage(state);
  const reloaded = loadChatStateFromLocalStorage();
  assert.deepEqual(reloaded, state);
  assert.equal(reloaded.chats[0].lastInteractionId, 'v1_prev_123');
});

test('rebindExpiredVideoInState preserves videoId and chats while clearing stale interaction IDs', () => {
  const expiredVideo: UploadedGeminiVideo = {
    id: 'files/old',
    name: 'files/old',
    displayName: 'mi_corto_v1.mp4',
    uri: 'https://example/files/old',
    mimeType: 'video/mp4',
    sizeBytes: 1000,
    state: 'EXPIRED',
    createdAt: '2026-12-14T10:00:00.000Z',
  };
  const replacement: UploadedGeminiVideo = {
    id: 'files/old',
    name: 'files/new_48h',
    displayName: 'mi_corto_v1.mp4',
    uri: 'https://example/files/new_48h',
    mimeType: 'video/mp4',
    sizeBytes: 1000,
    state: 'ACTIVE',
    expirationTime: '2026-12-19T10:00:00.000Z',
    createdAt: '2026-12-17T10:00:00.000Z',
  };

  const result = rebindExpiredVideoInState({
    targetVideoId: 'files/old',
    replacement,
    videos: [expiredVideo],
    chatState: { chats: [chat('c1', 'files/old')], analyses: [message('m1', 'files/old', 'c1')] },
  });

  assert.equal(result.videos[0].id, 'files/old');
  assert.equal(result.videos[0].name, 'files/new_48h');
  assert.equal(result.videos[0].state, 'ACTIVE');
  assert.equal(result.chatState.chats[0].lastInteractionId, undefined);
  assert.equal(result.chatState.analyses.length, 1);
});

test('purgeVideoDataFromState cleans chats, analyses, breakdowns, and project briefs for deleted video', () => {
  const sampleScene: VideoSceneItem = {
    id: 'sc-1',
    sceneNumber: 1,
    title: 'Apertura',
    startTime: '00:00',
    endTime: '00:30',
    startSeconds: 0,
    endSeconds: 30,
    shotType: 'Plano general',
    cameraMovement: 'Fija',
    lightingAndColor: 'Fría',
    narrativeAction: 'Empieza el corto',
    soundDesign: 'Ambiente',
    paletteHex: ['#111111', '#222222', '#333333'],
  };
  const purged = purgeVideoDataFromState({
    videoId: 'video-1',
    videoName: 'files/v1',
    chatState: {
      chats: [chat('c1', 'video-1'), chat('c2', 'video-2')],
      analyses: [message('m1', 'video-1', 'c1'), message('m2', 'video-2', 'c2')],
    },
    breakdowns: { 'video-1': [sampleScene], 'video-2': [sampleScene] },
    briefs: { 'video-1': { genre: 'Drama' }, 'video-2': { genre: 'Comedia' } },
  });

  assert.deepEqual(purged.chatState.chats.map((c) => c.id), ['c2']);
  assert.deepEqual(purged.chatState.analyses.map((a) => a.id), ['m2']);
  assert.equal('video-1' in purged.breakdowns, false);
  assert.equal('video-1' in purged.briefs, false);
  assert.equal(purged.briefs['video-2']?.genre, 'Comedia');
});

test('project briefs strip large PDF base64 when saving to localStorage', () => {
  const briefs: Record<string, ProjectBrief> = {
    'video-1': {
      genre: 'Thriller',
      cutStage: 'fine',
      directorIntent: 'Tensión sostenida',
      scriptFileName: 'guion.pdf',
      scriptPdfBase64: 'JVBERi0xLjQ...',
    },
  };
  saveProjectBriefsMap(briefs);
  const loaded = loadProjectBriefsMap();
  assert.equal(loaded['video-1']?.genre, 'Thriller');
  assert.equal(loaded['video-1']?.scriptPdfBase64, undefined);
});
