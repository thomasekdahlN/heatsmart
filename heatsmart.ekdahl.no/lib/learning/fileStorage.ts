import fs from 'fs';
import { BlobStorage } from './LearningService';

/** The few file calls the storage needs, so a test can use a real temporary folder (or a failing one). */
export interface FileApi {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(path: string, data: string): void;
  renameSync(from: string, to: string): void;
  copyFileSync(from: string, to: string): void;
}

/**
 * The learned room data in a file that survives a crash in the middle of a write: the new data goes to a temporary file
 * that replaces the old one in a single step, and the previous version is kept as a backup. A file that cannot be read
 * (cut short, not JSON) is skipped in favour of the backup instead of being thrown away with all the learning in it.
 */
export function fileBlobStorage(path: string, log: (msg: string) => void = () => {}, api: FileApi = fs): BlobStorage {
  const backup = `${path}.bak`;
  return {
    read() {
      for (const file of [path, backup]) {
        try {
          if (!api.existsSync(file)) continue;
          const data = api.readFileSync(file, 'utf8');
          JSON.parse(data);
          if (file === backup) log('[learning] the data file could not be read, using the backup');
          return data;
        } catch (err) {
          log(`[learning] ${file} is not readable: ${(err as Error).message}`);
        }
      }
      return null;
    },
    write(data) {
      const tmp = `${path}.tmp`;
      api.writeFileSync(tmp, data);
      try {
        if (api.existsSync(path)) api.copyFileSync(path, backup);
      } catch (err) {
        log(`[learning] backup failed: ${(err as Error).message}`); // the new data is still written
      }
      api.renameSync(tmp, path);
    },
  };
}
