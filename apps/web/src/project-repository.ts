import { parseProjectFile } from './project-file';
import type { ProjectFile } from './project-file';

export interface ProjectRecord {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  deletedAt?: string;
  file: ProjectFile;
}

/** Schema 2 keeps the schema-1 "current" record intact for recovery. */
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('tessora-projects', 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects');
      if (!db.objectStoreNames.contains('library')) db.createObjectStore('library', { keyPath: 'id' });
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('请关闭其他旧版本项目窗口后重试。'));
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

export const projectRepository = {
  async list(): Promise<ProjectRecord[]> {
    const db = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('library', 'readonly');
        const request = tx.objectStore('library').getAll();
        tx.oncomplete = () => resolve(request.result as ProjectRecord[]);
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } finally { db.close(); }
  },
  async write(record: ProjectRecord, expectedRevision?: number): Promise<ProjectRecord> {
    const file = parseProjectFile(record.file);
    const db = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('library', 'readwrite');
        const store = tx.objectStore('library');
        const request = store.get(record.id);
        let conflict = false;
        const next = { ...record, file, revision: record.revision + 1, updatedAt: new Date().toISOString() };
        request.onsuccess = () => {
          const existing = request.result as ProjectRecord | undefined;
          if (expectedRevision !== undefined && existing?.revision !== expectedRevision) {
            conflict = true;
            tx.abort();
          } else store.put(next);
        };
        tx.oncomplete = () => resolve(next);
        tx.onabort = tx.onerror = () => reject(conflict
          ? Error('项目已在其他窗口修改，请重新打开后继续。')
          : tx.error ?? Error('项目保存失败。'));
      });
    } finally { db.close(); }
  },
  async purge(id: string): Promise<void> {
    const db = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('library', 'readwrite');
        tx.objectStore('library').delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  },
};
