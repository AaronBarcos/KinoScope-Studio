import test from 'node:test';
import assert from 'node:assert/strict';
import { asEdit, checkDecision, compileMontage, fadeAt, type Kind } from './montage.ts';

function edit(kind: Kind, start: number, end: number, to = 0) {
  return asEdit({ kind, start, end, to, title: 'Cambio', detail: '', prompt: '' });
}

test('removing the intro and moving the ending keeps all times on the original', () => {
  const changes = [edit('remove', 0, 8), edit('move', 100, 110, 8)];
  const result = compileMontage(changes, 130);
  assert.deepEqual(result.segments, [
    { from: 100, until: 110, at: 0 },
    { from: 8, until: 100, at: 10 },
    { from: 110, until: 130, at: 102 },
  ]);
  assert.equal(result.duration, 122);
  changes[0].enabled = false;
  assert.equal(compileMontage(changes, 130).duration, 130);
  assert.equal(changes[1].to, 8);
});

test('moving an interval forward inserts it at the original destination', () => {
  const moved = compileMontage([edit('move', 1, 3, 7)], 10);
  assert.deepEqual(
    moved.segments.map((c) => [c.from, c.until]),
    [
      [0, 1],
      [3, 7],
      [1, 3],
      [7, 10],
    ]
  );
  assert.equal(compileMontage([edit('move', 0, 1, 10)], 10).segments.at(-1)?.from, 0);
});

test('rejects invalid model output and conflicting cuts instead of inventing times', () => {
  for (const e of [
    edit('remove', 0, NaN),
    edit('remove', 4, 3),
    edit('move', 1, 4, 3),
    edit('voice', -1, 4),
    edit('fade', 0, 11),
  ]) {
    assert.throws(() => checkDecision(e, 10));
  }
  assert.throws(() => compileMontage([edit('remove', 0, 10)], 10));
  assert.throws(() => compileMontage([edit('move', 0, 2, 6), edit('remove', 1, 4)], 10));
  assert.throws(() => compileMontage([edit('move', 0, 2, 6), edit('remove', 4, 8)], 10));
});

test('tracks follow moved scenes and can be disabled without changing video', () => {
  const music = { ...edit('music', 6, 9), asset: new Blob(['audio']) };
  const moved = edit('move', 5, 9, 0);
  assert.equal(compileMontage([music, moved], 10).cues[0].at, 1);
  assert.throws(() => compileMontage([music, edit('remove', 4, 8)], 10));
  const result = compileMontage([{ ...music, enabled: false }, moved], 10);
  assert.deepEqual(result.cues, []);
  assert.equal(result.duration, 10);
});

test('unresolved voice can be proposed but must be resolved before rendering', () => {
  const voice = edit('voice', 1, 2);
  assert.throws(() => compileMontage([voice], 5));
  assert.equal(compileMontage([voice], 5, false).duration, 5);
});

test('a fade reaches black at its midpoint and keeps video duration', () => {
  const tl = compileMontage([edit('fade', 3, 5), edit('remove', 0, 1)], 6);
  assert.deepEqual(
    [2, 2.5, 3, 3.5, 4].map((t) => fadeAt(tl, t)),
    [1, 0.5, 0, 0.5, 1]
  );
  assert.equal(tl.duration, 5);
});

test('opening and closing fades apply opposite gain ramps', () => {
  const tl = compileMontage(
    [
      { ...edit('fade', 0, 1), fadeMode: 'in' },
      { ...edit('fade', 3, 4), fadeMode: 'out' },
    ],
    4
  );
  assert.deepEqual(
    [0, 0.25, 1, 3, 3.75].map((t) => fadeAt(tl, t)),
    [0, 0.25, 1, 1, 0.25]
  );
});
