import { beforeEach, describe, expect, it, vi } from 'vitest';
import { f, CONFIG_PATH, AUTH_DIR } from './helpers/session-manager-mocks.ts';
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

describe('SessionManager — state and validation', () => {
    let sm: SessionManager;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
        sm = makeManager();
    });

    describe('validateAndDeduplicateContacts warnings', () => {
        const seed = async (config: object) => {
            f.readFile.mockImplementation(async (path: string) => {
                if (path === CONFIG_PATH) return JSON.stringify(config);
                throw new Error('ENOENT');
            });
            await sm.ensureInitialized();
            f.writeFile.mockClear();
        };

        it('warns for duplicates within allowList and cross-list collisions', async () => {
            await seed({
                allowList: [{ number: '+clean1' }],
                allowedGroups: [{ number: 'g@g.us' }],
                ignoredNumbers: [],
                updateList: []
            });
            // Validation already deduped at load time — inject duplicates afterwards.
            (sm as any).allowList.push({ number: '+dup' }, { number: '+dup', name: 'Dup Alias' }, { number: 'g@g.us' });
            (sm as any).allowedGroups.push({ number: '+cross' });
            (sm as any).ignoredNumbers.push({ number: '+cross', name: 'Cross Ignored' });
            (sm as any).updateList.push({ number: '+cross', name: 'Cross Update' });

            const warnings = sm.validateAndDeduplicateContacts();

            expect(warnings.some((w) => w.includes('Duplicate number in allowList: +dup'))).toBe(true);
            expect(warnings.some((w) => w.includes('exists in allowList') && w.includes('and allowedGroups'))).toBe(true);
            expect(warnings.some((w) => w.includes('exists in allowedGroups') && w.includes('and ignoredNumbers'))).toBe(true);
            expect(warnings.some((w) => w.includes('and updateList'))).toBe(true);
            // Dedup applied: single +dup remains in allowList.
            expect(sm.getAllowList().filter((c) => c.number === '+dup')).toHaveLength(1);
        });

        it('warns when the same number spans three lists with alias context', async () => {
            await seed({ allowList: [], ignoredNumbers: [], allowedGroups: [], updateList: [] });
            (sm as any).ignoredNumbers.push({ number: '+ig' });
            (sm as any).allowedGroups.push({ number: '+ig', name: 'Also Ignored' });
            (sm as any).updateList.push({ number: '+ig', name: 'Also Update' });

            const warnings = sm.validateAndDeduplicateContacts();

            expect(warnings.some((w) => w.includes('+ig exists in allowedGroups (alias: Also Ignored) and ignoredNumbers'))).toBe(true);
            expect(warnings.some((w) => w.includes('(alias: Also Ignored) and updateList'))).toBe(true);
        });

        it('returns no warnings for clean lists', async () => {
            await seed({
                allowList: [{ number: '+1' }],
                allowedGroups: [{ number: '1@g.us' }],
                ignoredNumbers: [{ number: '+2' }],
                updateList: [{ number: '+3' }]
            });

            expect(sm.validateAndDeduplicateContacts()).toEqual([]);
        });
    });

    describe('auth state lifecycle', () => {
        it('getAuthState delegates to Baileys with the configured auth dir', async () => {
            f.useMultiFileAuthState.mockResolvedValue({ state: {}, saveCreds: vi.fn() });

            await sm.getAuthState();

            expect(f.useMultiFileAuthState).toHaveBeenCalledWith(AUTH_DIR);
            expect(f.ensureStorageRoots).toHaveBeenCalledWith(expect.objectContaining({ authStateDir: AUTH_DIR }));
        });

        it('markAuthStateAvailable saves once and is idempotent', async () => {
            await sm.markAuthStateAvailable();
            f.readFile.mockImplementation(async (path: string) => {
                if (path === join(AUTH_DIR, 'creds.json')) return '{}';
                throw new Error('ENOENT');
            });
            await expect(sm.isRegistered()).resolves.toBe(true);

            f.writeFile.mockClear();
            await sm.markAuthStateAvailable(); // already true -> no save
            expect(f.writeFile).not.toHaveBeenCalled();
        });

        it('deleteAuthState resets status and tolerates failures', async () => {
            await sm.setStatus('connected');
            await sm.deleteAuthState();

            expect(sm.getStatus()).toBe('logged-out');

            f.rm.mockRejectedValue(new Error('EBUSY'));
            f.writeFile.mockClear();
            await sm.deleteAuthState(); // error path: log, keep going
            expect(f.fileLog).toHaveBeenCalledWith(expect.stringContaining('Failed'));
        });

        it('syncAuthStateFromDisk downgrades connected->disconnected when creds vanish', async () => {
            await sm.setStatus('connected');
            // No creds.json on disk (readFile rejects).

            await sm.isRegistered(); // triggers sync

            expect(sm.getStatus()).toBe('disconnected');
        });

        it('syncAuthStateFromDisk keeps connected status when creds exist', async () => {
            await sm.setStatus('connected');
            f.readFile.mockImplementation(async (path: string) => {
                if (path === join(AUTH_DIR, 'creds.json')) return '{}';
                throw new Error('ENOENT');
            });

            const registered = await sm.isRegistered();

            expect(registered).toBe(true);
            expect(sm.getStatus()).toBe('connected');
        });
    });

    describe('settings setters persist through saveConfig', () => {
        beforeEach(() => {
            f.readFile.mockRejectedValue(new Error('ENOENT'));
            f.writeFile.mockClear();
        });

        it.each([
            ['setAutoConnect', true, 'getAutoConnect', true],
            ['setBrandVisibility', false, 'getBrandVisibility', false],
            ['setOpenaiKey', 'sk-new', 'getOpenaiKey', 'sk-new'],
            ['setVisionModel', 'custom-model', 'getVisionModel', 'custom-model'],
            ['setOperatorJid', 'op@s.whatsapp.net', 'getOperatorJid', 'op@s.whatsapp.net'],
            ['setFooterMode', 'compact', 'getFooterMode', 'compact'],
        ] as const)('%s persists the new value', async (setter, value, getter, expected) => {
            await (sm as any)[setter](value);
            expect((sm as any)[getter]()).toBe(expected);
            expect(f.writeFile).toHaveBeenCalled();
        });

        it('setAssistantName falls back to the default on empty input', async () => {
            await sm.setAssistantName('');
            expect(sm.getAssistantName()).toBe('Agent Pi');
        });
    });
});
