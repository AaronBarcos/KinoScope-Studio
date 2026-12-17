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
  calculateChunkPlan,
  DEFAULT_CHUNK_SIZE_BYTES,
  formatAnalysisErrorMessage,
  formatByteSize,
  formatFriendlyDuration,
  probeLocalVideoMetadata,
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

const MAX_CHUNK_RETRIES = 3;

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
    for (let attempt = 0; attempt < 120; attempt++) {
      if (signal.aborted) throw new Error('AbortError');
      const res = await fetch(
        `/api/files/status?name=${encodeURIComponent(fileName)}`,
        { signal }
      );
      const parsed = await safeParseJsonResponse<{ file?: GeminiFileResponse }>(
        res,
        'Estado del vídeo'
      );
      if (!parsed.ok || !parsed.data?.file) {
        throw new Error(
          parsed.error || 'No se pudo comprobar el estado del vídeo.'
        );
      }
      const file = parsed.data.file;
      if (file.state === 'ACTIVE') return file;
      if (file.state === 'FAILED' || file.state === 'EXPIRED') {
        throw new Error(
          'Gemini no ha podido procesar este vídeo. Prueba a exportarlo en MP4 (H.264) e inténtalo de nuevo.'
        );
      }
      await new Promise((r) => setTimeout(r, 2500));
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

      // 1. Start stateless resumable upload session with Google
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

      const { uploadUrl, uploadToken } = startParsed.data;
      activeSessionRef.current = { uploadUrl, uploadToken };

      // 2. Stream 4 MiB chunks directly to Google through stateless Vercel proxy with retries
      const chunks = calculateChunkPlan(
        selectedFile.size,
        DEFAULT_CHUNK_SIZE_BYTES
      );
      let geminiFile: GeminiFileResponse | null = null;

      setStatusMessage('Subiendo tu cortometraje a Gemini…');

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const isFinal = i === chunks.length - 1;
        const slice = selectedFile.slice(chunk.start, chunk.end);

        let chunkSuccess = false;
        let lastErr: Error | null = null;

        for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt++) {
          if (controller.signal.aborted) throw new Error('AbortError');
          try {
            const res = await fetch('/api/files/upload?action=chunk', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'x-upload-url': uploadUrl,
                'x-upload-token': uploadToken,
                'x-upload-offset': String(chunk.start),
                'x-upload-final': isFinal ? 'true' : 'false',
              },
              body: slice,
              signal: controller.signal,
            });
            const parsed = await safeParseJsonResponse<{
              ok?: boolean;
              file?: GeminiFileResponse;
              error?: string;
            }>(res, 'Transferencia');
            if (!parsed.ok) {
              throw new Error(parsed.error || 'Se interrumpió la subida.');
            }
            if (isFinal && parsed.data?.file) {
              geminiFile = parsed.data.file;
            }
            chunkSuccess = true;
            break;
          } catch (chunkErr: unknown) {
            if (controller.signal.aborted) throw chunkErr;
            lastErr =
              chunkErr instanceof Error
                ? chunkErr
                : new Error(String(chunkErr));
            if (attempt < MAX_CHUNK_RETRIES - 1) {
              setStatusMessage(
                `Reintentando bloque ${i + 1}/${chunks.length}…`
              );
              await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
            }
          }
        }

        if (!chunkSuccess) {
          throw lastErr || new Error('No se pudo completar la transferencia.');
        }

        setUploadedBytes(chunk.end);
        setProgressPct(Math.round((chunk.end / selectedFile.size) * 88));
        setStatusMessage('Subiendo tu cortometraje a Gemini…');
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
