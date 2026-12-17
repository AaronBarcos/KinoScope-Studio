import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTimecodeToSeconds,
  formatSecondsToTimecode,
  toGeminiOffsetString,
  validateSceneRange,
  validateVideoFile,
  buildInteractionsVideoContent,
  normalizeInteractionsVideoMimeType,
  normalizeGeminiModelId,
  validateThinkingLevelForModel,
  validateAnalysisSettings,
  computeVideoContextKey,
  extractTimestampCitations,
  calculateChunkPlan,
  resolveUploadChunkSize,
  computeNextUploadChunk,
  parseGeminiUploadedFilePayload,
  GEMINI_UPLOAD_CHUNK_GRANULARITY_BYTES,
  DEFAULT_CHUNK_SIZE_BYTES,
  parseGeminiVideoDuration,
  normalizeSceneRange,
  safeParseJsonResponse,
  formatAnalysisErrorMessage,
  MAX_FILE_API_BYTES,
  isVideoExpired,
  formatTimeRemaining,
  formatFriendlyDuration,
} from './video-utils.ts';

test('Gemini 4 model normalization maps deprecated gemini-4-argon to gemini-4-neon and rejects unknown models', () => {
  assert.deepEqual(normalizeGeminiModelId('gemini-4-argon'), {
    valid: true,
    model: 'gemini-4-neon',
  });
  assert.deepEqual(normalizeGeminiModelId('gemini-4-hydrogen'), {
    valid: true,
    model: 'gemini-4-hydrogen',
  });
  assert.deepEqual(normalizeGeminiModelId('gemini-4-carbon'), {
    valid: true,
    model: 'gemini-4-carbon',
  });
  assert.equal(normalizeGeminiModelId('gemini-1.5-pro').valid, false);
});

test('thinking levels support xhigh on Hydrogen/Neon, clamp xhigh to high on Carbon, and reject minimal', () => {
  assert.deepEqual(validateThinkingLevelForModel('xhigh', 'gemini-4-hydrogen'), {
    valid: true,
    level: 'xhigh',
  });
  assert.deepEqual(validateThinkingLevelForModel('XHIGH', 'gemini-4-neon'), {
    valid: true,
    level: 'xhigh',
  });
  assert.deepEqual(validateThinkingLevelForModel('xhigh', 'gemini-4-carbon'), {
    valid: true,
    level: 'high',
  });
  assert.equal(validateThinkingLevelForModel('MINIMAL', 'gemini-4-neon').valid, false);
});

test('validateAnalysisSettings validates Gemini 4 model, resolution, processingMode, contentLayers, FPS, and thinkingLevel', () => {
  const defaults = validateAnalysisSettings({});
  assert.equal(defaults.valid, true);
  if (defaults.valid) {
    assert.deepEqual(defaults.settings, {
      model: 'gemini-4-neon',
      fps: 1,
      thinkingLevel: 'high',
      resolution: 'low',
      processingMode: 'auto',
      contentLayersMode: 'frames_audio',
    });
  }

  const custom = validateAnalysisSettings({
    model: 'gemini-4-hydrogen',
    fps: 2,
    thinkingLevel: 'xhigh',
    resolution: 'high',
    processingMode: 'static',
    contentLayersMode: 'frames_only',
  });
  assert.equal(custom.valid, true);

  for (const badFps of [0, -1, 24.01, Infinity, NaN, '2', null]) {
    assert.equal(validateAnalysisSettings({ fps: badFps }).valid, false);
  }
  assert.equal(validateAnalysisSettings({ resolution: '8k' }).valid, false);
  assert.equal(validateAnalysisSettings({ processingMode: 'fast' }).valid, false);
  assert.equal(validateAnalysisSettings({ contentLayersMode: 'subtitles' }).valid, false);
});

test('normalizeInteractionsVideoMimeType maps QuickTime and AVI to Interactions API enum values', () => {
  assert.equal(normalizeInteractionsVideoMimeType('video/quicktime'), 'video/mov');
  assert.equal(normalizeInteractionsVideoMimeType('video/x-msvideo'), 'video/avi');
  assert.equal(normalizeInteractionsVideoMimeType('video/mp4'), 'video/mp4');
  assert.equal(normalizeInteractionsVideoMimeType('video/webm'), 'video/webm');
});

test('buildInteractionsVideoContent picks agentic for long full videos in auto mode and static for clips or custom FPS', () => {
  const longAuto = buildInteractionsVideoContent({
    fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/short1',
    mimeType: 'video/quicktime',
    durationSeconds: 420,
    processingMode: 'auto',
    resolution: 'low',
    fps: 1,
  });
  assert.equal(longAuto.mime_type, 'video/mov');
  assert.equal(longAuto.processing, 'agentic');

  const shortAuto = buildInteractionsVideoContent({
    fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/short2',
    mimeType: 'video/mp4',
    durationSeconds: 180,
    processingMode: 'auto',
    resolution: 'high',
    fps: 1,
  });
  assert.deepEqual(shortAuto.processing, {
    type: 'static',
    fps: 1,
    content_layers: ['frames', 'audio'],
  });
  assert.equal(shortAuto.resolution, 'high');

  const clippedMute = buildInteractionsVideoContent({
    fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/short3',
    mimeType: 'video/mp4',
    startOffset: '30s',
    endOffset: '55s',
    fps: 2,
    processingMode: 'agentic',
    contentLayersMode: 'frames_only',
  });
  assert.deepEqual(clippedMute.processing, {
    type: 'static',
    start_offset: '30s',
    end_offset: '55s',
    fps: 2,
    content_layers: ['frames'],
  });
});

test('computeVideoContextKey changes when scope, resolution, comparison, or script changes', () => {
  const base = computeVideoContextKey({
    fileUri: 'files/a',
    fps: 1,
    resolution: 'low',
    processingMode: 'auto',
    contentLayersMode: 'frames_audio',
  });
  const same = computeVideoContextKey({
    fileUri: 'files/a',
    fps: 1,
    resolution: 'low',
    processingMode: 'auto',
    contentLayersMode: 'frames_audio',
  });
  const highRes = computeVideoContextKey({
    fileUri: 'files/a',
    fps: 1,
    resolution: 'high',
    processingMode: 'auto',
    contentLayersMode: 'frames_audio',
  });
  const withCompare = computeVideoContextKey({
    fileUri: 'files/a',
    comparedFileUri: 'files/b',
    fps: 1,
    resolution: 'low',
    processingMode: 'auto',
    contentLayersMode: 'frames_audio',
  });
  assert.equal(base, same);
  assert.notEqual(base, highRes);
  assert.notEqual(base, withCompare);
});

test('parseTimecodeToSeconds and formatSecondsToTimecode round-trip cleanly', () => {
  assert.equal(parseTimecodeToSeconds('00:00'), 0);
  assert.equal(parseTimecodeToSeconds('01:25'), 85);
  assert.equal(parseTimecodeToSeconds('01:02:03'), 3723);
  assert.equal(parseTimecodeToSeconds('42s'), 42);
  assert.equal(parseTimecodeToSeconds('00:75'), null);
  assert.equal(formatSecondsToTimecode(85), '01:25');
  assert.equal(formatSecondsToTimecode(3723), '01:02:03');
  assert.equal(toGeminiOffsetString('01:30'), '90s');
});

test('validateSceneRange and normalizeSceneRange enforce valid bounds', () => {
  assert.equal(validateSceneRange('00:15', '01:05', 180).valid, true);
  assert.equal(validateSceneRange('01:10', '00:30', 180).valid, false);
  assert.equal(validateSceneRange('00:10', '03:30', 180).valid, false);

  const clamped = normalizeSceneRange(0, 60, 28);
  assert.equal(clamped.endSec, 28);
  assert.equal(clamped.endTimecode, '00:28');
});

test('extractTimestampCitations parses single timestamps and ranges sorted chronologically', () => {
  const md =
    'El corte en [01:15-01:28] funciona genial, tras la pausa de [00:20] y el plano en (00:45).';
  const citations = extractTimestampCitations(md);
  assert.deepEqual(citations, [
    { label: '00:20', seconds: 20 },
    { label: '00:45', seconds: 45 },
    { label: '01:15', seconds: 75, endSeconds: 88, endLabel: '01:28' },
  ]);
});

test('validateVideoFile enforces 2GB File API limit and video MIME types', () => {
  assert.equal(
    validateVideoFile({ name: 'corto.mov', size: 100_000_000, type: 'video/quicktime' }).valid,
    true
  );
  assert.equal(
    validateVideoFile({ name: 'huge.mov', size: MAX_FILE_API_BYTES + 1, type: 'video/quicktime' })
      .valid,
    false
  );
  assert.equal(
    validateVideoFile({ name: 'guion.pdf', size: 10_000, type: 'application/pdf' }).valid,
    false
  );
});

test('parseGeminiVideoDuration, calculateChunkPlan, expiration helpers, and error formatting work as expected', async () => {
  assert.equal(parseGeminiVideoDuration({ videoDuration: '32.600000s' }), 33);
  assert.equal(calculateChunkPlan(10 * 1024 * 1024, 4 * 1024 * 1024).length, 3);

  const now = Date.parse('2026-12-17T12:00:00Z');
  assert.equal(isVideoExpired({ state: 'ACTIVE', expirationTime: new Date(now + 10_000).toISOString() }, now), false);
  assert.equal(isVideoExpired({ state: 'ACTIVE', expirationTime: new Date(now - 10_000).toISOString() }, now), true);
  assert.equal(formatTimeRemaining(new Date(now + 3 * 3_600_000 + 60_000).toISOString(), now), '3 h');
  assert.equal(formatFriendlyDuration(85), '1 min 25 s');

  const html403 = new Response('<!DOCTYPE html><html><body>403</body></html>', { status: 403 });
  const parsed = await safeParseJsonResponse(html403, 'Test');
  assert.equal(parsed.ok, false);
  assert.ok(parsed.error?.includes('403'));

  assert.ok(formatAnalysisErrorMessage(new Error('VIDEO_EXPIRED: files/1')).includes('Renovar vídeo'));
});

test('resolveUploadChunkSize and computeNextUploadChunk strictly honor Google 8 MiB chunk granularity', () => {
  const EIGHT_MIB = 8 * 1024 * 1024;
  const SIXTEEN_MIB = 16 * 1024 * 1024;

  assert.equal(GEMINI_UPLOAD_CHUNK_GRANULARITY_BYTES, EIGHT_MIB);
  assert.equal(DEFAULT_CHUNK_SIZE_BYTES, SIXTEEN_MIB);

  // Even if caller prefers 4 MiB, chunk size clamps up to at least 1 × granularity (8 MiB)
  assert.equal(resolveUploadChunkSize(EIGHT_MIB, 4 * 1024 * 1024), EIGHT_MIB);
  // 16 MiB stays 2 × 8 MiB
  assert.equal(resolveUploadChunkSize(EIGHT_MIB, SIXTEEN_MIB), SIXTEEN_MIB);
  // Non-multiple preferred size floors to the largest aligned multiple >= 1 × granularity
  assert.equal(resolveUploadChunkSize(EIGHT_MIB, 20 * 1024 * 1024), SIXTEEN_MIB);

  // Simulate Escenasm.mp4 exact size (696,281,274 bytes): every non-final chunk must be a multiple of 8 MiB
  const escenasmSize = 696_281_274;
  let offset = 0;
  let chunkCount = 0;
  while (offset < escenasmSize) {
    const next = computeNextUploadChunk(offset, escenasmSize, SIXTEEN_MIB, EIGHT_MIB);
    assert.ok(next);
    assert.equal(next.start, offset);
    if (!next.isFinal) {
      assert.equal((next.end - next.start) % EIGHT_MIB, 0);
    } else {
      assert.equal(next.end, escenasmSize);
    }
    offset = next.end;
    chunkCount++;
  }
  assert.equal(offset, escenasmSize);
  assert.equal(chunkCount, Math.ceil(escenasmSize / SIXTEEN_MIB));

  // Small file (< 8 MiB) finishes in one single finalize chunk
  assert.deepEqual(computeNextUploadChunk(0, 3_500_000, SIXTEEN_MIB, EIGHT_MIB), {
    start: 0,
    end: 3_500_000,
    isFinal: true,
  });

  // Resuming from a mid-chunk 8 MiB offset returned by X-Goog-Upload-Size-Received stays aligned
  const resumed = computeNextUploadChunk(EIGHT_MIB, 30 * 1024 * 1024, SIXTEEN_MIB, EIGHT_MIB);
  assert.deepEqual(resumed, {
    start: EIGHT_MIB,
    end: 24 * 1024 * 1024,
    isFinal: false,
  });
  assert.equal((resumed!.end - resumed!.start) % EIGHT_MIB, 0);
});

test('parseGeminiUploadedFilePayload normalizes wrapped and flat File API responses', () => {
  const parsed = parseGeminiUploadedFilePayload(
    {
      file: {
        name: 'files/abc123',
        displayName: 'Escenasm.mp4',
        uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123',
        mimeType: 'video/mp4',
        sizeBytes: '696281274',
        state: 'PROCESSING',
        videoMetadata: { videoDuration: '412.4s' },
        expirationTime: '2026-12-19T12:00:00Z',
      },
    },
    { displayName: 'fallback.mp4', mimeType: 'video/mp4', sizeBytes: 100 }
  );

  assert.deepEqual(parsed, {
    name: 'files/abc123',
    displayName: 'Escenasm.mp4',
    uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123',
    mimeType: 'video/mp4',
    sizeBytes: 696281274,
    state: 'PROCESSING',
    durationSeconds: 412,
    createTime: undefined,
    expirationTime: '2026-12-19T12:00:00Z',
  });

  assert.equal(parseGeminiUploadedFilePayload({}), null);
});
