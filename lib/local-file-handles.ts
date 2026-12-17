'use client';

/**
 * Optional IndexedDB store for Chromium FileSystemFileHandle references.
 * Lets the filmmaker reconnect a local video for playback after page reload in 1 click
 * without re-browsing folders (gracefully no-ops in browsers without File System Access API).
 */

const DB_NAME = 'kinoscope_local_handles_v1';
const STORE_NAME = 'file_handles';

interface FileSystemPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface BrowserFileSystemFileHandle {
  name: string;
  getFile(): Promise<File>;
  queryPermission?(desc?: FileSystemPermissionDescriptor): Promise<PermissionState>;
  requestPermission?(desc?: FileSystemPermissionDescriptor): Promise<PermissionState>;
}

function openHandlesDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function supportsFileSystemPicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker ===
      'function'
  );
}

export async function pickVideoWithHandle(): Promise<{
  file: File;
  handle?: BrowserFileSystemFileHandle;
} | null> {
  if (!supportsFileSystemPicker()) return null;
  try {
    const picker = (
      window as unknown as {
        showOpenFilePicker: (opts: unknown) => Promise<BrowserFileSystemFileHandle[]>;
      }
    ).showOpenFilePicker;
    const [handle] = await picker({
      multiple: false,
      types: [
        {
          description: 'Archivos de vídeo',
          accept: {
            'video/*': ['.mp4', '.mov', '.m4v', '.webm', '.avi', '.mpeg', '.mpg', '.wmv', '.3gp'],
          },
        },
      ],
    });
    if (!handle) return null;
    const file = await handle.getFile();
    return { file, handle };
  } catch {
    return null;
  }
}

export async function saveLocalVideoHandle(
  videoId: string,
  handle: BrowserFileSystemFileHandle
): Promise<void> {
  const db = await openHandlesDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(handle, videoId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getSavedLocalVideoHandle(
  videoId: string
): Promise<BrowserFileSystemFileHandle | null> {
  const db = await openHandlesDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(videoId);
      req.onsuccess = () =>
        resolve((req.result as BrowserFileSystemFileHandle | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteLocalVideoHandle(videoId: string): Promise<void> {
  const db = await openHandlesDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(videoId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function restoreFileFromSavedHandle(
  videoId: string,
  requestPermission = false
): Promise<File | null> {
  const handle = await getSavedLocalVideoHandle(videoId);
  if (!handle) return null;
  try {
    const perm = handle.queryPermission
      ? await handle.queryPermission({ mode: 'read' })
      : 'granted';
    if (perm === 'granted') {
      return await handle.getFile();
    }
    if (requestPermission && handle.requestPermission) {
      const granted = await handle.requestPermission({ mode: 'read' });
      if (granted === 'granted') {
        return await handle.getFile();
      }
    }
    return null;
  } catch {
    return null;
  }
}
