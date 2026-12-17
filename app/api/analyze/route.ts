import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getGeminiServerClient } from '@/lib/gemini-server';
import { getActiveGeminiFile } from '@/lib/gemini-files';
import { buildFilmmakerSystemInstruction } from '@/lib/filmmaker-personas';
import {
  type AnalysisUsageStats,
  type ProjectBrief,
  buildInteractionsVideoContent,
  computeVideoContextKey,
  extractTimestampCitations,
  validateAnalysisSettings,
  validateSceneRange,
} from '@/lib/video-utils';

export const maxDuration = 300;

const MAX_HISTORY_TURNS = 6;
const MAX_PDF_BASE64_LENGTH = 5_500_000; // ~4 MB raw PDF cap to stay inside Vercel payload limits

interface HistoryTurn {
  prompt?: string;
  answer?: string;
}

type InteractionInputItem =
  | { type: 'text'; text: string }
  | {
      type: 'document';
      data: string;
      mime_type: 'application/pdf';
    }
  | ReturnType<typeof buildInteractionsVideoContent>;

function isInvalidPreviousInteractionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    lower.includes('previous_interaction_id') ||
    lower.includes('interaction not found') ||
    (lower.includes('404') && lower.includes('interaction')) ||
    (lower.includes('not_found') && lower.includes('interaction'))
  );
}

function buildFallbackHistoryText(history: HistoryTurn[]): string {
  const valid = (Array.isArray(history) ? history : [])
    .filter((t) => t && typeof t.prompt === 'string' && typeof t.answer === 'string')
    .slice(-MAX_HISTORY_TURNS);
  if (valid.length === 0) return '';
  const summary = valid
    .map(
      (turn, idx) =>
        `Turno ${idx + 1} — Directora: ${turn.prompt}\nCineasta: ${turn.answer}`
    )
    .join('\n\n');
  return `Resumen de la conversación previa en este chat (para mantener continuidad):\n${summary}\n\n---\n\n`;
}

export async function POST(req: NextRequest) {
  const startedAt = performance.now();

  try {
    const body = (await req.json()) as {
      fileName?: string;
      fileUri?: string;
      displayName?: string;
      comparedFileName?: string;
      comparedFileUri?: string;
      comparedDisplayName?: string;
      prompt?: string;
      startOffset?: string;
      endOffset?: string;
      roleId?: string;
      projectBrief?: ProjectBrief | null;
      previousInteractionId?: string;
      previousVideoContextKey?: string;
      history?: HistoryTurn[];
      model?: unknown;
      fps?: unknown;
      thinkingLevel?: unknown;
      resolution?: unknown;
      processingMode?: unknown;
      contentLayersMode?: unknown;
    };

    if (typeof body.prompt !== 'string' || !body.prompt.trim()) {
      return NextResponse.json(
        { error: 'Escribe una pregunta sobre el cortometraje.' },
        { status: 400 }
      );
    }

    const settingsCheck = validateAnalysisSettings({
      model: body.model,
      fps: body.fps,
      thinkingLevel: body.thinkingLevel,
      resolution: body.resolution,
      processingMode: body.processingMode,
      contentLayersMode: body.contentLayersMode,
    });
    if (!settingsCheck.valid) {
      return NextResponse.json({ error: settingsCheck.error }, { status: 400 });
    }
    const settings = settingsCheck.settings;

    const isFragment =
      body.startOffset !== undefined || body.endOffset !== undefined;
    if (
      isFragment &&
      (typeof body.startOffset !== 'string' ||
        typeof body.endOffset !== 'string' ||
        !validateSceneRange(body.startOffset, body.endOffset).valid)
    ) {
      return NextResponse.json(
        { error: 'Selecciona un inicio y un fin válidos para el fragmento.' },
        { status: 400 }
      );
    }

    const activeFile = await getActiveGeminiFile({
      fileName: body.fileName,
      fileUri: body.fileUri,
    });

    if (
      isFragment &&
      !validateSceneRange(
        body.startOffset!,
        body.endOffset!,
        activeFile.durationSeconds
      ).valid
    ) {
      return NextResponse.json(
        { error: 'El fragmento supera la duración del vídeo.' },
        { status: 400 }
      );
    }

    const hasComparison = Boolean(body.comparedFileName || body.comparedFileUri);
    const comparedFile = hasComparison
      ? await getActiveGeminiFile({
          fileName: body.comparedFileName,
          fileUri: body.comparedFileUri,
        })
      : null;

    const brief = body.projectBrief || null;
    const hasPdfScript = Boolean(
      brief?.scriptPdfBase64 &&
        typeof brief.scriptPdfBase64 === 'string' &&
        brief.scriptPdfBase64.length <= MAX_PDF_BASE64_LENGTH
    );
    const scriptHash = hasPdfScript
      ? crypto
          .createHash('sha1')
          .update(brief!.scriptPdfBase64!.slice(0, 4096))
          .update(String(brief!.scriptPdfBase64!.length))
          .digest('hex')
      : brief?.scriptText
        ? crypto.createHash('sha1').update(brief.scriptText).digest('hex')
        : '';

    const systemInstruction = buildFilmmakerSystemInstruction(body.roleId, brief);

    const videoContextKey = computeVideoContextKey({
      fileUri: activeFile.fileUri,
      comparedFileUri: comparedFile?.fileUri,
      startOffset: isFragment ? body.startOffset : undefined,
      endOffset: isFragment ? body.endOffset : undefined,
      fps: settings.fps,
      resolution: settings.resolution,
      processingMode: settings.processingMode,
      contentLayersMode: settings.contentLayersMode,
      scriptHash,
    });

    const primaryVideoBlock = buildInteractionsVideoContent({
      fileUri: activeFile.fileUri,
      mimeType: activeFile.mimeType,
      name: comparedFile ? `Version_A_${body.displayName || activeFile.displayName}` : undefined,
      startOffset: isFragment ? body.startOffset : undefined,
      endOffset: isFragment ? body.endOffset : undefined,
      fps: settings.fps,
      resolution: settings.resolution,
      processingMode: settings.processingMode,
      durationSeconds: activeFile.durationSeconds,
      contentLayersMode: settings.contentLayersMode,
    });

    const comparedVideoBlock = comparedFile
      ? buildInteractionsVideoContent({
          fileUri: comparedFile.fileUri,
          mimeType: comparedFile.mimeType,
          name: `Version_B_${body.comparedDisplayName || comparedFile.displayName}`,
          fps: settings.fps,
          resolution: settings.resolution,
          processingMode: settings.processingMode,
          durationSeconds: comparedFile.durationSeconds,
          contentLayersMode: settings.contentLayersMode,
        })
      : null;

    const scopeContext = isFragment
      ? `Céntrate en el fragmento entre ${body.startOffset} y ${body.endOffset}. Usa marcas de tiempo absolutas respecto al vídeo original, sin reiniciar el contador.`
      : 'Ten en cuenta el cortometraje completo.';

    const comparisonContext = comparedFile
      ? ` Estás comparando dos versiones del montaje: Versión A ("${body.displayName || activeFile.displayName}") y Versión B ("${body.comparedDisplayName || comparedFile.displayName}"). Señala claramente a qué versión pertenece cada marca de tiempo.`
      : '';

    const layersContext =
      settings.contentLayersMode === 'frames_only'
        ? ' (Estás revisando el montaje en modo solo visual / mute para evaluar ritmo, composición e imagen sin influencia de la música ni diálogos.)'
        : settings.contentLayersMode === 'audio_transcript'
          ? ' (Estás revisando principalmente la pista de audio y la transcripción de diálogos.)'
          : '';

    const cleanPrompt = body.prompt.trim();
    const userTurnText = `${scopeContext}${comparisonContext}${layersContext}\n\nPregunta de la directora: ${cleanPrompt}`;

    const canReuseCachedPrefix =
      Boolean(body.previousInteractionId) &&
      body.previousVideoContextKey === videoContextKey;

    const buildInputItems = (includeMedia: boolean, includeFallbackHistory: boolean): InteractionInputItem[] => {
      const items: InteractionInputItem[] = [];
      if (includeMedia) {
        // Static-first ordering maximizes Gemini 4 implicit cache hits.
        items.push(primaryVideoBlock);
        if (comparedVideoBlock) items.push(comparedVideoBlock);
        if (hasPdfScript && brief?.scriptPdfBase64) {
          items.push({
            type: 'document',
            data: brief.scriptPdfBase64,
            mime_type: 'application/pdf',
          });
        }
      }
      const prefixHistory = includeFallbackHistory
        ? buildFallbackHistoryText(body.history || [])
        : '';
      items.push({ type: 'text', text: `${prefixHistory}${userTurnText}` });
      return items;
    };

    const generationConfig = {
      thinking_level: settings.thinkingLevel,
      thinking_summaries: 'auto' as const,
    };

    const processingTag =
      typeof primaryVideoBlock.processing === 'string'
        ? primaryVideoBlock.processing
        : 'static';

    const ai = getGeminiServerClient();
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (payload: Record<string, unknown>) => {
          try {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(payload)}\n\n`)
            );
          } catch {
            // Stream already closed by client abort
          }
        };

        const openInteractionStream = async (usePreviousId: boolean) => {
          const includeMedia = !usePreviousId || !canReuseCachedPrefix;
          const includeFallbackHistory = !usePreviousId;
          return ai.interactions.create(
            {
              model: settings.model,
              input: buildInputItems(includeMedia, includeFallbackHistory),
              system_instruction: systemInstruction,
              generation_config: generationConfig,
              ...(usePreviousId && body.previousInteractionId
                ? { previous_interaction_id: body.previousInteractionId }
                : {}),
              store: true,
              stream: true,
            },
            {
              signal: req.signal,
              timeout_ms: 290_000,
            }
          );
        };

        let answerText = '';
        let thoughtSummary = '';
        let interactionId: string | undefined;
        let usage: AnalysisUsageStats | undefined;

        try {
          emit({
            type: 'status',
            message:
              processingTag === 'agentic'
                ? 'Explorando el cortometraje de forma inteligente…'
                : canReuseCachedPrefix
                  ? 'Recuperando el contexto en caché del cortometraje…'
                  : 'Visionando el cortometraje…',
          });

          let geminiStream;
          try {
            geminiStream = await openInteractionStream(Boolean(body.previousInteractionId));
          } catch (firstErr) {
            if (body.previousInteractionId && isInvalidPreviousInteractionError(firstErr)) {
              emit({
                type: 'status',
                message: 'Reconstruyendo el contexto del cortometraje…',
              });
              geminiStream = await openInteractionStream(false);
            } else {
              throw firstErr;
            }
          }

          for await (const event of geminiStream) {
            if (req.signal.aborted) break;

            if (event.event_type === 'interaction.created') {
              interactionId = event.interaction?.id || interactionId;
            } else if (event.event_type === 'step.start') {
              const stepType = (event.step as { type?: string } | undefined)?.type;
              if (stepType === 'thought') {
                emit({ type: 'status', message: 'Razonando notas de dirección…' });
              } else if (stepType === 'processing_call') {
                emit({
                  type: 'status',
                  message: 'Inspeccionando planos y audio clave del cortometraje…',
                });
              } else if (stepType === 'model_output') {
                emit({ type: 'status', message: 'Redactando crítica…' });
              }
            } else if (event.event_type === 'step.delta') {
              const delta = event.delta as {
                type?: string;
                text?: string;
                content?: { type?: string; text?: string };
              };
              if (delta.type === 'text' && typeof delta.text === 'string') {
                answerText += delta.text;
                emit({ type: 'delta', text: delta.text });
              } else if (
                delta.type === 'thought_summary' &&
                delta.content?.type === 'text' &&
                typeof delta.content.text === 'string'
              ) {
                thoughtSummary += delta.content.text;
                emit({ type: 'thought', text: delta.content.text });
              }
            } else if (event.event_type === 'interaction.completed') {
              interactionId = event.interaction?.id || interactionId;
              const rawUsage = event.interaction?.usage;
              if (rawUsage) {
                usage = {
                  totalInputTokens: rawUsage.total_input_tokens,
                  totalCachedTokens: rawUsage.total_cached_tokens,
                  totalOutputTokens: rawUsage.total_output_tokens,
                  totalThoughtTokens: rawUsage.total_thought_tokens,
                  totalToolUseTokens: rawUsage.total_tool_use_tokens,
                  totalTokens: rawUsage.total_tokens,
                };
              }
            } else if (event.event_type === 'error') {
              const errMsg =
                (event as { error?: { message?: string } }).error?.message ||
                'Error durante la generación en Gemini.';
              throw new Error(errMsg);
            }
          }

          if (!answerText.trim() && !req.signal.aborted) {
            answerText = 'No he encontrado observaciones concretas para esta pregunta.';
            emit({ type: 'delta', text: answerText });
          }

          metric('kinoscope.analysis.completed', 1, {
            model: settings.model,
            outcome: req.signal.aborted ? 'cancelled' : 'success',
            processing: processingTag,
          });
          metric('kinoscope.analysis.duration_ms', performance.now() - startedAt, {
            model: settings.model,
            processing: processingTag,
          });

          emit({
            type: 'done',
            answer: answerText,
            thoughtSummary: thoughtSummary.trim() || undefined,
            interactionId,
            videoContextKey,
            model: settings.model,
            settings,
            citations: extractTimestampCitations(answerText),
            usage,
            file: {
              expirationTime: activeFile.expirationTime,
              durationSeconds: activeFile.durationSeconds,
            },
          });
        } catch (streamErr: unknown) {
          if (!req.signal.aborted) {
            console.error('[analyze:stream] Error:', streamErr);
            metric('kinoscope.analysis.completed', 1, {
              model: settings.model,
              outcome: 'error',
              processing: processingTag,
            });
            const message =
              streamErr instanceof Error
                ? streamErr.message
                : 'Error al analizar el cortometraje.';
            emit({
              type: 'error',
              message,
              code: message.includes('VIDEO_EXPIRED') ? 410 : 500,
            });
          }
        } finally {
          try {
            controller.close();
          } catch {
            // Already closed
          }
        }
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (error: unknown) {
    console.error('[analyze] Setup error:', error);
    const message =
      error instanceof Error ? error.message : 'Error al analizar el vídeo.';
    const status = message.includes('VIDEO_EXPIRED') ? 410 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
