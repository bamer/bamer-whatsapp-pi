import { beforeEach, describe, expect, it, vi } from 'vitest';
import { f, ROOT, CONFIG_PATH, AUTH_DIR } from './helpers/session-manager-mocks.ts';
import { join } from "node:path";

vi.mock('../../src/services/storage-path.ts', async () => (await import('./helpers/session-manager-mocks.ts')).storagePathMockModule);
vi.mock('baileys', async () => (await import('./helpers/session-manager-mocks.ts')).baileysMockModule);
vi.mock('fs/promises', async () => (await import('./helpers/session-manager-mocks.ts')).fsPromisesMockModule);

import { SessionManager } from '../../src/services/session.manager.ts';

/** A manager with mocked FS. Default: no config file, no creds. */
const makeManager = () => {
    f.readFile.mockRejectedValue(new Error('ENOENT'));
    f.writeFile.mockResolvedValue(undefined);
    f.mkdir.mockResolvedValue(undefined);
    f.rename.mockResolvedValue(undefined);
    f.rm.mockResolvedValue(undefined);
    f.readdir.mockResolvedValue([]);
    return new SessionManager();
};

describe('SessionManager — extra coverage', () => {
    let sm: SessionManager;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
        sm = makeManager();
    });

    describe('cleanContact', () => {
        it('accepts a plain string as number-only contact', () => {
            expect(SessionManager.cleanContact('+33123456789')).toEqual({ number: '+33123456789' });
        });

        it('unwraps nested {number:{number:...}} objects from legacy bugs', () => {
            expect(SessionManager.cleanContact({ number: { number: '+111' }, name: 'A' }))
                .toEqual({ number: '+111', name: 'A', sendNumber: undefined });
            expect(SessionManager.cleanContact({ number: { number: { number: '+222' } } }))
                .toEqual({ number: '+222', name: undefined, sendNumber: undefined });
        });

        it('returns null for invalid shapes', () => {
            expect(SessionManager.cleanContact(null)).toBeNull();
            expect(SessionManager.cleanContact(42)).toBeNull();
            expect(SessionManager.cleanContact({ noNumberHere: true })).toBeNull();
        });
    });

    describe('setGroupJidForAuth', () => {
        it('sanitizes the group JID into a dedicated auth directory', () => {
            sm.setGroupJidForAuth('120363409409770410@g.us');
            expect(sm.getAuthStateDir()).toBe(join(ROOT, 'auth-120363409409770410_g_us'));
        });
    });

    describe('config loading and recovery', () => {
        it('keeps defaults when the config file is missing', async () => {
            await sm.ensureInitialized();

            expect(sm.getStatus()).toBe('logged-out');
            expect(sm.getAutoConnect()).toBe(false);
            expect(sm.getAgentSignature()).toBe('π');
            expect(sm.getAssistantName()).toBe('Agent Pi');
        });

        it('loads a valid config with all fields', async () => {
            f.readFile.mockImplementation(async (path: string) => {
                if (path === join(AUTH_DIR, 'creds.json')) return '{}';
                if (path === CONFIG_PATH) {
                    return JSON.stringify({
                        status: 'connected',
                        hasAuthState: true,
                        brandVisibility: false,
                        openaiKey: 'sk-test',
                        visionModel: 'gpt-4o-mini',
                        operatorJid: '33684136128@s.whatsapp.net',
                        autoConnect: true,
                        assistantName: 'Carl',
                        agentSignature: 'π',
                        logMaxSizeMB: 10,
                        logRetentionDays: 30,
                        allowList: [{ number: '+33123456789', name: 'Ana' }],
                        allowedGroups: [{ number: '123@g.us', name: 'Family' }],
                        ignoredNumbers: [{ number: '+39988776655' }],
                        updateList: [{ number: '+33684136128' }]
                    });
                }
                throw new Error('ENOENT');
            });

            await sm.ensureInitialized();

            expect(sm.getStatus()).toBe('connected');
            expect(sm.getBrandVisibility()).toBe(false);
            expect(sm.getOpenaiKey()).toBe('sk-test');
            expect(sm.getVisionModel()).toBe('gpt-4o-mini');
            expect(sm.getOperatorJid()).toBe('33684136128@s.whatsapp.net');
            expect(sm.getAutoConnect()).toBe(true);
            expect(sm.getAssistantName()).toBe('Carl');
            expect(sm.getLogMaxSizeMB()).toBe(10);
            expect(sm.getLogRetentionDays()).toBe(30);
            expect(sm.getAllowList().map((c) => c.number)).toEqual(['+33123456789']);
            expect(sm.getAllowedGroups().map((c) => c.number)).toEqual(['123@g.us']);
            expect(sm.getIgnoredNumbers()).toHaveLength(1);
            expect(sm.getUpdateList().map((c) => c.number)).toEqual(['+33684136128']);
        });

        it('recovers the first JSON object when the file has trailing garbage', async () => {
            const goodConfig = JSON.stringify({ status: 'connected', allowList: [{ number: '+111' }] });
            // Simulates a truncated double-write: valid object then junk (with braces inside strings).
            const corrupted = goodConfig + '{"broken": "va{l \\"q}uote"';

            f.readFile.mockImplementation(async (path: string) => {
                if (path === join(AUTH_DIR, 'creds.json')) return '{}';
                if (path === CONFIG_PATH) return corrupted;
                throw new Error('ENOENT');
            });

            await sm.ensureInitialized();

            expect(sm.getStatus()).toBe('connected');
            expect(sm.getAllowList().map((c) => c.number)).toEqual(['+111']);
            // Recovery triggers an immediate re-save of a clean config.
            expect(f.writeFile).toHaveBeenCalled();
        });

        it('tolerates a totally unparseable config (no JSON object found)', async () => {
            f.readFile.mockImplementation(async (path: string) => {
                if (path === CONFIG_PATH) return 'not json at all ]]';
                throw new Error('ENOENT');
            });

            await expect(sm.ensureInitialized()).resolves.toBeUndefined();
            expect(sm.getStatus()).toBe('logged-out');
        });

        it('migrates group JIDs mistakenly stored in allowList into allowedGroups', async () => {
            f.readFile.mockImplementation(async (path: string) => {
                if (path === CONFIG_PATH) {
                    return JSON.stringify({
                        allowList: [
                            { number: '+33123456789' },
                            { number: '999@g.us', name: 'Stray Group' }
                        ]
                    });
                }
                throw new Error('ENOENT');
            });

            await sm.ensureInitialized();

            expect(sm.getAllowList().map((c) => c.number)).toEqual(['+33123456789']);
            expect(sm.getAllowedGroups().map((c) => c.number)).toContain('999@g.us');
        });

        it('mergeContacts backfills missing names without overwriting existing ones', async () => {
            f.readFile.mockImplementation(async (path: string) => {
                if (path === CONFIG_PATH) {
                    return JSON.stringify({
                        allowedGroups: [{ number: '1@g.us', name: 'Kept' }],
                        allowList: [
                            { number: '2@g.us' },
                            { number: '1@g.us' } // duplicate across lists -> migrated & merged
                        ]
                    });
                }
                throw new Error('ENOENT');
            });

            await sm.ensureInitialized();

            const groups = sm.getAllowedGroups();
            const kept = groups.find((g) => g.number === '1@g.us');
            expect(kept?.name).toBe('Kept'); // not overwritten
            expect(groups.map((g) => g.number)).toContain('2@g.us');
        });
    });

    describe('saveConfig robustness', () => {
        it('preserves an externally modified updateList instead of the in-memory one', async () => {
            // Disk already contains an updateList written by another process.
            f.readFile.mockImplementation(async (path: string) => {
                if (path === CONFIG_PATH) {
                    return JSON.stringify({ updateList: [{ number: '+external', name: 'External Edit' }] });
                }
                throw new Error('ENOENT');
            });

            await sm.saveConfig();

            const saved = JSON.parse(f.writeFile.mock.calls[0][1]);
            expect(saved.updateList).toEqual([{ number: '+external', name: 'External Edit' }]);
        });

        it('falls back to direct write when atomic rename fails (Windows EPERM)', async () => {
            f.rename.mockRejectedValue(new Error('EPERM'));
            f.readFile.mockRejectedValue(new Error('ENOENT'));

            await sm.saveConfig();

            expect(f.writeFile).toHaveBeenCalledWith(CONFIG_PATH, expect.stringContaining('"allowList"'));
            expect(f.rm).toHaveBeenCalledWith(expect.stringContaining('.tmp'), { force: true });
        });

        it('cleans up the temp file and logs on total failure', async () => {
            f.writeFile.mockRejectedValue(new Error('disk full'));
            f.readFile.mockRejectedValue(new Error('ENOENT'));

            await sm.saveConfig();

            expect(f.rm).toHaveBeenCalledWith(expect.stringContaining('.tmp'), { force: true });
            expect(f.fileLog).toHaveBeenCalledWith(expect.stringContaining('Failed to save config'));
        });
    });

    describe('stale temp file cleanup', () => {
        it('removes leftover config .tmp files on init', async () => {
            f.readdir.mockResolvedValue([
                'config.json.1234.1800000000000.tmp',
                'other.tmp',
                'contacts.json'
            ] as any);

            await sm.ensureInitialized();

            expect(f.rm).toHaveBeenCalledTimes(1);
            expect(f.rm).toHaveBeenCalledWith(join(ROOT, 'config.json.1234.1800000000000.tmp'), { force: true });
        });

        it('tolerates a missing directory while cleaning temp files', async () => {
            f.readdir.mockRejectedValue(new Error('ENOENT'));

            await expect(sm.ensureInitialized()).resolves.toBeUndefined();
        });
    });

});
