import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGeminiInteractionStreamEvent } from './interactions-stream.ts';

test('ignores agentic video step.delta events with missing or non-object delta without throwing', () => {
  assert.deepEqual(
    parseGeminiInteractionStreamEvent({ index: 1, event_type: 'step.delta' }),
    { kind: 'ignore' }
  );
  assert.deepEqual(
    parseGeminiInteractionStreamEvent({
      index: 2,
      event_type: 'step.delta',
      delta: undefined,
    }),
    { kind: 'ignore' }
  );
  assert.deepEqual(
    parseGeminiInteractionStreamEvent({
      index: 2,
      event_type: 'step.delta',
      delta: null,
    }),
    { kind: 'ignore' }
  );
  assert.deepEqual(parseGeminiInteractionStreamEvent(null), { kind: 'ignore' });
  assert.deepEqual(parseGeminiInteractionStreamEvent(undefined), { kind: 'ignore' });
});

test('parses a complete Gemini 4 agentic video stream sequence accurately', () => {
  const events = [
    {
      event_type: 'interaction.created',
      interaction: { id: 'int_123', object: 'interaction', model: 'gemini-4-neon' },
    },
    {
      event_type: 'interaction.status_update',
      interaction_id: 'int_123',
      status: 'in_progress',
    },
    { index: 0, event_type: 'step.start', step: { type: 'thought' } },
    {
      index: 0,
      event_type: 'step.delta',
      delta: {
        type: 'thought_summary',
        content: { type: 'text', text: 'Revisando el montaje…' },
      },
    },
    {
      index: 0,
      event_type: 'step.delta',
      delta: { type: 'thought_signature', signature: 'sig_abc' },
    },
    { index: 0, event_type: 'step.stop' },
    {
      index: 1,
      event_type: 'step.start',
      step: { id: 'call_1', type: 'processing_call' },
    },
    // Real payload emitted by Gemini 4 Agentic Video Understanding: no `delta` property
    { index: 1, event_type: 'step.delta' },
    { index: 1, event_type: 'step.stop' },
    {
      index: 2,
      event_type: 'step.start',
      step: { call_id: 'call_1', type: 'processing_result' },
    },
    { index: 2, event_type: 'step.delta' },
    { index: 2, event_type: 'step.stop' },
    { index: 3, event_type: 'step.start', step: { type: 'model_output' } },
    {
      index: 3,
      event_type: 'step.delta',
      delta: { type: 'text', text: 'En [00:12] el ritmo decae.' },
    },
    { index: 3, event_type: 'step.stop' },
    {
      event_type: 'interaction.completed',
      interaction: {
        id: 'int_123',
        status: 'completed',
        usage: {
          total_input_tokens: 418,
          total_cached_tokens: 9069,
          total_output_tokens: 176,
          total_thought_tokens: 512,
          total_tool_use_tokens: 16838,
          total_tokens: 22794,
        },
      },
    },
  ];

  const parsed = events.map((e) => parseGeminiInteractionStreamEvent(e));

  assert.deepEqual(parsed[0], { kind: 'created', interactionId: 'int_123' });
  assert.deepEqual(parsed[1], { kind: 'ignore', interactionId: 'int_123' });
  assert.deepEqual(parsed[2], {
    kind: 'status',
    message: 'Razonando notas de dirección…',
  });
  assert.deepEqual(parsed[3], {
    kind: 'thought_delta',
    text: 'Revisando el montaje…',
  });
  assert.deepEqual(parsed[4], { kind: 'ignore' });
  assert.deepEqual(parsed[6], {
    kind: 'status',
    message: 'Inspeccionando planos y audio clave del cortometraje…',
  });
  assert.deepEqual(parsed[7], { kind: 'ignore' });
  assert.deepEqual(parsed[9], {
    kind: 'status',
    message: 'Analizando los fragmentos recuperados del cortometraje…',
  });
  assert.deepEqual(parsed[10], { kind: 'ignore' });
  assert.deepEqual(parsed[12], {
    kind: 'status',
    message: 'Redactando crítica…',
  });
  assert.deepEqual(parsed[13], {
    kind: 'text_delta',
    text: 'En [00:12] el ritmo decae.',
  });
  assert.deepEqual(parsed[15], {
    kind: 'completed',
    interactionId: 'int_123',
    usage: {
      totalInputTokens: 418,
      totalCachedTokens: 9069,
      totalOutputTokens: 176,
      totalThoughtTokens: 512,
      totalToolUseTokens: 16838,
      totalTokens: 22794,
    },
  });
});

test('handles error events and malformed thought_summary payloads gracefully', () => {
  assert.deepEqual(
    parseGeminiInteractionStreamEvent({
      event_type: 'step.delta',
      delta: { type: 'thought_summary', content: null },
    }),
    { kind: 'ignore' }
  );
  assert.deepEqual(
    parseGeminiInteractionStreamEvent({
      event_type: 'error',
      error: { message: 'Quota exceeded' },
    }),
    { kind: 'error', message: 'Quota exceeded' }
  );
  assert.deepEqual(
    parseGeminiInteractionStreamEvent({ event_type: 'error' }),
    { kind: 'error', message: 'Error durante la generación en Gemini.' }
  );
});
