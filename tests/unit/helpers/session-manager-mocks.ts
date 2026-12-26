import { vi } from 'vitest';
import { join } from 'node:path';

/**
 * Shared mocks for the SessionManager test files. Test files wire them with
 * `vi.mock(..., async () => (await import(...)).xModule)` so the factories can
 * reach these bindings lazily.
 */

export const f = {
    fileLog: vi.fn(),
    useMultiFileAuthState: vi.fn(),
    mkdir: vi.fn(),
    readdir: vi.fn(),
    readFile: vi.fn(),
    rename: vi.fn(),
    rm: vi.fn(),
    writeFile: vi.fn(),
    ensureStorageRoots: vi.fn(),
    migrateLegacyStorage: vi.fn()
};

export const storagePathMockModule = {
    fileLog: f.fileLog,
    ensureStorageDirectories: f.ensureStorageRoots,
    migrateLegacyStorage: f.migrateLegacyStorage,
    createStoragePaths: (root = '/fake/root', legacyRoot = '/fake/legacy') => ({
        root,
        legacyRoot,
        authStateDir: join(root, 'auth'),
        configPath: join(root, 'config.json'),
        recentsDir: join(root, 'recents'),
        recentsPath: join(root, 'recents', 'recents.json'),
        logDir: root,
        logPath: join(root, 'bamer-whatsapp-pi.log'),
        mediaDir: join(root, 'whatsapp-medias'),
        contactsPath: join(root, 'contacts.json')
    }),
    getDefaultStorageRoot: () => '/fake/root',
    getDefaultLegacyStorageRoot: () => '/fake/legacy'
};

export const baileysMockModule = {
    useMultiFileAuthState: f.useMultiFileAuthState,
    downloadContentFromMessage: vi.fn()
};

export const fsPromisesMockModule = {
    mkdir: f.mkdir,
    readdir: f.readdir,
    readFile: f.readFile,
    rename: f.rename,
    rm: f.rm,
    writeFile: f.writeFile,
    default: {}
};

export const ROOT = '/fake/root';
export const CONFIG_PATH = join(ROOT, 'config.json');
export const AUTH_DIR = join(ROOT, 'auth');
