import test from 'node:test';
import assert from 'node:assert/strict';
import { saveDraft, sourceSignature, matchesOriginal } from './montage-storage.ts';
import { asEdit } from './montage.ts';

test('saving the last selection is synchronous and keeps audio bytes out of localStorage', async () => {
  let snapshot = '';
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      setItem: (_key: string, value: string) => {
        snapshot = value;
      },
    },
  });
  try {
    const music = {
      ...asEdit({
        kind: 'music',
        title: 'Música',
        start: 0,
        end: 2,
        to: 0,
        prompt: 'Piano',
        detail: '',
      }),
      assetId: 'track-a',
      asset: new Blob(['demo']),
    };
    const draft = { volume: 1, instruction: 'Piano', edits: [music] };
    const saving = saveDraft(
      'project',
      { ...draft, edits: [{ ...music, enabled: false }] },
      draft
    );
    const saved = JSON.parse(snapshot).edits[0];
    assert.equal(saved.enabled, false);
    assert.equal(saved.assetId, 'track-a');
    assert.equal('asset' in saved, false);
    await saving;
  } finally {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('rejects a different source with the same size and file name', async () => {
  const file = new File(['AAAA'], 'video.mp4');
  const video = {
    id: 'a',
    name: 'files/a',
    displayName: 'video.mp4',
    uri: 'demo',
    mimeType: 'video/mp4',
    state: 'ACTIVE' as const,
    createdAt: '2026-01-01',
    sizeBytes: file.size,
    sourceSignature: await sourceSignature(file),
  };
  assert.equal(await matchesOriginal(video, file), true);
  assert.equal(await matchesOriginal(video, new File(['BBBB'], 'video.mp4')), false);
});
