import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * The log sink resolves its directory from homedir(), so these tests point HOME
 * at a temp dir before importing the module fresh.
 */
const originalHome = process.env.HOME;
let fakeHome: string;

async function loadSink() {
    // Same module instance: the size cache is reset through the test hook, and
    // HOME is only read when the sink resolves a path at write time.
    const mod = await import('../../src/services/log-sink.ts');
    mod.__resetLogSinkForTests();
    return mod;
}

function logDir() {
    return join(fakeHome, '.pi', 'agent', 'extensions', 'bamer-whatsapp-pi');
}

function activeFile() {
    return join(logDir(), 'bamer-whatsapp-pi.log');
}

describe('log sink rotation', () => {
    beforeEach(() => {
        fakeHome = mkdtempSync(join(tmpdir(), 'wa-log-sink-'));
        process.env.HOME = fakeHome;
    });

    afterEach(() => {
        process.env.HOME = originalHome;
        try { rmSync(fakeHome, { recursive: true, force: true }); } catch { /* ignore */ }
    });

    it('writes to the single active file and bounds it by maxSizeMB', async () => {
        const sink = await loadSink();
        sink.configureLogSink({ maxSizeMB: 1, retentionDays: 7 });

        // ~3 MB of lines must roll into archives, leaving the active file small.
        const line = 'x'.repeat(1024) + '\n';
        for (let i = 0; i < 3 * 1024; i++) sink.logLine(line);

        const active = activeFile();
        expect(existsSync(active)).toBe(true);
        expect(statSync(active).size).toBeLessThan(1024 * 1024);

        const archives = readdirSync(logDir()).filter(
            (f) => f !== 'bamer-whatsapp-pi.log' && f.startsWith('bamer-whatsapp-pi-') && f.endsWith('.log'),
        );
        expect(archives.length).toBeGreaterThan(0);
    });

    it('ignores invalid rotation settings and keeps the previous policy', async () => {
        const sink = await loadSink();
        sink.configureLogSink({ maxSizeMB: 1, retentionDays: 7 });
        // Invalid values must not overwrite the valid policy.
        sink.configureLogSink({ maxSizeMB: 'huge' as any, retentionDays: Number.NaN });

        const line = 'x'.repeat(1024) + '\n';
        for (let i = 0; i < 2 * 1024; i++) sink.logLine(line);

        expect(statSync(activeFile()).size).toBeLessThan(1024 * 1024);
    });

    it('keeps at most 10 archived files', async () => {
        const sink = await loadSink();
        sink.configureLogSink({ maxSizeMB: 1, retentionDays: 3650 });

        const line = 'y'.repeat(1024) + '\n';
        for (let i = 0; i < 15 * 1024; i++) sink.logLine(line);

        const archives = readdirSync(logDir()).filter(
            (f) => f !== 'bamer-whatsapp-pi.log' && f.startsWith('bamer-whatsapp-pi-') && f.endsWith('.log'),
        );
        expect(archives.length).toBeLessThanOrEqual(10);
    });

    it('drops archives older than retentionDays', async () => {
        const sink = await loadSink();
        const dir = logDir();
        const { mkdirSync } = await import('fs');
        mkdirSync(dir, { recursive: true });

        const ancient = join(dir, 'bamer-whatsapp-pi-2000-01-01T00-00-00-000Z.log');
        writeFileSync(ancient, 'old\n');
        // pruneArchives ages files by mtime, not by filename.
        const { utimesSync } = await import('fs');
        const oldSeconds = Date.now() / 1000 - 30 * 24 * 60 * 60;
        utimesSync(ancient, oldSeconds, oldSeconds);

        sink.configureLogSink({ maxSizeMB: 1, retentionDays: 7 });
        const line = 'z'.repeat(1024) + '\n';
        for (let i = 0; i < 2 * 1024; i++) sink.logLine(line);

        expect(existsSync(ancient)).toBe(false);
    });

    it('honours a larger configured ceiling instead of the 5 MB default', async () => {
        const sink = await loadSink();
        sink.configureLogSink({ maxSizeMB: 10, retentionDays: 7 });

        const line = 'a'.repeat(1024) + '\n';
        for (let i = 0; i < 6 * 1024; i++) sink.logLine(line);

        // 6 MiB written with a 10 MiB ceiling → still one file, no rotation.
        const archives = readdirSync(logDir()).filter(
            (f) => f !== 'bamer-whatsapp-pi.log' && f.startsWith('bamer-whatsapp-pi-') && f.endsWith('.log'),
        );
        expect(archives.length).toBe(0);
        expect(statSync(activeFile()).size).toBeGreaterThan(5 * 1024 * 1024);
    });

    it('routes every writer through the same capped file', async () => {
        const sink = await loadSink();
        sink.configureLogSink({ maxSizeMB: 1, retentionDays: 7 });

        // Lines from the three historical sinks, plus the logger facade.
        const { fileLog } = await import('../../src/services/storage-path.ts');
        const { WhatsAppPiLogger } = await import('../../src/services/bamer-whatsapp-pi.logger.ts');
        const logger = new WhatsAppPiLogger(false);

        fileLog('from storage-path');
        logger.log('from logger');
        sink.logWith('[MessageSender] ', 'from sender');

        const content = readFileSync(activeFile(), 'utf8');
        expect(content).toContain('from storage-path');
        expect(content).toContain('from logger');
        expect(content).toContain('from sender');
    });
});
