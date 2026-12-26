import { beforeEach, describe, expect, it, vi } from 'vitest';
import { f, CONFIG_PATH } from './helpers/session-manager-mocks.ts';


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

describe('SessionManager — list CRUD', () => {
    let sm: SessionManager;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
        sm = makeManager();
    });

    describe('allow-list CRUD edge cases', () => {
        beforeEach(async () => {
            f.readFile.mockRejectedValue(new Error('ENOENT'));
            await sm.ensureInitialized();
            f.writeFile.mockClear();
        });

        it('addNumber unwraps nested objects and rejects non-string numbers', async () => {
            await sm.addNumber({ number: { number: '+111' } } as any);
            expect(sm.isAllowed('+111')).toBe(true);

            const before = sm.getAllowList().length;
            await sm.addNumber(42 as any);
            expect(sm.getAllowList().length).toBe(before);
            expect(f.fileLog).toHaveBeenCalledWith(expect.stringContaining('[SessionManager] Attempted to add invalid number'));
        });

        it('addNumber redirects group JIDs to allowedGroups', async () => {
            await sm.addNumber('777@g.us', 'Redirected');

            expect(sm.isAllowedGroup('777@g.us')).toBe(true);
            expect(sm.getAllowList()).toHaveLength(0);
        });

        it('addNumber backfills the alias on an existing entry without saving again', async () => {
            await sm.addNumber('+111');           // save #1
            f.writeFile.mockClear();
            await sm.addNumber('+111', 'Ana');    // backfills name -> save
            expect(sm.getAllowList()[0].name).toBe('Ana');
            expect(f.writeFile).toHaveBeenCalledTimes(1);

            f.writeFile.mockClear();
            await sm.addNumber('+111', 'Ana 2');  // name already set -> no save
            expect(sm.getAllowList()[0].name).toBe('Ana');
            expect(f.writeFile).not.toHaveBeenCalled();
        });

        it('removeNumber removes by exact number', async () => {
            await sm.addNumber('+111');
            await sm.removeNumber('+111');
            expect(sm.getAllowList()).toHaveLength(0);
        });

        it('setContactSendNumber / removeContactSendNumber round-trip', async () => {
            await sm.addNumber('+111');
            await sm.setContactSendNumber('+111', '+5511999998888');
            expect(sm.getAllowList()[0].sendNumber).toBe('+5511999998888');

            await sm.removeContactSendNumber('111@s.whatsapp.net');
            expect(sm.getAllowList()[0].sendNumber).toBeUndefined();
        });

        it('send-number setters ignore unknown contacts without throwing', async () => {
            await expect(sm.setContactSendNumber('+unknown', '+555')).resolves.toBeUndefined();
            await expect(sm.removeContactSendNumber('+unknown')).resolves.toBeUndefined();
        });

        it('alias setters ignore empty aliases and unknown contacts', async () => {
            await sm.addNumber('+111', 'Original');
            f.writeFile.mockClear();

            await sm.setAllowedContactAlias('+111', '   '); // empty -> early return
            expect(sm.getAllowList()[0].name).toBe('Original');

            await sm.setAllowedContactAlias('+unknown', 'X'); // unknown -> no-op
            expect(f.writeFile).not.toHaveBeenCalled();
        });

        it('removeAllowedContactAlias only acts when an alias exists', async () => {
            await sm.addNumber('+111', 'Ana');
            await sm.removeAllowedContactAlias('+111');
            expect(sm.getAllowList()[0].name).toBeUndefined();

            f.writeFile.mockClear();
            await sm.removeAllowedContactAlias('+111'); // no alias left -> no save
            await sm.removeAllowedContactAlias('+unknown');
            expect(f.writeFile).not.toHaveBeenCalled();
        });
    });

    describe('group CRUD edge cases', () => {
        beforeEach(async () => {
            f.readFile.mockRejectedValue(new Error('ENOENT'));
            await sm.ensureInitialized();
            f.writeFile.mockClear();
        });

        it('addAllowedGroup rejects non-group JIDs', async () => {
            await sm.addAllowedGroup('+33123456789');
            expect(sm.getAllowedGroups()).toHaveLength(0);
            expect(f.fileLog).toHaveBeenCalledWith(expect.stringContaining('[SessionManager] Attempted to add invalid number'));
        });

        it('addAllowedGroup backfills name like addNumber', async () => {
            await sm.addAllowedGroup('1@g.us');
            f.writeFile.mockClear();
            await sm.addAllowedGroup('1@g.us', 'Named');
            expect(sm.getAllowedGroup('1@g.us')?.name).toBe('Named');
            expect(f.writeFile).toHaveBeenCalledTimes(1);

            f.writeFile.mockClear();
            await sm.addAllowedGroup('1@g.us', 'Other');
            expect(f.writeFile).not.toHaveBeenCalled();
        });

        it('removeAllowedGroup removes by JID', async () => {
            await sm.addAllowedGroup('1@g.us');
            await sm.removeAllowedGroup('1@g.us');
            expect(sm.getAllowedGroups()).toHaveLength(0);
        });

        it('group alias setters guard against empty alias, unknown group and missing alias', async () => {
            await sm.addAllowedGroup('1@g.us', 'G');

            await sm.setAllowedGroupAlias('1@g.us', '  ');
            expect(sm.getAllowedGroup('1@g.us')?.name).toBe('G');

            await sm.setAllowedGroupAlias('unknown@g.us', 'X');
            await sm.removeAllowedGroupAlias('unknown@g.us');
            expect(sm.getAllowedGroups()[0].name).toBe('G');

            await sm.removeAllowedGroupAlias('1@g.us');
            expect(sm.getAllowedGroup('1@g.us')?.name).toBeUndefined();

            f.writeFile.mockClear();
            await sm.removeAllowedGroupAlias('1@g.us'); // nothing left -> no save
            expect(f.writeFile).not.toHaveBeenCalled();
        });
    });

    describe('ignored numbers tracking', () => {
        it('trackIgnoredNumber skips allowed numbers and duplicates', async () => {
            await sm.addNumber('+allowed');
            f.writeFile.mockClear();

            await sm.trackIgnoredNumber('+allowed');      // allowed -> skip
            expect(sm.getIgnoredNumbers()).toHaveLength(0);
            expect(f.writeFile).not.toHaveBeenCalled();

            await sm.trackIgnoredNumber('+stranger', 'Stranger');
            expect(sm.getIgnoredNumbers()).toEqual([{ number: '+stranger', name: 'Stranger' }]);

            f.writeFile.mockClear();
            await sm.trackIgnoredNumber('+stranger');     // already ignored -> skip
            expect(f.writeFile).not.toHaveBeenCalled();
        });

        it('adding a previously ignored number clears it from the ignore list', async () => {
            await sm.trackIgnoredNumber('+333');
            expect(sm.getIgnoredNumbers()).toHaveLength(1);

            await sm.addNumber('+333');
            expect(sm.getIgnoredNumbers()).toHaveLength(0);
        });

        it('removeIgnoredNumber removes by number', async () => {
            await sm.trackIgnoredNumber('+444');
            await sm.removeIgnoredNumber('+444');
            expect(sm.getIgnoredNumbers()).toHaveLength(0);
        });
    });

    describe('update list', () => {
        it('isAllowedUpdateTarget reloads from disk and matches +prefix, raw, LID and group formats', async () => {
            f.readFile.mockImplementation(async (path: string) => {
                if (path === CONFIG_PATH) {
                    return JSON.stringify({
                        updateList: [
                            { number: '+33684136128' },
                            { number: '64175502004378@lid' },
                            { number: '120363409409770410@g.us' }
                        ]
                    });
                }
                throw new Error('ENOENT');
            });

            await expect(sm.isAllowedUpdateTarget('33684136128@s.whatsapp.net')).resolves.toBe(true);
            await expect(sm.isAllowedUpdateTarget('64175502004378@lid')).resolves.toBe(true); // full LID JID as received
            await expect(sm.isAllowedUpdateTarget('120363409409770410@g.us')).resolves.toBe(true);
            await expect(sm.isAllowedUpdateTarget('+99999999@s.whatsapp.net')).resolves.toBe(false);
        });

        it('reload failure keeps the in-memory list (no crash)', async () => {
            await sm.addUpdateNumber('+inmemory');
            f.readFile.mockRejectedValue(new Error('ENOENT'));

            await expect(sm.isAllowedUpdateTarget('+inmemory')).resolves.toBe(true);
        });

        it('addUpdateNumber accepts object args, rejects junk, backfills names', async () => {
            await sm.addUpdateNumber({ number: '+obj' } as any);
            expect(sm.getUpdateList().map((c) => c.number)).toContain('+obj');

            await sm.addUpdateNumber(undefined as any);
            await sm.addUpdateNumber('');
            expect(sm.getUpdateList()).toHaveLength(1);

            f.writeFile.mockClear();
            await sm.addUpdateNumber('+obj', 'Named');
            expect(sm.getUpdateList()[0].name).toBe('Named');
            expect(f.writeFile).toHaveBeenCalledTimes(1);

            f.writeFile.mockClear();
            await sm.addUpdateNumber('+obj', 'Again');
            expect(f.writeFile).not.toHaveBeenCalled();
        });

        it('removeUpdateNumber filters by number', async () => {
            await sm.addUpdateNumber('+a');
            await sm.addUpdateNumber('+b');
            await sm.removeUpdateNumber('+a');
            expect(sm.getUpdateList().map((c) => c.number)).toEqual(['+b']);
        });
    });

});
