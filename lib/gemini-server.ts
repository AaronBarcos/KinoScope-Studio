import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type { GeminiModelId } from './video-utils.ts';

export const DEFAULT_GEMINI_VIDEO_MODEL: GeminiModelId = 'gemini-4-neon';
export const DEFAULT_BREAKDOWN_MODEL: GeminiModelId = 'gemini-4-hydrogen';

export const GEMINI_UPLOAD_URL_PREFIX = 'https://generativelanguage.googleapis.com/upload/';

export function resolveServerGeminiApiKey(explicitKey?: string): string {
  const candidates = [
    explicitKey,
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
  ];

  for (const key of candidates) {
    if (key && typeof key === 'string' && key.trim() && key.trim() !== 'MY_GEMINI_API_KEY') {
      return key.trim();
    }
  }

  throw new Error(
    'GEMINI_API_KEY no está configurada en el servidor. Configúrala en .env.local o en Vercel Environment Variables.'
  );
}

export function getGeminiServerClient(explicitKey?: string, apiVersion?: 'v1beta'): GoogleGenAI {
  const apiKey = resolveServerGeminiApiKey(explicitKey);

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      ...(apiVersion ? { apiVersion } : {}),
      timeout: 290_000,
    },
  });
}

/**
 * Signs a Gemini resumable upload URL with HMAC-SHA256 derived from the server API key
 * so stateless chunk requests on Vercel can validate ownership and prevent SSRF.
 */
export function signUploadSessionUrl(uploadUrl: string, apiKey?: string): string {
  const secret = resolveServerGeminiApiKey(apiKey);
  return crypto
    .createHmac('sha256', secret)
    .update(uploadUrl)
    .digest('base64url');
}

export function verifyUploadSessionUrl(
  uploadUrl: string,
  signature: string,
  apiKey?: string
): boolean {
  if (!uploadUrl || !signature) return false;
  if (!uploadUrl.startsWith(GEMINI_UPLOAD_URL_PREFIX)) return false;

  try {
    const parsed = new URL(uploadUrl);
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname !== 'generativelanguage.googleapis.com' ||
      !parsed.pathname.startsWith('/upload/')
    ) {
      return false;
    }
    const expected = signUploadSessionUrl(uploadUrl, apiKey);
    const expectedBuf = Buffer.from(expected);
    const actualBuf = Buffer.from(signature);
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}
