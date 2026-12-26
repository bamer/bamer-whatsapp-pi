import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * WhatsAppPiLogger is now a thin facade over the shared log sink, which owns
 * rotation for the single active file `whatsapp-pi.log`. The old contract
 * (a separate rotating `whatsapp-pi-<timestamp>.log` family per logger
 * instance) is what allowed the active file to grow unbounded.
 */

const f = vi.hoisted(() => ({
    appendFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    readdirSync: vi.fn().mockReturnValue([]),
    renameSync: vi.fn(),
    statSync: vi.fn(),
    unlinkSync: vi.fn(),
    writeFileSync: vi.fn()
}));

vi.mock('fs', () => ({
    appendFileSync: f.appendFileSync,
    mkdirSync: f.mkdirSync,
    readdirSync: f.readdirSync,
    renameSync: f.renameSync,
    statSync: f.statSync,
    unlinkSync: f.unlinkSync,
    writeFileSync: f.writeFileSync,
    default: { appendFileSync: f.appendFileSync }
}));

vi.mock('os', () => ({
    homedir: () => '/fake/home'
}));

import { WhatsAppPiLogger } from '../../src/services/bamer-whatsapp-pi.logger.ts';
import { __resetLogSinkForTests, configureLogSink } from '../../src/services/log-sink.ts';

const ACTIVE = '/fake/home/.pi/agent/extensions/bamer-whatsapp-pi/bamer-whatsapp-pi.log';

describe('WhatsAppPiLogger', () => {
    let logger: WhatsAppPiLogger;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
        f.readdirSync.mockReturnValue([] as any);
        f.statSync.mockReturnValue({ size: 0, mtimeMs: 1_800_000_000_000 });
        __resetLogSinkForTests();
        logger = new WhatsAppPiLogger(false, 5, 7);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('writes info logs to the single active whatsapp-pi.log file', () => {
        logger.info('[WhatsApp-Pi] info');

        expect(f.appendFileSync).toHaveBeenCalledTimes(1);
        const [path, line] = f.appendFileSync.mock.calls[0];
        expect(path).toBe(ACTIVE);
        expect(String(line)).toMatch(/^\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\] \[INFO\] \[WhatsApp-Pi\] info\n$/);
    });

    it('writes warn/error/log levels with extra args appended', () => {
        logger.warn('[WhatsApp-Pi] warn');
        logger.error('[WhatsApp-Pi] error', 'detail');
        logger.log('[WhatsApp-Pi] log', 42);

        const levels = f.appendFileSync.mock.calls.map(([, line]) =>
            String(line).split('] [')[1]?.slice(0, 5)
        );
        expect(levels).toEqual(['WARN', 'ERROR', 'LOG']);
        expect(f.appendFileSync.mock.calls[1][1]).toContain('[WhatsApp-Pi] error detail');
        expect(f.appendFileSync.mock.calls[2][1]).toContain('[WhatsApp-Pi] log 42');
    });

    it('rotates the active file instead of starting a parallel file family', () => {
        // Active file already above the configured ceiling at first write.
        f.statSync.mockImplementation((() => ({ size: 6 * 1024 * 1024, mtimeMs: 1_800_000_000_000 })) as any);

        const rotated = new WhatsAppPiLogger(false, 5, 7);
        __resetLogSinkForTests();
        configureLogSink({ maxSizeMB: 5, retentionDays: 7 });
        rotated.info('after rotation');

        expect(f.renameSync).toHaveBeenCalled();
        const [from, to] = f.renameSync.mock.calls[0];
        expect(from).toBe(ACTIVE);
        expect(String(to)).toMatch(/bamer-whatsapp-pi-\d{4}-\d{2}-\d{2}T.*\.log$/);
        // The append still targets the active path, never the archive.
        expect(f.appendFileSync.mock.calls[0][0]).toBe(ACTIVE);
    });

    it('does not rotate while under the size cap', () => {
        f.statSync.mockImplementation((() => ({ size: 1024, mtimeMs: 1_800_000_000_000 })) as any);
        __resetLogSinkForTests();
        configureLogSink({ maxSizeMB: 5, retentionDays: 7 });

        new WhatsAppPiLogger(false, 5, 7).info('small');

        expect(f.renameSync).not.toHaveBeenCalled();
    });

    it('accepts a rotation policy update without throwing', () => {
        expect(() => logger.updateConfig(10, 30)).not.toThrow();

        logger.info('after update');
        expect(f.appendFileSync).toHaveBeenCalled();
    });

    it('survives an unreadable archive directory during rotation', () => {
        f.statSync.mockImplementation((() => ({ size: 6 * 1024 * 1024, mtimeMs: 1_800_000_000_000 })) as any);
        f.readdirSync.mockImplementation(() => { throw new Error('EACCES'); });

        try {
            __resetLogSinkForTests();
            configureLogSink({ maxSizeMB: 5, retentionDays: 7 });
            new WhatsAppPiLogger(false, 5, 7).info('after rotation');

            expect(f.renameSync).toHaveBeenCalled();
        } finally {
            f.readdirSync.mockReset();
            f.statSync.mockReset();
        }
    });

    it('keeps writing when the rotation rename fails', () => {
        f.statSync.mockImplementation((() => ({ size: 6 * 1024 * 1024, mtimeMs: 1_800_000_000_000 })) as any);
        f.renameSync.mockImplementation(() => { throw new Error('EBUSY'); });

        try {
            __resetLogSinkForTests();
            configureLogSink({ maxSizeMB: 5, retentionDays: 7 });
            new WhatsAppPiLogger(false, 5, 7).info('retry next time');

            // The line still reaches the active file.
            expect(f.appendFileSync).toHaveBeenCalled();
        } finally {
            f.renameSync.mockReset();
            f.statSync.mockReset();
        }
    });

    it('honours the configured retention window for archives', () => {
        const stale = '/fake/home/.pi/agent/extensions/bamer-whatsapp-pi/bamer-whatsapp-pi-stale.log';
        const fresh = '/fake/home/.pi/agent/extensions/bamer-whatsapp-pi/bamer-whatsapp-pi-fresh.log';
        f.readdirSync.mockReturnValue(['bamer-whatsapp-pi-stale.log', 'bamer-whatsapp-pi-fresh.log'] as any);
        const dayMs = 24 * 60 * 60 * 1000;
        f.statSync.mockImplementation(((p: string) => {
            if (p === stale) return { size: 10, mtimeMs: 1_800_000_000_000 - 10 * dayMs };
            if (p === fresh) return { size: 10, mtimeMs: 1_800_000_000_000 - 1 * dayMs };
            return { size: 0, mtimeMs: 1_800_000_000_000 };
        }) as any);

        __resetLogSinkForTests();
        configureLogSink({ maxSizeMB: 1, retentionDays: 7 });
        // Force a rotation so pruning runs.
        f.statSync.mockImplementation(((p: string) => {
            if (p === stale) return { size: 10, mtimeMs: 1_800_000_000_000 - 10 * dayMs };
            if (p === fresh) return { size: 10, mtimeMs: 1_800_000_000_000 - 1 * dayMs };
            return { size: 2 * 1024 * 1024, mtimeMs: 1_800_000_000_000 };
        }) as any);
        new WhatsAppPiLogger(false, 1, 7).info('trigger rotation');

        expect(f.unlinkSync).toHaveBeenCalledWith(stale);
        expect(f.unlinkSync).not.toHaveBeenCalledWith(fresh);
    });
});
