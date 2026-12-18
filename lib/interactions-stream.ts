import type { AnalysisUsageStats } from './video-utils.ts';

export type ParsedInteractionStreamEvent =
  | { kind: 'ignore'; interactionId?: string }
  | { kind: 'created'; interactionId?: string }
  | { kind: 'status'; message: string }
  | { kind: 'text_delta'; text: string }
  | { kind: 'thought_delta'; text: string }
  | {
      kind: 'completed';
      interactionId?: string;
      usage?: AnalysisUsageStats;
    }
  | { kind: 'error'; message: string };

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function extractUsage(raw: unknown): AnalysisUsageStats | undefined {
  const usage = asRecord(raw);
  if (!usage) return undefined;
  return {
    totalInputTokens: asNumber(usage.total_input_tokens),
    totalCachedTokens: asNumber(usage.total_cached_tokens),
    totalOutputTokens: asNumber(usage.total_output_tokens),
    totalThoughtTokens: asNumber(usage.total_thought_tokens),
    totalToolUseTokens: asNumber(usage.total_tool_use_tokens),
    totalTokens: asNumber(usage.total_tokens),
  };
}

/**
 * Safely normalizes a single Gemini Interactions API SSE event.
 *
 * In Agentic Video Understanding (`processing: "agentic"`), Gemini 4 emits
 * `step.delta` events for `processing_call` and `processing_result` steps
 * without a `delta` field (`{"index": 1, "event_type": "step.delta"}`), so
 * accessing `event.delta.type` directly throws a TypeError.
 */
export function parseGeminiInteractionStreamEvent(
  rawEvent: unknown
): ParsedInteractionStreamEvent {
  const event = asRecord(rawEvent);
  if (!event) return { kind: 'ignore' };

  const eventType = typeof event.event_type === 'string' ? event.event_type : '';

  if (eventType === 'interaction.created') {
    const interaction = asRecord(event.interaction);
    return {
      kind: 'created',
      interactionId: asNonEmptyString(interaction?.id),
    };
  }

  if (eventType === 'interaction.status_update') {
    return {
      kind: 'ignore',
      interactionId: asNonEmptyString(event.interaction_id),
    };
  }

  if (eventType === 'step.start') {
    const step = asRecord(event.step);
    const stepType = typeof step?.type === 'string' ? step.type : '';
    if (stepType === 'thought') {
      return { kind: 'status', message: 'Razonando notas de dirección…' };
    }
    if (stepType === 'processing_call') {
      return {
        kind: 'status',
        message: 'Inspeccionando planos y audio clave del cortometraje…',
      };
    }
    if (stepType === 'processing_result') {
      return {
        kind: 'status',
        message: 'Analizando los fragmentos recuperados del cortometraje…',
      };
    }
    if (stepType === 'model_output') {
      return { kind: 'status', message: 'Redactando crítica…' };
    }
    return { kind: 'ignore' };
  }

  if (eventType === 'step.delta') {
    const delta = asRecord(event.delta);
    if (!delta) return { kind: 'ignore' };

    if (delta.type === 'text' && typeof delta.text === 'string') {
      return { kind: 'text_delta', text: delta.text };
    }

    if (delta.type === 'thought_summary') {
      const content = asRecord(delta.content);
      if (content?.type === 'text' && typeof content.text === 'string') {
        return { kind: 'thought_delta', text: content.text };
      }
    }

    return { kind: 'ignore' };
  }

  if (eventType === 'interaction.completed') {
    const interaction = asRecord(event.interaction);
    return {
      kind: 'completed',
      interactionId: asNonEmptyString(interaction?.id),
      usage: extractUsage(interaction?.usage),
    };
  }

  if (eventType === 'error') {
    const err = asRecord(event.error);
    const errMsg = asNonEmptyString(err?.message);
    return {
      kind: 'error',
      message: errMsg || 'Error durante la generación en Gemini.',
    };
  }

  return { kind: 'ignore' };
}
