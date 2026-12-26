import { vi } from 'vitest';
import { join } from 'node:path';

/**
 * Shared doubles for the RecentsService test files. Test files wire them with
 * `vi.mock(..., async () => (await import(...)).xModule)`.
 */

// Mirrors createStoragePaths() from storage-path.ts with the mocked homedir.
export const STORAGE_ROOT = join('C:\\Users\\test', '.pi', 'agent', 'extensions', 'bamer-whatsapp-pi');

export const fsMocks = {
    mkdir: vi.fn().mockResolvedValue(undefined),
    readFile: vi.fn(),
    writeFile: vi.fn().mockResolvedValue(undefined)
};

export const osMockModule = { homedir: () => 'C:\\Users\\test' };

export const fsPromisesMockModule = {
    mkdir: fsMocks.mkdir,
    readFile: fsMocks.readFile,
    writeFile: fsMocks.writeFile
};
