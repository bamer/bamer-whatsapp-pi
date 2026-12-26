import { describe, expect, it, vi } from 'vitest';
import {
    findFirstJsonObjectEnd,
    parseConfig
} from '../../src/services/session-manager.config.ts';

describe('findFirstJsonObjectEnd', () => {
    it('finds the end of a balanced object', () => {
        expect(findFirstJsonObjectEnd('prefix {"a": 1} suffix')).toBe('prefix {"a": 1}'.length - 1);
    });

    it('ignores braces inside strings', () => {
        const data = '{"note": "a } b {", "n": 1} trailing';
        expect(data[findFirstJsonObjectEnd(data)]).toBe('}');
        expect(JSON.parse(data.slice(0, findFirstJsonObjectEnd(data) + 1))).toEqual({ note: 'a } b {', n: 1 });
    });

    it('handles escaped quotes and backslashes', () => {
        const data = '{"path": "C:\\\\temp\\"x", "ok": true} rest';
        const end = findFirstJsonObjectEnd(data);

        expect(end).toBeGreaterThan(0);
        expect(JSON.parse(data.slice(0, end + 1))).toEqual({ path: 'C:\\temp"x', ok: true });
    });

    it('returns -1 when the object never closes', () => {
        expect(findFirstJsonObjectEnd('{"a": 1')).toBe(-1);
        expect(findFirstJsonObjectEnd('no object here')).toBe(-1);
    });
});

describe('parseConfig', () => {
    it('parses a clean document', () => {
        expect(parseConfig('{"a": 1}')).toEqual({ config: { a: 1 }, recovered: false });
    });

    it('recovers the first object of a truncated document', () => {
        const parsed = parseConfig('{"a": 1} trailing garbage');

        expect(parsed).toEqual({ config: { a: 1 }, recovered: true });
    });

    it('rethrows when there is no recoverable object', () => {
        expect(() => parseConfig('not json at all')).toThrow();
    });
});

describe('cleanupStaleConfigTempFiles', () => {
    it('removes only the temp files of this config', async () => {
        const removed: string[] = [];
        const module = await loadConfigModule({
            readdir: vi.fn().mockResolvedValue([
                'config.json.123.tmp',
                'config.json.456.tmp',
                'config.json',
                'other.json.789.tmp'
            ]),
            rm: vi.fn(async (path: string) => { removed.push(path); })
        });

        await module.cleanupStaleConfigTempFiles('/fake/root', '/fake/root/config.json');

        expect(removed).toEqual([
            '/fake/root/config.json.123.tmp',
            '/fake/root/config.json.456.tmp'
        ]);
    });

    it('is a no-op when the storage root cannot be read', async () => {
        const module = await loadConfigModule({
            readdir: vi.fn().mockRejectedValue(new Error('ENOENT')),
            rm: vi.fn()
        });

        await expect(module.cleanupStaleConfigTempFiles('/nope', '/nope/config.json')).resolves.toBeUndefined();
    });
});

describe('removeConfigTempFile', () => {
    it('retries a failing removal and gives up after three attempts', async () => {
        const rm = vi.fn().mockRejectedValue(new Error('EBUSY'));
        vi.useFakeTimers();
        const promise = removeConfigTempFileWith(rm, '/tmp/x.tmp');
        await vi.runAllTimersAsync();
        await promise;

        expect(rm).toHaveBeenCalledTimes(3);
        vi.useRealTimers();
    });

    it('stops at the first success', async () => {
        const rm = vi.fn().mockResolvedValue(undefined);

        await removeConfigTempFileWith(rm, '/tmp/x.tmp');

        expect(rm).toHaveBeenCalledOnce();
    });
});

/**
 * The config helpers close over the fs/promises functions imported at module
 * load; each test swaps them through the module registry.
 */
async function loadConfigModule(fsPromises: Record<string, unknown>) {
    vi.resetModules();
    vi.doMock('fs/promises', () => fsPromises);
    return await import('../../src/services/session-manager.config.ts');
}

async function removeConfigTempFileWith(rm: ReturnType<typeof vi.fn>, path: string) {
    const module = await loadConfigModule({ rm });
    await module.removeConfigTempFile(path);
}
