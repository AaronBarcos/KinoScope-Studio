'use client';

import React, { useRef, useState } from 'react';
import {
  Upload,
  X,
  FileVideo,
  AlertCircle,
  Loader2,
  Clock,
  RefreshCw,
} from 'lucide-react';
import {
  computeNextUploadChunk,
  DEFAULT_CHUNK_SIZE_BYTES,
  formatAnalysisErrorMessage,
  formatByteSize,
  formatFriendlyDuration,
  GEMINI_UPLOAD_CHUNK_GRANULARITY_BYTES,
  type GeminiUploadedFileMetadata,
  parseGeminiUploadedFilePayload,
  probeLocalVideoMetadata,
  resolveUploadChunkSize,
  safeParseJsonResponse,
  UploadedGeminiVideo,
  validateVideoFile,
} from '@/lib/video-utils';
import {
  type BrowserFileSystemFileHandle,
  pickVideoWithHandle,
  saveLocalVideoHandle,
  supportsFileSystemPicker,
} from '@/lib/local-file-handles';

interface FileUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUploadComplete: (video: UploadedGeminiVideo) => void;
  /** When set, uploads a fresh File API copy to renew this expired video preserving all chats. */
  renewTargetVideo?: UploadedGeminiVideo | null;
}

type GeminiFileResponse = {
  name?: string;
  displayName?: string;
  uri?: string;
  mimeType?: string;
  sizeBytes?: number;
  state?: UploadedGeminiVideo['state'];
  durationSeconds?: number;
  expirationTime?: string;
};

const MAX_CHUNK_RETRIES = 4;
const MAX_POLL_ATTEMPTS = 180;
const MAX_CONSECUTIVE_POLL_ERRORS = 5;
const CHUNK_TIMEOUT_MS = 180_000;

interface DirectChunkResult {
  status: number;
  uploadStatus: string;
  responseText: string;
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new Error('AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function uploadChunkDirectToGemini(params: {
  uploadUrl: string;
  blob: Blob;
  offset: number;
  isFinal: boolean;
  signal: AbortSignal;
  onProgress: (loadedBytes: number) => void;
}): Promise<DirectChunkResult> {
  return new Promise((resolve, reject) => {
    if (params.signal.aborted) {
      reject(new Error('AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
    };
    const cleanup = () => {
      params.signal.removeEventListener('abort', onAbort);
    };

    params.signal.addEventListener('abort', onAbort, { once: true });

    xhr.open('POST', params.uploadUrl, true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-Goog-Upload-Offset', String(params.offset));
    xhr.setRequestHeader(
      'X-Goog-Upload-Command',
      params.isFinal ? 'upload, finalize' : 'upload'
    );

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        params.onProgress(event.loaded);
      }
    };

    xhr.onload = () => {
      cleanup();
      resolve({
        status: xhr.status,
        uploadStatus:
          xhr.getResponseHeader('x-goog-upload-status')?.toLowerCase() || '',
        responseText: xhr.responseText || '',
      });
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new Error(
          'Se perdió la conexión durante la transferencia directa a Gemini.'
        )
      );
    };

    xhr.onabort = () => {
      cleanup();
      reject(new Error('AbortError'));
    };

    xhr.ontimeout = () => {
      cleanup();
      reject(new Error('Tiempo de espera agotado al enviar un bloque a Gemini.'));
    };

    xhr.timeout = CHUNK_TIMEOUT_MS;
    xhr.send(params.blob);
  });
}

async function queryGeminiUploadStatus(
  uploadUrl: string,
  signal: AbortSignal
): Promise<{
  ok: boolean;
  status: number;
  uploadStatus: string;
  receivedBytes: number | null;
  bodyText: string;
}> {
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Command': 'query',
    },
    signal,
  });
  const uploadStatus =
    res.headers.get('x-goog-upload-status')?.toLowerCase() || '';
  const rawReceived = res.headers.get('x-goog-upload-size-received');
  const parsedReceived =
    rawReceived !== null && rawReceived !== '' ? Number(rawReceived) : NaN;
  const bodyText = await res.text().catch(() => '');

  return {
    ok: res.ok,
    status: res.status,
    uploadStatus,
    receivedBytes:
      Number.isFinite(parsedReceived) && parsedReceived >= 0
        ? parsedReceived
        : null,
    bodyText,
  };
}

export function FileUploadModal({
  isOpen,
  onClose,
  onUploadComplete,
  renewTargetVideo = null,
}: FileUploadModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedHandle, setSelectedHandle] =
    useState<BrowserFileSystemFileHandle | null>(null);
  const [probedMeta, setProbedMeta] = useState<{
    durationSeconds?: number;
    aspectRatio?: string;
  }>({});
  const [error, setError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [uploadedBytes, setUploadedBytes] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeSessionRef = useRef<{
    uploadUrl: string;
    uploadToken: string;
  } | null>(null);

  if (!isOpen) return null;

  const isRenewMode = Boolean(renewTargetVideo);

  const reset = () => {
    setSelectedFile(null);
    setSelectedHandle(null);
    setProbedMeta({});
    setError(null);
    setProgressPct(0);
    setUploadedBytes(0);
    setStatusMessage('');
    abortControllerRef.current = null;
    activeSessionRef.current = null;
  };

  const handleClose = () => {
    if (isUploading) return;
    reset();
    onClose();
  };

  const handleCancelUpload = () => {
    abortControllerRef.current?.abort();
    const session = activeSessionRef.current;
    if (session) {
      void fetch('/api/files/upload?action=cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(session),
      }).catch(() => {});
    }
    setIsUploading(false);
    setStatusMessage('');
    setError('Subida cancelada.');
  };

  const handleFileSelect = async (
    file: File | null,
    handle: BrowserFileSystemFileHandle | null = null
  ) => {
    setError(null);
    setProbedMeta({});
    if (!file) {
      setSelectedFile(null);
      setSelectedHandle(null);
      return;
    }
    const check = validateVideoFile({
      name: file.name,
      size: file.size,
      type: file.type,
    });
    if (!check.valid) {
      setSelectedFile(null);
      setSelectedHandle(null);
      setError(check.error || 'Este archivo no es un vídeo válido.');
      return;
    }
    setSelectedFile(file);
    setSelectedHandle(handle);
    setProbedMeta(await probeLocalVideoMetadata(file));
  };

  const handleBrowseClick = async () => {
    if (isUploading) return;
    if (supportsFileSystemPicker()) {
      const picked = await pickVideoWithHandle();
      if (picked) {
        await handleFileSelect(picked.file, picked.handle || null);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const waitUntilReady = async (
    fileName: string,
    signal: AbortSignal
  ): Promise<GeminiFileResponse> => {
    let consecutiveErrors = 0;

    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
      if (signal.aborted) throw new Error('AbortError');
      try {
        const res = await fetch(
          `/api/files/status?name=${encodeURIComponent(fileName)}`,
          { signal }
        );
        const parsed = await safeParseJsonResponse<{
          file?: GeminiFileResponse;
        }>(res, 'Estado del vídeo');
        if (!parsed.ok || !parsed.data?.file) {
          throw new Error(
            parsed.error || 'No se pudo comprobar el estado del vídeo.'
          );
        }
        consecutiveErrors = 0;
        const file = parsed.data.file;
        if (file.state === 'ACTIVE') return file;
        if (file.state === 'FAILED' || file.state === 'EXPIRED') {
          throw new Error(
            'Gemini no ha podido procesar este vídeo. Prueba a exportarlo en MP4 (H.264) e inténtalo de nuevo.'
          );
        }
      } catch (pollErr: unknown) {
        if (signal.aborted) throw new Error('AbortError');
        const msg = pollErr instanceof Error ? pollErr.message : String(pollErr);
        if (msg.includes('no ha podido procesar este vídeo')) {
          throw pollErr;
        }
        consecutiveErrors++;
        if (consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
          throw pollErr;
        }
      }
      await waitWithAbort(2500, signal);
    }
    throw new Error(
      'El vídeo está tardando demasiado en prepararse. Inténtalo de nuevo en unos minutos.'
    );
  };

  const handleStartUpload = async () => {
    if (!selectedFile) return;
    const check = validateVideoFile({
      name: selectedFile.name,
      size: selectedFile.size,
      type: selectedFile.type,
    });
    if (!check.valid) {
      setError(check.error || 'Este archivo no es un vídeo válido.');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      setError(null);
      setIsUploading(true);
      setProgressPct(1);
      setUploadedBytes(0);
      setStatusMessage('Preparando conexión con Gemini…');

      const displayName = renewTargetVideo?.displayName || selectedFile.name;
      const mimeType =
        check.normalizedMimeType || selectedFile.type || 'video/mp4';

      // 1. Start stateless resumable upload session on server (keeps GEMINI_API_KEY private
      //    and forwards browser Origin so Google enables direct CORS uploads).
      const startRes = await fetch('/api/files/upload?action=start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType,
          displayName,
          sizeBytes: selectedFile.size,
        }),
        signal: controller.signal,
      });
      const startParsed = await safeParseJsonResponse<{
        uploadUrl?: string;
        uploadToken?: string;
        chunkGranularity?: number;
        error?: string;
      }>(startRes, 'Inicio de subida');

      if (
        !startParsed.ok ||
        !startParsed.data?.uploadUrl ||
        !startParsed.data?.uploadToken
      ) {
        throw new Error(
          startParsed.error || 'No se pudo iniciar la subida resumable.'
        );
      }

      const { uploadUrl, uploadToken, chunkGranularity } = startParsed.data;
      activeSessionRef.current = { uploadUrl, uploadToken };

      const granularity =
        typeof chunkGranularity === 'number' &&
        Number.isFinite(chunkGranularity) &&
        chunkGranularity > 0
          ? Math.floor(chunkGranularity)
          : GEMINI_UPLOAD_CHUNK_GRANULARITY_BYTES;
      const chunkSize = resolveUploadChunkSize(
        granularity,
        DEFAULT_CHUNK_SIZE_BYTES
      );

      // 2. Upload directly from browser -> Gemini File API in >= 8 MiB aligned chunks (16 MiB default)
      //    with live XHR progress and Scotty `query` offset recovery on transient failures.
      let geminiFile: GeminiUploadedFileMetadata | GeminiFileResponse | null = null;
      let offset = 0;
      let consecutiveFailures = 0;

      setStatusMessage('Subiendo tu cortometraje directamente a Gemini…');

      while (offset < selectedFile.size && !geminiFile) {
        if (controller.signal.aborted) throw new Error('AbortError');

        const chunk = computeNextUploadChunk(
          offset,
          selectedFile.size,
          chunkSize,
          granularity
        );
        if (!chunk) break;

        const slice = selectedFile.slice(chunk.start, chunk.end);

        try {
          const result = await uploadChunkDirectToGemini({
            uploadUrl,
            blob: slice,
            offset: chunk.start,
            isFinal: chunk.isFinal,
            signal: controller.signal,
            onProgress: (loadedBytes) => {
              const transferred = Math.min(chunk.end, chunk.start + loadedBytes);
              setUploadedBytes(transferred);
              setProgressPct(
                Math.max(
                  1,
                  Math.min(89, Math.round((transferred / selectedFile.size) * 89))
                )
              );
            },
          });

          if (result.status < 200 || result.status >= 300) {
            const detail = result.responseText.trim().slice(0, 160);
            const err = new Error(
              `Error al transferir un bloque a Gemini (HTTP ${result.status}${detail ? `: ${detail}` : ''}).`
            );
            (err as Error & { status?: number }).status = result.status;
            throw err;
          }

          if (chunk.isFinal) {
            let parsedJson: unknown = null;
            try {
              parsedJson = JSON.parse(result.responseText);
            } catch {
              parsedJson = null;
            }
            const normalized = parseGeminiUploadedFilePayload(parsedJson, {
              displayName,
              mimeType,
              sizeBytes: selectedFile.size,
            });
            if (!normalized) {
              throw new Error(
                'Gemini completó la transferencia pero no devolvió metadatos del archivo.'
              );
            }
            geminiFile = normalized;
          }

          offset = chunk.end;
          consecutiveFailures = 0;
          setUploadedBytes(offset);
          setProgressPct(
            Math.max(
              1,
              Math.min(90, Math.round((offset / selectedFile.size) * 90))
            )
          );
          setStatusMessage('Subiendo tu cortometraje directamente a Gemini…');
        } catch (chunkErr: unknown) {
          if (controller.signal.aborted) throw chunkErr;

          const errStatus = (chunkErr as { status?: number } | null)?.status;
          if (errStatus === 404 || errStatus === 410) {
            throw new Error(
              'La sesión de subida expiró en Gemini. Vuelve a iniciar la subida.'
            );
          }

          consecutiveFailures++;
          if (consecutiveFailures >= MAX_CHUNK_RETRIES) {
            throw chunkErr;
          }

          setStatusMessage(
            `Reconectando y verificando progreso… (${consecutiveFailures}/${MAX_CHUNK_RETRIES - 1})`
          );
          await waitWithAbort(1000 * consecutiveFailures, controller.signal);

          // Query Google's resumable session so retries resume from the exact committed byte offset
          try {
            const q = await queryGeminiUploadStatus(uploadUrl, controller.signal);
            if (
              q.status === 404 ||
              q.status === 410 ||
              q.uploadStatus === 'cancelled'
            ) {
              throw new Error(
                'La sesión de subida expiró en Gemini. Vuelve a iniciar la subida.'
              );
            }
            if (q.uploadStatus === 'final') {
              let parsedFinal: unknown = null;
              try {
                parsedFinal = JSON.parse(q.bodyText);
              } catch {
                parsedFinal = null;
              }
              const recovered = parseGeminiUploadedFilePayload(parsedFinal, {
                displayName,
                mimeType,
                sizeBytes: selectedFile.size,
              });
              if (recovered) {
                geminiFile = recovered;
                offset = selectedFile.size;
                setUploadedBytes(selectedFile.size);
                setProgressPct(90);
                break;
              }
            }
            if (
              q.ok &&
              q.uploadStatus === 'active' &&
              q.receivedBytes !== null &&
              q.receivedBytes > offset
            ) {
              offset = q.receivedBytes;
              consecutiveFailures = 0;
              setUploadedBytes(offset);
              setProgressPct(
                Math.max(
                  1,
                  Math.min(90, Math.round((offset / selectedFile.size) * 90))
                )
              );
            }
          } catch (queryErr: unknown) {
            if (controller.signal.aborted) throw queryErr;
            if (
              queryErr instanceof Error &&
              queryErr.message.includes('sesión de subida expiró')
            ) {
              throw queryErr;
            }
            // If query itself hit a transient blip, retry current offset on next iteration
          }
        }
      }

      activeSessionRef.current = null;

      if (!geminiFile?.name) {
        throw new Error('Gemini no devolvió la referencia del archivo subido.');
      }

      if (geminiFile.state !== 'ACTIVE') {
        setStatusMessage('La IA está procesando imagen y audio…');
        setProgressPct(93);
        geminiFile = {
          ...geminiFile,
          ...(await waitUntilReady(geminiFile.name, controller.signal)),
        };
      }

      setProgressPct(100);

      const finalVideoId = renewTargetVideo?.id || geminiFile.name!;
      if (selectedHandle) {
        await saveLocalVideoHandle(finalVideoId, selectedHandle);
      }

      onUploadComplete({
        id: finalVideoId,
        name: geminiFile.name!,
        displayName: geminiFile.displayName || displayName,
        uri: geminiFile.uri || '',
        mimeType: geminiFile.mimeType || mimeType,
        sizeBytes: selectedFile.size,
        state: 'ACTIVE',
        durationSeconds:
          probedMeta.durationSeconds || geminiFile.durationSeconds,
        aspectRatio: probedMeta.aspectRatio,
        localObjectUrl: URL.createObjectURL(selectedFile),
        expirationTime: geminiFile.expirationTime,
        createdAt: renewTargetVideo?.createdAt || new Date().toISOString(),
      });
      setIsUploading(false);
      reset();
      onClose();
    } catch (err: unknown) {
      setIsUploading(false);
      if (!controller.signal.aborted) {
        setError(formatAnalysisErrorMessage(err));
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={handleClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="kino-fade-in w-full max-w-lg rounded-3xl border border-white/10 bg-[#15171e] p-6 sm:p-7 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="upload-modal-title"
              className="font-display text-2xl font-semibold text-white"
            >
              {isRenewMode
                ? 'Renovar cortometraje'
                : 'Sube tu cortometraje'}
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              {isRenewMode
                ? `Vuelve a subir «${renewTargetVideo?.displayName}» para seguir conversando conservando todos tus chats y escenas.`
                : 'Se sube directamente a la File API de Gemini (sin límites de disco) para analizarlo con precisión.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isUploading}
            aria-label="Cerrar"
            className="p-2 -m-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/5 transition-colors disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => void handleBrowseClick()}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !isUploading) {
              e.preventDefault();
              void handleBrowseClick();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (!isUploading && e.dataTransfer.files?.[0]) {
              void handleFileSelect(e.dataTransfer.files[0], null);
            }
          }}
          className={`mt-6 cursor-pointer rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
            isDragging
              ? 'border-amber-400 bg-amber-400/5'
              : 'border-white/10 hover:border-amber-400/50 bg-white/[0.02]'
          } ${isUploading ? 'pointer-events-none opacity-70' : ''}`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            onChange={(e) =>
              void handleFileSelect(e.target.files?.[0] || null, null)
            }
            className="sr-only"
          />
          {selectedFile ? (
            <div className="space-y-2">
              <FileVideo className="w-10 h-10 text-amber-400 mx-auto" />
              <p className="text-base font-medium text-zinc-100 break-all">
                {selectedFile.name}
              </p>
              <p className="text-sm text-zinc-400 tabular-nums">
                {formatByteSize(selectedFile.size)}
                {probedMeta.durationSeconds
                  ? ` · ${formatFriendlyDuration(probedMeta.durationSeconds)}`
                  : ''}
                {probedMeta.aspectRatio ? ` · ${probedMeta.aspectRatio}` : ''}
              </p>
              {!isUploading && (
                <p className="text-xs text-zinc-500">
                  Haz clic para elegir otro archivo
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-amber-400/10 flex items-center justify-center mx-auto">
                {isRenewMode ? (
                  <RefreshCw className="w-6 h-6 text-amber-400" />
                ) : (
                  <Upload className="w-6 h-6 text-amber-400" />
                )}
              </div>
              <p className="text-base font-medium text-zinc-100">
                Arrastra tu archivo aquí o haz clic para seleccionarlo
              </p>
              <p className="text-sm text-zinc-500">
                MP4, MOV, WebM, AVI… hasta 2 GB
              </p>
            </div>
          )}
        </div>

        {isUploading && selectedFile && (
          <div className="mt-5 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 text-zinc-200">
                <Loader2 className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                <span>{statusMessage}</span>
              </span>
              <span className="text-zinc-400 tabular-nums">{progressPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/5">
              <div
                style={{ width: `${progressPct}%` }}
                className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-[width] duration-300"
              />
            </div>
            <div className="flex items-center justify-between text-xs text-zinc-500 tabular-nums">
              <span>
                {formatByteSize(uploadedBytes)} /{' '}
                {formatByteSize(selectedFile.size)}
              </span>
              <span>No cierres esta ventana hasta terminar.</span>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 p-3.5 text-sm text-rose-200"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-5 flex items-center gap-2 text-xs text-zinc-500">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>
            Disponible en la IA durante 48 horas. Si caduca, podrás renovarlo en 1 clic sin perder tus conversaciones.
          </span>
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          {isUploading ? (
            <button
              type="button"
              onClick={handleCancelUpload}
              className="px-4 py-2.5 rounded-full text-sm font-medium text-rose-200 border border-rose-400/30 bg-rose-500/10 hover:bg-rose-500/20 transition-colors"
            >
              Cancelar subida
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2.5 rounded-full text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/5 transition-colors"
            >
              Cancelar
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleStartUpload()}
            disabled={!selectedFile || isUploading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-amber-400 text-zinc-950 text-sm font-semibold hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {isUploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isRenewMode ? (
              <RefreshCw className="w-4 h-4" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>
              {isUploading
                ? 'Subiendo…'
                : isRenewMode
                  ? 'Renovar vídeo'
                  : 'Subir cortometraje'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
