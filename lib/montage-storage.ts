import { del, get, set } from 'idb-keyval';
import type { Edit } from './montage';
import type { UploadedGeminiVideo } from './video-utils';

// A lightweight relink check. Read bounded samples even for multi-GB originals.
export async function sourceSignature(file: File) {
  if (!globalThis.crypto?.subtle) return undefined;
  const bytes = 65536;
  const parts = [0, Math.floor(file.size / 2), Math.max(0, file.size - bytes)].map((start) =>
    file.slice(start, start + bytes)
  );
  const hash = await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer());
  return (
    file.size +
    '-' +
    Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
  );
}

export async function matchesOriginal(video: UploadedGeminiVideo, file: File) {
  if (video.sizeBytes > 0 && video.sizeBytes !== file.size) return false;
  return !video.sourceSignature || video.sourceSignature === (await sourceSignature(file));
}

export type Draft = { edits: Edit[]; volume: number; signature?: string; instruction: string };
const key = (id: string) => 'kino-montage-v1:' + id;
type Assets = Map<string, Blob>;

export async function readDraft(id: string): Promise<Draft | undefined> {
  const raw = localStorage.getItem(key(id));
  if (!raw) return;
  const draft: Draft = JSON.parse(raw);
  const assets = await get<Assets>(key(id)).catch(() => undefined);
  for (const edit of draft.edits) {
    if (edit.assetId) edit.asset = assets?.get(edit.assetId);
  }
  return draft;
}

// Commit decisions synchronously, including the last click before a reload.
// Only rewrite the much larger IndexedDB record when the audio changes.
export async function saveDraft(id: string, draft: Draft, previous: Draft) {
  localStorage.setItem(
    key(id),
    JSON.stringify(draft, (field, value) => (field === 'asset' ? undefined : value))
  );
  const assets: Assets = new Map();
  for (const e of draft.edits) {
    if (e.asset && e.assetId) assets.set(e.assetId, e.asset);
  }
  const old = previous.edits.filter((e) => e.assetId && e.asset);
  if (old.length === assets.size && old.every((e) => assets.get(e.assetId!) === e.asset))
    return;
  if (assets.size) await set(key(id), assets);
  else await del(key(id));
}

export async function deleteDraft(id: string) {
  localStorage.removeItem(key(id));
  await del(key(id));
}

export async function removeTemp(name: string) {
  try {
    const dir = await navigator.storage.getDirectory();
    await dir.removeEntry(name);
  } catch {
    // Cancellation may precede the creation of the output.
  }
}

export async function cleanupOldRenders() {
  try {
    const dir = (await navigator.storage.getDirectory()) as FileSystemDirectoryHandle & {
      entries(): AsyncIterable<[string, FileSystemFileHandle | FileSystemDirectoryHandle]>;
    };
    for await (const [name, entry] of dir.entries()) {
      if (entry.kind === 'file' && /^kino-montage-[\w-]+\.mp4$/.test(name)) {
        const file = await entry.getFile();
        if (Date.now() - file.lastModified > 86400000) await removeTemp(name);
      }
    }
  } catch {
    /* Local storage may be disabled. */
  }
}
