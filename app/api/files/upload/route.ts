import { NextRequest, NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import {
  resolveServerGeminiApiKey,
  signUploadSessionUrl,
  verifyUploadSessionUrl,
} from '@/lib/gemini-server';
import {
  GEMINI_UPLOAD_CHUNK_GRANULARITY_BYTES,
  MAX_FILE_API_BYTES,
} from '@/lib/video-utils';

export const maxDuration = 60;

const GEMINI_FILES_UPLOAD_START_URL =
  'https://generativelanguage.googleapis.com/upload/v1beta/files';

function resolveRequestOrigin(req: NextRequest): string | null {
  const headerOrigin = req.headers.get('origin')?.trim();
  if (headerOrigin && /^https?:\/\//i.test(headerOrigin)) {
    return headerOrigin;
  }
  const forwardedHost =
    req.headers.get('x-forwarded-host') || req.headers.get('host');
  const forwardedProto = req.headers.get('x-forwarded-proto') || 'https';
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  try {
    const parsed = new URL(req.url);
    return /^https?:$/i.test(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Stateless resumable upload coordinator for the Gemini File API (zero `/tmp` writes,
 * zero video bytes proxied through Vercel Serverless Functions):
 *  1. `?action=start`  -> initializes Google's resumable upload session server-side using
 *                         `GEMINI_API_KEY` and forwarding the browser `Origin` so Google
 *                         allows direct browser CORS uploads in >= 8 MiB aligned chunks.
 *                         Returns `{ uploadUrl, uploadToken, chunkGranularity }` without
 *                         ever exposing `GEMINI_API_KEY`.
 *  2. `?action=cancel` -> cancels an in-progress resumable session (HMAC-verified to block SSRF).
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
      const requestOrigin = resolveRequestOrigin(req);
      const startRes = await fetch(GEMINI_FILES_UPLOAD_START_URL, {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          ...(requestOrigin ? { Origin: requestOrigin } : {}),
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
        metric('kinoscope.upload.started', 1, { outcome: 'error' });
        metric('kinoscope.upload.start_duration_ms', performance.now() - startedAt, {
          outcome: 'error',
        });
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
        metric('kinoscope.upload.started', 1, { outcome: 'error' });
        return NextResponse.json(
          { error: 'Gemini no devolvió una URL de subida válida.' },
          { status: 502 }
        );
      }

      const rawGranularity = Number(
        startRes.headers.get('x-goog-upload-chunk-granularity') || ''
      );
      const chunkGranularity =
        Number.isFinite(rawGranularity) && rawGranularity > 0
          ? Math.floor(rawGranularity)
          : GEMINI_UPLOAD_CHUNK_GRANULARITY_BYTES;

      const uploadToken = signUploadSessionUrl(uploadUrl, apiKey);
      metric('kinoscope.upload.started', 1, { outcome: 'success' });
      metric('kinoscope.upload.start_duration_ms', performance.now() - startedAt, {
        outcome: 'success',
      });

      return NextResponse.json({
        uploadUrl,
        uploadToken,
        chunkGranularity,
      });
    }

    if (action === 'chunk') {
      return NextResponse.json(
        {
          error:
            'La subida ahora se realiza directamente desde el navegador a Gemini en bloques compatibles de 8/16 MB. Recarga la página e inténtalo de nuevo.',
        },
        { status: 410 }
      );
    }

    if (action === 'cancel') {
      const body = (await req.json().catch(() => ({}))) as {
        uploadUrl?: string;
        uploadToken?: string;
      };
      if (
        body.uploadUrl &&
        body.uploadToken &&
        verifyUploadSessionUrl(body.uploadUrl, body.uploadToken)
      ) {
        await fetch(body.uploadUrl, {
          method: 'POST',
          headers: { 'X-Goog-Upload-Command': 'cancel' },
        }).catch(() => {});
        metric('kinoscope.upload.cancelled', 1);
      }
      return NextResponse.json({ cancelled: true });
    }

    return NextResponse.json({ error: 'Acción de subida no válida.' }, { status: 400 });
  } catch (error: unknown) {
    console.error('[upload] Unexpected error:', error);
    metric('kinoscope.upload.started', 1, { outcome: 'error' });
    const message =
      error instanceof Error ? error.message : 'Error al subir el vídeo.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
