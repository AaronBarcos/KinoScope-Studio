import { NextRequest, NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import {
  resolveServerGeminiApiKey,
  signUploadSessionUrl,
  verifyUploadSessionUrl,
} from '@/lib/gemini-server';
import {
  MAX_FILE_API_BYTES,
  parseGeminiVideoDuration,
} from '@/lib/video-utils';

export const maxDuration = 60;

const GEMINI_FILES_UPLOAD_START_URL =
  'https://generativelanguage.googleapis.com/upload/v1beta/files';

type GeminiUploadedFilePayload = {
  name?: string;
  displayName?: string;
  uri?: string;
  mimeType?: string;
  sizeBytes?: string | number;
  state?: string;
  videoMetadata?: Record<string, unknown>;
  createTime?: string;
  expirationTime?: string;
};

/**
 * Stateless resumable upload proxy to the Gemini File API (zero `/tmp` filesystem writes).
 * Compatible with Vercel Serverless Functions and 4.5 MB request body limits:
 *  1. `?action=start`  -> initializes Google resumable session and returns HMAC-signed `uploadUrl`.
 *  2. `?action=chunk`  -> streams a <= 4 MiB binary slice straight to Google (`upload` or `upload, finalize`).
 *  3. `?action=cancel` -> cancels an in-progress resumable session.
 */
export async function POST(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') || '';
  const startedAt = performance.now();

  try {
    if (action === 'start') {
      const body = (await req.json()) as {
        mimeType?: string;
        displayName?: string;
        sizeBytes?: number;
      };
      const mimeType = String(body.mimeType || 'video/mp4').trim();
      const displayName = String(body.displayName || 'cortometraje.mp4').trim().slice(0, 200);
      const sizeBytes = Number(body.sizeBytes || 0);

      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
        return NextResponse.json(
          { error: 'El archivo seleccionado está vacío o no es válido.' },
          { status: 400 }
        );
      }
      if (sizeBytes > MAX_FILE_API_BYTES) {
        return NextResponse.json(
          { error: 'El vídeo supera el límite máximo de 2 GB de la File API de Gemini.' },
          { status: 413 }
        );
      }

      const apiKey = resolveServerGeminiApiKey();
      const startRes = await fetch(GEMINI_FILES_UPLOAD_START_URL, {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'X-Goog-Upload-Protocol': 'resumable',
          'X-Goog-Upload-Command': 'start',
          'X-Goog-Upload-Header-Content-Length': String(sizeBytes),
          'X-Goog-Upload-Header-Content-Type': mimeType,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ file: { display_name: displayName } }),
      });

      if (!startRes.ok) {
        const errText = await startRes.text().catch(() => '');
        console.error('[upload:start] Gemini rejected upload session', startRes.status, errText);
        metric('kinoscope.upload.completed', 1, { outcome: 'error', stage: 'start' });
        return NextResponse.json(
          { error: `No se pudo iniciar la subida con Gemini (HTTP ${startRes.status}).` },
          { status: startRes.status >= 400 && startRes.status < 500 ? startRes.status : 502 }
        );
      }

      const uploadUrl =
        startRes.headers.get('x-goog-upload-url') ||
        startRes.headers.get('X-Goog-Upload-URL');

      if (!uploadUrl) {
        console.error('[upload:start] Missing x-goog-upload-url header');
        metric('kinoscope.upload.completed', 1, { outcome: 'error', stage: 'start' });
        return NextResponse.json(
          { error: 'Gemini no devolvió una URL de subida válida.' },
          { status: 502 }
        );
      }

      const uploadToken = signUploadSessionUrl(uploadUrl, apiKey);
      return NextResponse.json({ uploadUrl, uploadToken });
    }

    if (action === 'chunk') {
      const uploadUrl = req.headers.get('x-upload-url') || '';
      const uploadToken = req.headers.get('x-upload-token') || '';
      const offsetRaw = req.headers.get('x-upload-offset') || '0';
      const isFinal = req.headers.get('x-upload-final') === 'true';

      if (!verifyUploadSessionUrl(uploadUrl, uploadToken)) {
        return NextResponse.json(
          { error: 'Sesión de subida no válida o expirada.' },
          { status: 403 }
        );
      }

      const offset = Number(offsetRaw);
      if (!Number.isFinite(offset) || offset < 0) {
        return NextResponse.json(
          { error: 'Desplazamiento de subida no válido.' },
          { status: 400 }
        );
      }

      const chunkBuffer = await req.arrayBuffer();
      const command = isFinal ? 'upload, finalize' : 'upload';

      const upstream = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Content-Length': String(chunkBuffer.byteLength),
          'X-Goog-Upload-Offset': String(offset),
          'X-Goog-Upload-Command': command,
        },
        body: chunkBuffer,
      });

      const uploadStatus =
        upstream.headers.get('x-goog-upload-status')?.toLowerCase() || '';

      if (!upstream.ok) {
        const errText = await upstream.text().catch(() => '');
        console.error('[upload:chunk] Upstream chunk failed', upstream.status, errText);
        metric('kinoscope.upload.completed', 1, { outcome: 'error', stage: 'chunk' });
        return NextResponse.json(
          { error: `Error al transferir un bloque a Gemini (HTTP ${upstream.status}).` },
          { status: upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502 }
        );
      }

      if (!isFinal) {
        return NextResponse.json({
          ok: true,
          uploadStatus: uploadStatus || 'active',
          receivedBytes: offset + chunkBuffer.byteLength,
        });
      }

      const payload = (await upstream.json()) as {
        file?: GeminiUploadedFilePayload;
      } & GeminiUploadedFilePayload;
      const uploaded = payload.file ?? payload;

      if (!uploaded?.name) {
        console.error('[upload:chunk] Final response missing file metadata');
        metric('kinoscope.upload.completed', 1, { outcome: 'error', stage: 'finalize' });
        return NextResponse.json(
          { error: 'Gemini completó la transferencia pero no devolvió metadatos del archivo.' },
          { status: 502 }
        );
      }

      metric('kinoscope.upload.completed', 1, { outcome: 'success', stage: 'finalize' });
      metric('kinoscope.upload.finalize_ms', performance.now() - startedAt, {
        outcome: 'success',
      });

      return NextResponse.json({
        ok: true,
        uploadStatus: uploadStatus || 'final',
        file: {
          name: uploaded.name,
          displayName: uploaded.displayName || uploaded.name,
          uri: uploaded.uri || '',
          mimeType: uploaded.mimeType || 'video/mp4',
          sizeBytes: Number(uploaded.sizeBytes || offset + chunkBuffer.byteLength),
          state: uploaded.state || 'PROCESSING',
          durationSeconds: parseGeminiVideoDuration(uploaded.videoMetadata),
          createTime: uploaded.createTime,
          expirationTime: uploaded.expirationTime,
        },
      });
    }

    if (action === 'cancel') {
      const body = (await req.json().catch(() => ({}))) as {
        uploadUrl?: string;
        uploadToken?: string;
      };
      if (body.uploadUrl && body.uploadToken && verifyUploadSessionUrl(body.uploadUrl, body.uploadToken)) {
        await fetch(body.uploadUrl, {
          method: 'POST',
          headers: { 'X-Goog-Upload-Command': 'cancel' },
        }).catch(() => {});
      }
      return NextResponse.json({ cancelled: true });
    }

    return NextResponse.json({ error: 'Acción de subida no válida.' }, { status: 400 });
  } catch (error: unknown) {
    console.error('[upload] Unexpected error:', error);
    metric('kinoscope.upload.completed', 1, { outcome: 'error', stage: action || 'unknown' });
    const message =
      error instanceof Error ? error.message : 'Error al subir el vídeo.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
