'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Film,
  Upload,
  Trash2,
  CheckCircle2,
  Clock,
  Plus,
  RefreshCw,
  Layers3,
  ListVideo,
  Scissors,
  X,
} from 'lucide-react';
import {
  type AnalysisQueryRecord,
  type AnalysisSettings,
  type AnalysisUsageStats,
  type ProjectBrief,
  type TimestampCitation,
  type UploadedGeminiVideo,
  type VideoChat,
  type VideoSceneItem,
  DEFAULT_ANALYSIS_SETTINGS,
  formatAnalysisErrorMessage,
  formatSecondsToTimecode,
  formatTimeRemaining,
  isVideoExpired,
  normalizeSceneRange,
  parseTimecodeToSeconds,
  probeLocalVideoMetadata,
  safeParseJsonResponse,
  toGeminiOffsetString,
} from '@/lib/video-utils';
import {
  getChatAnalyses,
  loadAnalysisSettings,
  saveAnalysisSettings,
  loadChatStateFromLocalStorage,
  loadBreakdownsMapFromLocalStorage,
  loadVideosFromLocalStorage,
  loadProjectBriefsMap,
  saveChatStateToLocalStorage,
  saveBreakdownsMapToLocalStorage,
  saveVideosToLocalStorage,
  saveProjectBriefsMap,
  rebindExpiredVideoInState,
  purgeVideoDataFromState,
} from '@/lib/analysis-storage';
import {
  DEFAULT_FILMMAKER_ROLE,
  type FilmmakerRoleId,
  getFilmmakerRole,
} from '@/lib/filmmaker-personas';
import {
  buildCritiqueMarkdownReport,
  buildDaVinciMarkersCsv,
  buildEdlMarkers,
  collectTimelineMarkers,
  triggerFileDownload,
} from '@/lib/export-utils';
import {
  deleteLocalVideoHandle,
  getSavedLocalVideoHandle,
  restoreFileFromSavedHandle,
} from '@/lib/local-file-handles';
import { CinemaMonitor, type SeekRequest } from '@/components/CinemaMonitor';
import { SceneBreakdownTable } from '@/components/SceneBreakdownTable';
import {
  AnalysisInspector,
  type StreamingTurnState,
} from '@/components/AnalysisInspector';
import { FileUploadModal } from '@/components/FileUploadModal';
import { AnalysisSettingsPanel } from '@/components/AnalysisSettingsPanel';
import { ProjectContextDrawer } from '@/components/ProjectContextDrawer';
import { VideoTimeline } from '@/components/VideoTimeline';
import { MontageProvider, MontageMonitor, MontagePanel } from '@/components/Montage';
import { deleteDraft, matchesOriginal, sourceSignature } from '@/lib/montage-storage';

type LowerTab = 'timeline' | 'scenes' | 'montage';

export default function KinoScopeStudioPage() {
  const [settings, setSettings] = useState<AnalysisSettings>(
    DEFAULT_ANALYSIS_SETTINGS
  );
  const queryInputRef = useRef<HTMLTextAreaElement>(null);

  const [videos, setVideos] = useState<UploadedGeminiVideo[]>([]);
  const [isStorageLoaded, setIsStorageLoaded] = useState(false);
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [breakdownsByVideo, setBreakdownsByVideo] = useState<
    Record<string, VideoSceneItem[]>
  >({});
  const [briefsByVideo, setBriefsByVideo] = useState<
    Record<string, ProjectBrief>
  >({});
  const [chatState, setChatState] = useState<
    ReturnType<typeof loadChatStateFromLocalStorage>
  >({ chats: [], analyses: [] });
  const { chats, analyses } = chatState;

  const [activeChatByVideo, setActiveChatByVideo] = useState<
    Record<string, string>
  >({});
  const [roleId, setRoleId] = useState<FilmmakerRoleId>(DEFAULT_FILMMAKER_ROLE);
  const [comparedVideoId, setComparedVideoId] = useState<string | null>(null);

  const pendingQueries = useRef(new Set<string>());
  const streamAbortControllers = useRef(new Map<string, AbortController>());
  const [pendingChatIds, setPendingChatIds] = useState<string[]>([]);
  const [streamingByChat, setStreamingByChat] = useState<
    Record<string, StreamingTurnState | undefined>
  >({});
  const [chatErrors, setChatErrors] = useState<Record<string, string | null>>(
    {}
  );

  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null);
  const [scope, setScope] = useState<'full' | 'scene'>('full');
  const [startTimecode, setStartTimecode] = useState<string>('00:00');
  const [endTimecode, setEndTimecode] = useState<string>('01:00');

  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [renewTargetVideo, setRenewTargetVideo] =
    useState<UploadedGeminiVideo | null>(null);
  const [isGeneratingBreakdown, setIsGeneratingBreakdown] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [lowerTab, setLowerTab] = useState<LowerTab>('timeline');
  const [isChatExpanded, setIsChatExpanded] = useState(false);
  const [confirmDeleteVideoId, setConfirmDeleteVideoId] = useState<
    string | null
  >(null);
  const [hasSavedHandle, setHasSavedHandle] = useState(false);

  const activeVideo: UploadedGeminiVideo | null =
    videos.find((v) => v.id === activeVideoId) || videos[0] || null;

  const videoChats = activeVideo
    ? chats.filter((chat) => chat.videoId === activeVideo.id)
    : [];

  const activeChat: VideoChat | null = useMemo(
    () =>
      activeVideo
        ? chats
            .filter((chat) => chat.videoId === activeVideo.id)
            .find((chat) => chat.id === activeChatByVideo[activeVideo.id]) ||
          chats.find((chat) => chat.videoId === activeVideo.id) || {
            id: `chat_default_${activeVideo.id}`,
            videoId: activeVideo.id,
            title: 'Nuevo chat',
            roleId,
            createdAt: activeVideo.createdAt,
          }
        : null,
    [activeVideo, chats, activeChatByVideo, roleId]
  );

  const activeAnalyses = useMemo(
    () => (activeChat ? getChatAnalyses(analyses, activeChat) : []),
    [analyses, activeChat]
  );
  const isAnalyzing = Boolean(
    activeChat && pendingChatIds.includes(activeChat.id)
  );
  const activeStreamingTurn = activeChat
    ? streamingByChat[activeChat.id] || null
    : null;

  const scenes: VideoSceneItem[] = useMemo(
    () =>
      activeVideo
        ? breakdownsByVideo[activeVideo.id] ||
          breakdownsByVideo[activeVideo.name] ||
          []
        : [],
    [activeVideo, breakdownsByVideo]
  );

  const activeBrief: ProjectBrief = activeVideo
    ? briefsByVideo[activeVideo.id] || {}
    : {};

  const comparableVideos = useMemo(
    () =>
      videos.filter(
        (v) => activeVideo && v.id !== activeVideo.id && !isVideoExpired(v)
      ),
    [videos, activeVideo]
  );

  const activeComparedVideo = useMemo(
    () => comparableVideos.find((v) => v.id === comparedVideoId) || null,
    [comparableVideos, comparedVideoId]
  );

  const timelineMarkers = useMemo(
    () => collectTimelineMarkers(activeAnalyses, scenes),
    [activeAnalyses, scenes]
  );

  const activeDurationSec = activeVideo?.durationSeconds || 60;
  const rawStartSec = parseTimecodeToSeconds(startTimecode) ?? 0;
  const rawEndSec = parseTimecodeToSeconds(endTimecode) ?? activeDurationSec;
  const normalizedRange = normalizeSceneRange(
    rawStartSec,
    rawEndSec,
    activeDurationSec
  );

  // Hydrate client localStorage
  useEffect(() => {
    setVideos(loadVideosFromLocalStorage());
    setBreakdownsByVideo(loadBreakdownsMapFromLocalStorage());
    setChatState(loadChatStateFromLocalStorage());
    setBriefsByVideo(loadProjectBriefsMap());
    setSettings(loadAnalysisSettings());
    setIsStorageLoaded(true);
  }, []);

  useEffect(() => {
    if (isStorageLoaded) saveChatStateToLocalStorage(chatState);
  }, [chatState, isStorageLoaded]);

  useEffect(() => {
    if (isStorageLoaded) saveVideosToLocalStorage(videos);
  }, [videos, isStorageLoaded]);

  useEffect(() => {
    if (isStorageLoaded) saveProjectBriefsMap(briefsByVideo);
  }, [briefsByVideo, isStorageLoaded]);

  // Keep role synced with selected chat's last used role
  useEffect(() => {
    if (activeChat?.roleId) {
      setRoleId(getFilmmakerRole(activeChat.roleId).id);
    }
  }, [activeChat?.id, activeChat?.roleId]);

  const activeVideoKey = activeVideo?.id ?? null;
  const activeVideoHasLocal = Boolean(activeVideo?.localObjectUrl);

  // Check if a saved FileSystemFileHandle exists for the active video (for 1-click reconnect)
  useEffect(() => {
    let cancelled = false;
    if (!activeVideoKey || activeVideoHasLocal) {
      return;
    }
    void (async () => {
      const existing = await getSavedLocalVideoHandle(activeVideoKey);
      if (cancelled) return;
      if (!existing) {
        setHasSavedHandle(false);
        return;
      }
      // Try silent reconnect if permission is already granted
      const silentFile = await restoreFileFromSavedHandle(activeVideoKey, false);
      if (cancelled) return;
      if (silentFile && activeVideo && await matchesOriginal(activeVideo,silentFile)) {
        const signature = await sourceSignature(silentFile);
        const localUrl = URL.createObjectURL(silentFile);
        const meta = await probeLocalVideoMetadata(silentFile);
        if (cancelled) {
          URL.revokeObjectURL(localUrl);
          return;
        }
        setVideos((prev) =>
          prev.map((v) =>
            v.id === activeVideoKey
              ? {
                  ...v,
                  localObjectUrl: localUrl,
                  localFile: silentFile,
                  sourceSignature: signature,
                  durationSeconds: meta.durationSeconds || v.durationSeconds,
                  aspectRatio: meta.aspectRatio || v.aspectRatio,
                }
              : v
          )
        );
        setHasSavedHandle(false);
      } else {
        setHasSavedHandle(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeVideoKey, activeVideoHasLocal, activeVideo]);

  const handleSettingsChange = (next: AnalysisSettings) => {
    setSettings(next);
    saveAnalysisSettings(next);
  };

  // Sync active videos from the Gemini File API on startup
  const syncFromFileApi = useCallback(async () => {
    try {
      const res = await fetch('/api/files/status');
      if (!res.ok) return;
      const data = (await res.json()) as {
        files?: Array<{
          name?: string;
          displayName?: string;
          uri?: string;
          mimeType?: string;
          sizeBytes?: number;
          state?: UploadedGeminiVideo['state'];
          durationSeconds?: number;
          createTime?: string;
          expirationTime?: string;
        }>;
      };
      const remoteFiles = Array.isArray(data?.files) ? data.files : [];
      const remoteByName = new Map(
        remoteFiles.filter((f) => f.name).map((f) => [String(f.name), f])
      );

      setVideos((prev) => {
        const seen = new Set<string>();
        const updated: UploadedGeminiVideo[] = [];

        for (const local of prev) {
          seen.add(local.name);
          const remote = remoteByName.get(local.name);
          if (remote) {
            updated.push({
              ...local,
              uri: remote.uri || local.uri,
              state: remote.state || 'ACTIVE',
              durationSeconds: local.durationSeconds || remote.durationSeconds,
              expirationTime: remote.expirationTime || local.expirationTime,
            });
          } else {
            updated.push({
              ...local,
              state: 'EXPIRED',
            });
          }
        }

        for (const remote of remoteFiles) {
          const name = String(remote.name || '');
          if (!name || seen.has(name)) continue;
          updated.push({
            id: name,
            name,
            displayName: String(remote.displayName || name),
            uri: String(remote.uri || ''),
            mimeType: String(remote.mimeType || 'video/mp4'),
            sizeBytes: Number(remote.sizeBytes || 0),
            state: remote.state || 'ACTIVE',
            durationSeconds: remote.durationSeconds,
            expirationTime: remote.expirationTime,
            createdAt: String(remote.createTime || new Date().toISOString()),
          });
        }

        return updated;
      });
    } catch {
      // Keep local list if offline
    }
  }, []);

  useEffect(() => {
    void syncFromFileApi();
  }, [syncFromFileApi]);

  const handleSeek = useCallback((seconds: number, autoplay = false) => {
    const clean = Math.max(0, Math.floor(seconds));
    setCurrentTimeSec(clean);
    setSeekRequest({ seconds: clean, autoplay, nonce: Date.now() + Math.random() });
  }, []);

  const handleRangeChange = useCallback(
    (
      newStartSec: number,
      newEndSec: number,
      changedHandle?: 'start' | 'end'
    ) => {
      if (changedHandle) setScope('scene');
      const norm = normalizeSceneRange(
        newStartSec,
        newEndSec,
        activeDurationSec,
        changedHandle
      );
      setStartTimecode(norm.startTimecode);
      setEndTimecode(norm.endTimecode);
      setErrorBanner(null);
    },
    [activeDurationSec]
  );

  const handleScopeRange = useCallback(
    (startSecVal: number, endSecVal: number) => {
      setScope('scene');
      const norm = normalizeSceneRange(startSecVal, endSecVal, activeDurationSec);
      setStartTimecode(norm.startTimecode);
      setEndTimecode(norm.endTimecode);
      setErrorBanner(null);
    },
    [activeDurationSec]
  );

  const handleSelectSceneRange = (scene: VideoSceneItem) => {
    handleSeek(scene.startSeconds, false);
    setScope('scene');
    setStartTimecode(scene.startTime);
    setEndTimecode(scene.endTime);
    setErrorBanner(null);
    setLowerTab('timeline');
  };

  const handleDurationDetected = useCallback(
    (videoId: string, detectedSeconds: number, aspectRatio?: string) => {
      if (!Number.isFinite(detectedSeconds) || detectedSeconds <= 0) return;
      const cleanSec = Math.max(1, Math.round(detectedSeconds));

      setVideos((prev) =>
        prev.map((v) =>
          v.id === videoId
            ? {
                ...v,
                durationSeconds: cleanSec,
                ...(aspectRatio ? { aspectRatio } : {}),
              }
            : v
        )
      );

      setEndTimecode((prevEnd) => {
        const e = parseTimecodeToSeconds(prevEnd);
        if (e === null || e > cleanSec || e <= 0 || prevEnd === '01:00') {
          return formatSecondsToTimecode(cleanSec);
        }
        return formatSecondsToTimecode(e);
      });
    },
    []
  );

  const handleSelectVideo = (vid: UploadedGeminiVideo) => {
    setActiveVideoId(vid.id);
    setCurrentTimeSec(0);
    setSeekRequest(null);
    setScope('full');
    setComparedVideoId(null);
    setConfirmDeleteVideoId(null);
    setErrorBanner(null);
    setStartTimecode('00:00');
    setEndTimecode(formatSecondsToTimecode(vid.durationSeconds || 60));
  };

  const handleAttachLocalVideoFile = async (videoId: string, file: File) => {
    const original = videos.find(v=>v.id===videoId);
    if (!original || !await matchesOriginal(original,file)) {
      setErrorBanner('El archivo no coincide con el vídeo analizado. Selecciona el original.');
      return;
    }
    const signature = await sourceSignature(file);
    const localUrl = URL.createObjectURL(file);
    const meta = await probeLocalVideoMetadata(file);

    setVideos((prev) =>
      prev.map((v) =>
        v.id === videoId
          ? {
              ...v,
              localObjectUrl: localUrl,
              localFile: file,
              sourceSignature: signature,
              durationSeconds: meta.durationSeconds || v.durationSeconds,
              aspectRatio: meta.aspectRatio || v.aspectRatio,
            }
          : v
      )
    );

    if (meta.durationSeconds) {
      setStartTimecode('00:00');
      setEndTimecode(formatSecondsToTimecode(meta.durationSeconds));
    }
  };

  const handleReconnectSavedHandle = async () => {
    if (!activeVideo) return;
    const restored = await restoreFileFromSavedHandle(activeVideo.id, true);
    if (restored) {
      await handleAttachLocalVideoFile(activeVideo.id, restored);
      setHasSavedHandle(false);
    } else {
      setHasSavedHandle(false);
    }
  };

  const handleUpdateBrief = (nextBrief: ProjectBrief) => {
    if (!activeVideo) return;
    setBriefsByVideo((prev) => ({ ...prev, [activeVideo.id]: nextBrief }));
  };

  const handleRoleChange = (nextRole: FilmmakerRoleId) => {
    setRoleId(nextRole);
    if (activeChat) {
      setChatState((prev) => ({
        ...prev,
        chats: prev.chats.map((c) =>
          c.id === activeChat.id ? { ...c, roleId: nextRole } : c
        ),
      }));
    }
  };

  const handleStopStreaming = () => {
    if (!activeChat) return;
    const controller = streamAbortControllers.current.get(activeChat.id);
    controller?.abort();
  };

  const handleSubmitQuery = async (prompt: string) => {
    if (!activeVideo || !activeChat) {
      setErrorBanner('Sube o elige un cortometraje antes de hacer una pregunta.');
      return;
    }

    const chatId = activeChat.id;
    if (pendingQueries.current.has(chatId)) return;
    pendingQueries.current.add(chatId);

    const abortController = new AbortController();
    streamAbortControllers.current.set(chatId, abortController);

    setPendingChatIds((prev) => [...prev, chatId]);
    setChatErrors((prev) => ({ ...prev, [chatId]: null }));
    setErrorBanner(null);

    const requestScope = scope;
    const requestStartTc =
      requestScope === 'scene' ? normalizedRange.startTimecode : undefined;
    const requestEndTc =
      requestScope === 'scene' ? normalizedRange.endTimecode : undefined;
    const startOffset =
      requestScope === 'scene'
        ? toGeminiOffsetString(normalizedRange.startTimecode)
        : undefined;
    const endOffset =
      requestScope === 'scene'
        ? toGeminiOffsetString(normalizedRange.endTimecode)
        : undefined;

    const currentRole = roleId;
    const compared = activeComparedVideo;

    setChatState((prev) => {
      const existing = prev.chats.find((chat) => chat.id === chatId);
      const titledChat: VideoChat = {
        ...activeChat,
        roleId: currentRole,
        title: prompt.slice(0, 60),
      };
      return {
        ...prev,
        chats: existing
          ? prev.chats.map((chat) =>
              chat.id === chatId
                ? {
                    ...chat,
                    roleId: currentRole,
                    title: chat.title === 'Nuevo chat' ? prompt.slice(0, 60) : chat.title,
                  }
                : chat
            )
          : [titledChat, ...prev.chats],
      };
    });

    setStreamingByChat((prev) => ({
      ...prev,
      [chatId]: {
        chatId,
        prompt,
        scope: requestScope,
        startTimecode: requestStartTc,
        endTimecode: requestEndTc,
        roleId: currentRole,
        comparedVideoTitle: compared?.displayName,
        statusText: 'Conectando con Gemini 4…',
        thoughtText: '',
        answerText: '',
      },
    }));

    const priorTurns = getChatAnalyses(analyses, activeChat)
      .slice(0, 6)
      .reverse()
      .map((a) => ({
        prompt:
          a.scope === 'scene'
            ? `[Fragmento ${a.startTimecode}–${a.endTimecode}] ${a.prompt}`
            : a.prompt,
        answer: a.answer,
      }));

    let accumulatedAnswer = '';
    let accumulatedThought = '';

    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abortController.signal,
        body: JSON.stringify({
          fileName: activeVideo.name,
          fileUri: activeVideo.uri,
          displayName: activeVideo.displayName,
          ...(compared
            ? {
                comparedFileName: compared.name,
                comparedFileUri: compared.uri,
                comparedDisplayName: compared.displayName,
              }
            : {}),
          prompt,
          startOffset,
          endOffset,
          roleId: currentRole,
          projectBrief: activeBrief,
          previousInteractionId: activeChat.lastInteractionId,
          previousVideoContextKey: activeChat.lastVideoContextKey,
          history: priorTurns,
          ...settings,
        }),
      });

      const contentType = res.headers.get('content-type') || '';

      if (!res.ok || !contentType.includes('text/event-stream')) {
        const parsed = await safeParseJsonResponse<{ error?: string }>(
          res,
          'Consulta'
        );
        if (res.status === 410) {
          setVideos((prev) =>
            prev.map((v) =>
              v.id === activeVideo.id ? { ...v, state: 'EXPIRED' } : v
            )
          );
        }
        throw new Error(
          parsed.error ||
            parsed.data?.error ||
            'No se ha podido analizar el cortometraje.'
        );
      }

      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error('No se pudo abrir el canal de respuesta en tiempo real.');
      }

      const decoder = new TextDecoder();
      let buffer = '';
      type DoneStreamPayload = {
        answer?: string;
        thoughtSummary?: string;
        interactionId?: string;
        videoContextKey?: string;
        model?: string;
        citations?: TimestampCitation[];
        usage?: AnalysisUsageStats;
      };
      let finalPayload: DoneStreamPayload | undefined;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (const frame of frames) {
          const dataLines = frame
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;

          let evt: Record<string, unknown> | null;
          try {
            const parsed = JSON.parse(dataLines.join('\n')) as unknown;
            evt =
              parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : null;
          } catch {
            continue;
          }
          if (!evt) continue;

          if (evt.type === 'status' && typeof evt.message === 'string') {
            setStreamingByChat((prev) => {
              const curr = prev[chatId];
              return curr ? { ...prev, [chatId]: { ...curr, statusText: String(evt.message) } } : prev;
            });
          } else if (evt.type === 'thought' && typeof evt.text === 'string') {
            accumulatedThought += evt.text;
            setStreamingByChat((prev) => {
              const curr = prev[chatId];
              return curr
                ? { ...prev, [chatId]: { ...curr, thoughtText: accumulatedThought } }
                : prev;
            });
          } else if (evt.type === 'delta' && typeof evt.text === 'string') {
            accumulatedAnswer += evt.text;
            setStreamingByChat((prev) => {
              const curr = prev[chatId];
              return curr
                ? { ...prev, [chatId]: { ...curr, answerText: accumulatedAnswer } }
                : prev;
            });
          } else if (evt.type === 'done') {
            finalPayload = evt as DoneStreamPayload;
          } else if (evt.type === 'error') {
            if (evt.code === 410) {
              setVideos((prev) =>
                prev.map((v) =>
                  v.id === activeVideo.id ? { ...v, state: 'EXPIRED' } : v
                )
              );
            }
            throw new Error(String(evt.message || 'Error durante el análisis.'));
          }
        }
      }

      const finalAnswer = finalPayload?.answer || accumulatedAnswer;
      if (finalAnswer.trim()) {
        const newRecord: AnalysisQueryRecord = {
          id: `ans_${crypto.randomUUID()}`,
          chatId,
          videoId: activeVideo.id,
          videoTitle: activeVideo.displayName,
          scope: requestScope,
          startTimecode: requestStartTc,
          endTimecode: requestEndTc,
          startOffset,
          endOffset,
          fps: settings.fps,
          thinkingLevel: settings.thinkingLevel,
          resolution: settings.resolution,
          processingMode: settings.processingMode,
          contentLayersMode: settings.contentLayersMode,
          roleId: currentRole,
          comparedVideoTitle: compared?.displayName,
          prompt,
          answer: finalAnswer,
          thoughtSummary:
            finalPayload?.thoughtSummary || accumulatedThought.trim() || undefined,
          model: finalPayload?.model || settings.model,
          interactionId: finalPayload?.interactionId,
          usage: finalPayload?.usage,
          createdAt: new Date().toISOString(),
          citations: finalPayload?.citations || [],
        };

        setChatState((prev) => ({
          chats: prev.chats.map((c) =>
            c.id === chatId
              ? {
                  ...c,
                  lastInteractionId:
                    finalPayload?.interactionId || c.lastInteractionId,
                  lastVideoContextKey:
                    finalPayload?.videoContextKey || c.lastVideoContextKey,
                }
              : c
          ),
          analyses: [newRecord, ...prev.analyses],
        }));
      }
    } catch (err: unknown) {
      if (abortController.signal.aborted) {
        if (accumulatedAnswer.trim().length > 20) {
          const partialRecord: AnalysisQueryRecord = {
            id: `ans_${crypto.randomUUID()}`,
            chatId,
            videoId: activeVideo.id,
            videoTitle: activeVideo.displayName,
            scope: requestScope,
            startTimecode: requestStartTc,
            endTimecode: requestEndTc,
            startOffset,
            endOffset,
            fps: settings.fps,
            thinkingLevel: settings.thinkingLevel,
            resolution: settings.resolution,
            processingMode: settings.processingMode,
            contentLayersMode: settings.contentLayersMode,
            roleId: currentRole,
            comparedVideoTitle: compared?.displayName,
            prompt,
            answer: `${accumulatedAnswer.trim()}\n\n*(Respuesta detenida por la usuaria)*`,
            thoughtSummary: accumulatedThought.trim() || undefined,
            model: settings.model,
            createdAt: new Date().toISOString(),
            citations: [],
          };
          setChatState((prev) => ({
            ...prev,
            analyses: [partialRecord, ...prev.analyses],
          }));
        }
      } else {
        setChatErrors((prev) => ({
          ...prev,
          [chatId]: formatAnalysisErrorMessage(err),
        }));
      }
    } finally {
      pendingQueries.current.delete(chatId);
      streamAbortControllers.current.delete(chatId);
      setPendingChatIds((prev) => prev.filter((id) => id !== chatId));
      setStreamingByChat((prev) => {
        const next = { ...prev };
        delete next[chatId];
        return next;
      });
    }
  };

  const handleDeleteAnalysis = (analysisId: string) => {
    setChatState((prev) => ({
      ...prev,
      analyses: prev.analyses.filter((a) => a.id !== analysisId),
    }));
  };

  const handleCreateChat = () => {
    if (!activeVideo) return;
    const chat: VideoChat = {
      id: `chat_${crypto.randomUUID()}`,
      videoId: activeVideo.id,
      title: 'Nuevo chat',
      roleId,
      createdAt: new Date().toISOString(),
    };
    setChatState((prev) => ({ ...prev, chats: [chat, ...prev.chats] }));
    setActiveChatByVideo((prev) => ({ ...prev, [activeVideo.id]: chat.id }));
    setErrorBanner(null);
  };

  const handleDeleteChat = () => {
    if (!activeChat || pendingQueries.current.has(activeChat.id)) return;
    setChatState((prev) => ({
      chats: prev.chats.filter((chat) => chat.id !== activeChat.id),
      analyses: prev.analyses.filter((item) => item.chatId !== activeChat.id),
    }));
    setChatErrors((prev) => ({ ...prev, [activeChat.id]: null }));
  };

  const handleGenerateBreakdown = async () => {
    if (!activeVideo) return;

    setIsGeneratingBreakdown(true);
    setErrorBanner(null);

    try {
      const res = await fetch('/api/analyze/breakdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: activeVideo.name,
          fileUri: activeVideo.uri,
          model: settings.model,
          fps: settings.fps,
          thinkingLevel: settings.thinkingLevel === 'xhigh' ? 'high' : settings.thinkingLevel,
          resolution: settings.resolution,
        }),
      });

      const parsed = await safeParseJsonResponse<{
        error?: string;
        scenes?: VideoSceneItem[];
      }>(res, 'Escenas');

      if (!parsed.ok || !parsed.data) {
        if (res.status === 410) {
          setVideos((prev) =>
            prev.map((v) =>
              v.id === activeVideo.id ? { ...v, state: 'EXPIRED' } : v
            )
          );
        }
        throw new Error(
          parsed.error ||
            parsed.data?.error ||
            'No se han podido detectar las escenas.'
        );
      }

      if (Array.isArray(parsed.data.scenes) && parsed.data.scenes.length > 0) {
        const detected = parsed.data.scenes;
        setBreakdownsByVideo((prev) => {
          const updated = { ...prev, [activeVideo.id]: detected };
          saveBreakdownsMapToLocalStorage(updated);
          return updated;
        });
        setLowerTab('scenes');
        setStatusNotice(
          `Se han detectado ${detected.length} escenas con su paleta cromática y notas de dirección.`
        );
      }
    } catch (err: unknown) {
      setErrorBanner(formatAnalysisErrorMessage(err));
    } finally {
      setIsGeneratingBreakdown(false);
    }
  };

  const handleDeleteVideo = async (video: UploadedGeminiVideo) => {
    setConfirmDeleteVideoId(null);
    try {
      if (video.name && !isVideoExpired(video)) {
        await fetch(
          `/api/files/status?name=${encodeURIComponent(video.name)}`,
          { method: 'DELETE' }
        );
      }
    } catch {
      // Ignore remote deletion errors
    }

    await deleteLocalVideoHandle(video.id);
    await deleteDraft(video.id).catch(() => undefined);

    const remaining = videos.filter((v) => v.id !== video.id);
    const purged = purgeVideoDataFromState({
      videoId: video.id,
      videoName: video.name,
      chatState,
      breakdowns: breakdownsByVideo,
      briefs: briefsByVideo,
    });

    setVideos(remaining);
    saveVideosToLocalStorage(remaining);
    setChatState(purged.chatState);
    setBreakdownsByVideo(purged.breakdowns);
    saveBreakdownsMapToLocalStorage(purged.breakdowns);
    setBriefsByVideo(purged.briefs);
    saveProjectBriefsMap(purged.briefs);

    if (comparedVideoId === video.id) setComparedVideoId(null);

    if (activeVideoId === video.id || activeVideo?.id === video.id) {
      setActiveVideoId(remaining[0]?.id || null);
      setCurrentTimeSec(0);
      setSeekRequest(null);
      setScope('full');
    }
  };

  const handleOpenUploadNew = () => {
    setRenewTargetVideo(null);
    setIsUploadModalOpen(true);
  };

  const handleOpenRenewVideo = (video: UploadedGeminiVideo) => {
    setRenewTargetVideo(video);
    setIsUploadModalOpen(true);
  };

  const handleUploadComplete = (uploadedVideo: UploadedGeminiVideo) => {
    if (renewTargetVideo) {
      const rebound = rebindExpiredVideoInState({
        targetVideoId: renewTargetVideo.id,
        replacement: uploadedVideo,
        videos,
        chatState,
      });
      setVideos(rebound.videos);
      setChatState(rebound.chatState);
      setActiveVideoId(renewTargetVideo.id);
      setStatusNotice(
        `«${renewTargetVideo.displayName}» renovado por 48 horas. Todos tus chats y escenas siguen intactos.`
      );
      setRenewTargetVideo(null);
      return;
    }

    setVideos((prev) => [
      uploadedVideo,
      ...prev.filter((v) => v.name !== uploadedVideo.name),
    ]);
    setActiveVideoId(uploadedVideo.id);
    setCurrentTimeSec(0);
    setSeekRequest(null);
    setScope('full');
    const dur = uploadedVideo.durationSeconds || 60;
    setStartTimecode('00:00');
    setEndTimecode(formatSecondsToTimecode(dur));
    setStatusNotice(
      `«${uploadedVideo.displayName}» está listo en sala de visionado. Elige un rol de cineasta y haz tu primera pregunta.`
    );
  };

  const slugName = (activeVideo?.displayName || 'cortometraje')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 48);

  const handleExportMarkdown = () => {
    if (!activeVideo) return;
    const md = buildCritiqueMarkdownReport({
      video: activeVideo,
      brief: activeBrief,
      chatTitle: activeChat?.title,
      analyses: activeAnalyses,
      scenes,
    });
    triggerFileDownload(`${slugName}_critica.md`, md, 'text/markdown;charset=utf-8');
  };

  const handleExportDaVinciCsv = () => {
    if (!activeVideo) return;
    const csv = buildDaVinciMarkersCsv(timelineMarkers, 24);
    triggerFileDownload(
      `${slugName}_marcadores_resolve.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const handleExportEdl = () => {
    if (!activeVideo) return;
    const edl = buildEdlMarkers(activeVideo.displayName, timelineMarkers, 24);
    triggerFileDownload(`${slugName}_marcadores.edl`, edl, 'text/plain;charset=utf-8');
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Compact single-line header */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-[#0b0c10]/85 border-b border-white/5">
        <div className="max-w-[1640px] mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center shrink-0">
              <Film className="w-5 h-5 text-amber-400" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-lg sm:text-xl font-semibold text-white tracking-tight truncate">
                KinoScope Studio
              </h1>
              <p className="text-xs text-zinc-400 hidden sm:block truncate">
                Sala de visionado y crítica cinematográfica con Gemini 4
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenUploadNew}
            className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-full bg-amber-400 text-zinc-950 text-xs sm:text-sm font-semibold hover:bg-amber-300 transition-colors shadow-sm shrink-0"
          >
            <Upload className="w-4 h-4" />
            <span className="hidden sm:inline">Subir cortometraje</span>
            <span className="sm:hidden">Subir</span>
          </button>
        </div>
      </header>

      {/* Main workspace */}
      <main className="flex-1 max-w-[1640px] w-full mx-auto px-4 sm:px-6 py-5 space-y-4">
        {statusNotice && (
          <div className="kino-fade-in flex items-center justify-between gap-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-2.5 text-xs sm:text-sm text-emerald-100">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{statusNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              aria-label="Cerrar aviso"
              className="text-emerald-200/70 hover:text-white text-xs"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Clean empty state when no short films are uploaded yet */}
        {!activeVideo ? (
          <section className="mx-auto max-w-2xl py-10 sm:py-16">
            <div className="rounded-3xl border border-white/10 bg-[#13151b] p-8 sm:p-12 text-center shadow-2xl space-y-6">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-400/12 border border-amber-400/25">
                <Film className="h-8 w-8 text-amber-400" />
              </div>
              <div className="space-y-2.5">
                <h2 className="font-display text-3xl sm:text-4xl font-semibold text-white tracking-tight">
                  Tu sala de crítica profesional
                </h2>
                <p className="mx-auto max-w-lg text-sm sm:text-base text-zinc-400 leading-relaxed">
                  Sube tu cortometraje para recibir notas honestas de dirección, montaje, fotografía, sonido y guion con citas exactas por código de tiempo.
                </p>
              </div>
              <div>
                <button
                  type="button"
                  onClick={handleOpenUploadNew}
                  className="inline-flex items-center gap-2.5 rounded-full bg-amber-400 px-7 py-3.5 text-sm font-semibold text-zinc-950 hover:bg-amber-300 transition-colors shadow-lg shadow-amber-400/15"
                >
                  <Upload className="h-4 w-4" />
                  <span>Subir mi cortometraje</span>
                </button>
              </div>
              <p className="text-xs text-zinc-500">
                Compatible con MP4, MOV, WebM y AVI hasta 2 GB · También puedes adjuntar el guion (PDF o TXT) y exportar marcadores a DaVinci Resolve o Premiere.
              </p>
            </div>
          </section>
        ) : (
          <>
            {/* Film library selector strip */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {videos.map((vid) => {
                const isSelected = vid.id === activeVideo.id;
                const expired = isVideoExpired(vid);
                const remaining = formatTimeRemaining(vid.expirationTime);
                const chatCount = chats.filter((c) => c.videoId === vid.id).length;
                const confirmingDelete = confirmDeleteVideoId === vid.id;

                return (
                  <div
                    key={vid.id}
                    className={`inline-flex items-center gap-1.5 pl-3.5 pr-2 py-1.5 rounded-full border text-xs transition-colors shrink-0 ${
                      isSelected
                        ? 'border-amber-400/60 bg-amber-400/15 text-white'
                        : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:border-white/20'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectVideo(vid)}
                      className="inline-flex items-center gap-2 text-left"
                    >
                      <Film className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="font-medium max-w-[180px] truncate">
                        {vid.displayName}
                      </span>
                      {expired ? (
                        <span className="text-[11px] text-amber-300">
                          Caducado
                        </span>
                      ) : remaining ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400 tabular-nums">
                          <Clock className="w-3 h-3" />
                          {remaining}
                        </span>
                      ) : null}
                      {chatCount > 0 && (
                        <span className="text-[11px] text-zinc-400 tabular-nums">
                          · {chatCount}
                        </span>
                      )}
                    </button>

                    {expired && (
                      <button
                        type="button"
                        onClick={() => handleOpenRenewVideo(vid)}
                        title="Renovar vídeo conservando chats"
                        className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-400 hover:text-zinc-950 transition-colors inline-flex items-center gap-1"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Renovar</span>
                      </button>
                    )}

                    {confirmingDelete ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => void handleDeleteVideo(vid)}
                          className="font-semibold text-rose-200 hover:text-white"
                        >
                          Borrar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteVideoId(null)}
                          aria-label="Cancelar"
                          className="text-zinc-300 hover:text-white"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteVideoId(vid.id)}
                        aria-label={`Quitar ${vid.displayName}`}
                        title="Eliminar vídeo y sus chats"
                        className="p-1 rounded-full text-zinc-400 hover:text-rose-400 hover:bg-white/5 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={handleOpenUploadNew}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-dashed border-white/15 hover:border-amber-400/50 text-xs text-zinc-300 hover:text-amber-200 transition-colors shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Otro corte</span>
              </button>
            </div>

            {/* Compact controls bar: Presets + Advanced Popover */}
            <AnalysisSettingsPanel
              settings={settings}
              onChange={handleSettingsChange}
              disabled={pendingChatIds.length > 0 || isGeneratingBreakdown}
              sampledDuration={
                scope === 'scene'
                  ? normalizedRange.endSec - normalizedRange.startSec
                  : activeDurationSec
              }
              scope={scope}
            />

            {/* Optional collapsible Project Brief & Script drawer */}
            <ProjectContextDrawer
              brief={activeBrief}
              onChange={handleUpdateBrief}
              disabled={isAnalyzing}
            />

            <MontageProvider
              key={activeVideo.id + (activeVideo.localObjectUrl || '')}
              video={activeVideo}
              onOpen={() => setLowerTab('montage')}
              visible={lowerTab === 'montage'}
              seekNonce={seekRequest?.nonce}
            >
            {/* Primary screening room grid: Monitor + Critique Chat */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div
                className={
                  isChatExpanded
                    ? 'lg:col-span-5 space-y-4'
                    : 'lg:col-span-7 space-y-4'
                }
              >
                <MontageMonitor>
                <CinemaMonitor
                  key={activeVideo.id}
                  video={activeVideo}
                  scenes={scenes}
                  currentTimeSec={currentTimeSec}
                  seekRequest={seekRequest}
                  onTimeChange={setCurrentTimeSec}
                  scope={scope}
                  startSec={normalizedRange.startSec}
                  endSec={normalizedRange.endSec}
                  onRangeChange={handleRangeChange}
                  onDurationDetected={handleDurationDetected}
                  onAttachLocalVideoFile={handleAttachLocalVideoFile}
                  hasSavedLocalHandle={!activeVideo.localObjectUrl && hasSavedHandle}
                  onReconnectSavedHandle={() => void handleReconnectSavedHandle()}
                  onOpenUpload={handleOpenUploadNew}
                  onRenewExpiredVideo={handleOpenRenewVideo}
                  isGeneratingBreakdown={isGeneratingBreakdown}
                  onGenerateBreakdown={handleGenerateBreakdown}
                  disableGlobalShortcuts={isUploadModalOpen}
                />
                </MontageMonitor>
              </div>

              <div
                className={`${
                  isChatExpanded ? 'lg:col-span-7' : 'lg:col-span-5'
                } h-[560px] lg:h-[min(640px,72vh)]`}
              >
                <AnalysisInspector
                  key={activeChat?.id || 'no-chat'}
                  activeVideoId={activeVideo.id}
                  activeVideoTitle={activeVideo.displayName}
                  isVideoExpired={isVideoExpired(activeVideo)}
                  currentTimeSec={currentTimeSec}
                  scope={scope}
                  startTimecode={normalizedRange.startTimecode}
                  endTimecode={normalizedRange.endTimecode}
                  maxDurationSec={activeDurationSec}
                  roleId={roleId}
                  onRoleChange={handleRoleChange}
                  comparableVideos={comparableVideos}
                  comparedVideoId={comparedVideoId}
                  onComparedVideoChange={setComparedVideoId}
                  isAnalyzing={isAnalyzing}
                  streamingTurn={activeStreamingTurn}
                  errorBanner={
                    (activeChat && chatErrors[activeChat.id]) || errorBanner
                  }
                  onSubmitQuery={handleSubmitQuery}
                  onStopStreaming={handleStopStreaming}
                  onClearScope={() => setScope('full')}
                  analyses={activeAnalyses}
                  chats={videoChats}
                  activeChatId={activeChat?.id}
                  onCreateChat={handleCreateChat}
                  onSelectChat={(chatId) => {
                    setActiveChatByVideo((prev) => ({
                      ...prev,
                      [activeVideo.id]: chatId,
                    }));
                    setErrorBanner(null);
                  }}
                  onDeleteAnalysis={handleDeleteAnalysis}
                  onDeleteChat={handleDeleteChat}
                  onSeekToTimestamp={handleSeek}
                  onScopeRange={handleScopeRange}
                  onExportMarkdown={handleExportMarkdown}
                  onExportDaVinciCsv={handleExportDaVinciCsv}
                  onExportEdl={handleExportEdl}
                  isExpanded={isChatExpanded}
                  onToggleExpand={() => setIsChatExpanded((v) => !v)}
                  queryInputRef={queryInputRef}
                />
              </div>
            </div>

            {/* Lower Studio Strip: Timeline & Scenes tabs */}
            <div className="space-y-3 pt-1">
              <div
                role="tablist"
                aria-label="Herramientas de estructura"
                className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-[#13151b] p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={lowerTab === 'timeline'}
                  onClick={() => setLowerTab('timeline')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    lowerTab === 'timeline'
                      ? 'bg-amber-400/15 text-amber-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Layers3 className="h-3.5 w-3.5" />
                  <span>Línea de tiempo</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={lowerTab === 'scenes'}
                  onClick={() => setLowerTab('scenes')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors tabular-nums ${
                    lowerTab === 'scenes'
                      ? 'bg-amber-400/15 text-amber-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <ListVideo className="h-3.5 w-3.5" />
                  <span>
                    Desglose de escenas
                    {scenes.length > 0 ? ` (${scenes.length})` : ''}
                  </span>
                </button>
                <button
                  type="button" role="tab" aria-selected={lowerTab === 'montage'}
                  onClick={() => setLowerTab('montage')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${lowerTab === 'montage' ? 'bg-amber-400/15 text-amber-200' : 'text-zinc-400 hover:text-zinc-200'}`}
                >
                  <Scissors className="w-3.5 h-3.5" /> Montaje
                </button>
              </div>

              {lowerTab === 'montage' ? <MontagePanel /> : lowerTab === 'timeline' ? (
                <VideoTimeline
                  key={activeVideo.id}
                  video={activeVideo}
                  scenes={scenes}
                  chatMarkers={timelineMarkers}
                  currentTimeSec={currentTimeSec}
                  scope={scope}
                  startSec={normalizedRange.startSec}
                  endSec={normalizedRange.endSec}
                  onTimeChange={handleSeek}
                  onScopeChange={setScope}
                  onRangeChange={handleRangeChange}
                  onSelectScene={handleSelectSceneRange}
                  onAskSelection={() => {
                    queryInputRef.current?.focus();
                    queryInputRef.current?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'center',
                    });
                  }}
                />
              ) : (
                <SceneBreakdownTable
                  scenes={scenes}
                  onSeekToScene={handleSeek}
                  onScopeToScene={handleSelectSceneRange}
                  currentTimeSec={currentTimeSec}
                  isGenerating={isGeneratingBreakdown}
                  isVideoExpired={isVideoExpired(activeVideo)}
                  onGenerateBreakdown={handleGenerateBreakdown}
                />
              )}
            </div>
            </MontageProvider>
          </>
        )}
      </main>

      <FileUploadModal
        isOpen={isUploadModalOpen}
        renewTargetVideo={renewTargetVideo}
        onClose={() => {
          setIsUploadModalOpen(false);
          setRenewTargetVideo(null);
        }}
        onUploadComplete={handleUploadComplete}
      />
    </div>
  );
}
