import { access, cp, mkdir, readdir, stat } from 'fs/promises';
import { homedir } from 'os';
import { join } from 'path';
import { logLine } from './log-sink.js';

export function getDefaultStorageRoot(): string {
    return join(homedir(), '.pi', 'agent', 'extensions', 'bamer-whatsapp-pi');
}

export function getDefaultLegacyStorageRoot(): string {
    return join(homedir(), '.pi', 'agent', 'extension', 'bamer-whatsapp-pi');
}

/** Every storage root an earlier version of this extension used. */
export function getLegacyStorageRoots(): string[] {
    return [
        join(homedir(), '.pi', 'agent', 'extensions', 'whatsapp-pi'),
        join(homedir(), '.pi', 'agent', 'extension', 'whatsapp-pi'),
        join(homedir(), '.pi', 'agent', 'whatsapp-pi')
    ];
}

export interface StoragePaths {
    root: string;
    legacyRoot: string;
    authStateDir: string;
    configPath: string;
    recentsDir: string;
    recentsPath: string;
    logDir: string;
    logPath: string;
    mediaDir: string;
    contactsPath: string;
}

export function createStoragePaths(root = getDefaultStorageRoot(), legacyRoot = getDefaultLegacyStorageRoot()): StoragePaths {
    return {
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
    };
}

export async function ensureStorageDirectories(paths: Pick<StoragePaths, 'root' | 'authStateDir' | 'recentsDir' | 'logDir'>) {
    await mkdir(paths.root, { recursive: true });
    await mkdir(paths.authStateDir, { recursive: true });
    await mkdir(paths.recentsDir, { recursive: true });
    await mkdir(paths.logDir, { recursive: true });
}

export async function pathExists(targetPath: string): Promise<boolean> {
    try {
        await access(targetPath);
        return true;
    } catch {
        return false;
    }
}

async function copyEntry(source: string, target: string) {
    const sourceStats = await stat(source);
    if (sourceStats.isDirectory()) {
        await mkdir(target, { recursive: true });
        const entries = await readdir(source, { withFileTypes: true });
        for (const entry of entries) {
            await copyEntry(join(source, entry.name), join(target, entry.name));
        }
        return;
    }

    if (await pathExists(target)) {
        return;
    }

    await cp(source, target, { force: false, preserveTimestamps: true });
}

export function fileLog(message: string) {
    // Same size-capped sink as every other writer in the extension, so
    // logMaxSizeMB actually bounds whatsapp-pi.log.
    logLine(`[${new Date().toISOString()}] ${message}`);
}

export async function migrateLegacyStorage(paths: Pick<StoragePaths, 'root' | 'legacyRoot'>): Promise<boolean> {
    // The well-known legacy home paths only apply when migrating into the real
    // default root. A custom root (tests, alternate installs) must never pull
    // in another installation's data.
    const knownLegacy = paths.root === getDefaultStorageRoot() ? getLegacyStorageRoots() : [];
    const legacyRoots = [paths.legacyRoot, ...knownLegacy]
        .filter((root, index, roots) => root && roots.indexOf(root) === index && root !== paths.root);

    let migrated = false;

    await mkdir(paths.root, { recursive: true });

    for (const legacyRoot of legacyRoots) {
        if (!(await pathExists(legacyRoot))) {
            continue;
        }

        const entries = await readdir(legacyRoot, { withFileTypes: true });

        for (const entry of entries) {
            await copyEntry(join(legacyRoot, entry.name), join(paths.root, entry.name));
        }

        migrated = true;
    }

    return migrated;
}
