import { beforeEach, describe, expect, it, vi } from 'vitest';
import { f } from './helpers/session-manager-mocks.ts';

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

/** A manager whose config file on disk carries the given shape. */
const loadConfig = async (config: unknown) => {
    const sm = makeManager();
    f.readFile.mockResolvedValue(JSON.stringify(config));
    await sm.ensureInitialized();
    return sm;
};

describe('SessionManager — config loading edges', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    });

    it('keeps the send number and languages of a stored contact', async () => {
        const sm = await loadConfig({
            allowList: [{ number: '+111', sendNumber: '+555', languages: 'fr,en' }]
        });

        const contact = sm.getAllowList()[0];
        expect(contact.sendNumber).toBe('+555');
        expect(contact.languages).toBe('fr,en');
    });

    it('loads the whatsapp contacts list as-is', async () => {
        const sm = await loadConfig({ whatsappContacts: [{ id: 'a@s.whatsapp.net', name: 'A' }] });

        expect((sm as any).whatsappContacts).toEqual([{ id: 'a@s.whatsapp.net', name: 'A' }]);
    });

    it('honors a compact footer mode from the config', async () => {
        const sm = await loadConfig({ footerMode: 'compact' });

        expect(sm.getFooterMode()).toBe('compact');
    });

    it('reloads an update list that the config no longer carries', async () => {
        const sm = await loadConfig({ status: 'connected' });

        await expect(sm.isAllowedUpdateTarget('+111')).resolves.toBe(false);
        expect(sm.getUpdateList()).toEqual([]);
    });

    it('adds a reply group when the reloaded config carries none', async () => {
        const sm = await loadConfig({ allowList: [] });

        await sm.addReplyGroup('120363@g.us', 'Sport');

        expect(sm.isReplyEnabledGroup('120363@g.us')).toBe(true);
    });

    it('matches allowed contacts written with a + prefix', async () => {
        const sm = await loadConfig({ allowList: [{ number: '+111' }] });

        expect(sm.getAllowedContact('+111@s.whatsapp.net')?.number).toBe('+111');
    });

    it('finds an allowed group by its JID', async () => {
        const sm = await loadConfig({ allowedGroups: [{ number: '120363@g.us', name: 'Famille' }] });

        expect(sm.getAllowedGroup('120363@g.us')?.name).toBe('Famille');
        expect(sm.getAllowedGroup('999@g.us')).toBeUndefined();
    });

    it('warns about a nameless duplicate inside the allow list', async () => {
        await loadConfig({ allowList: [{ number: '+111', name: 'A' }, { number: '+111' }] });

        expect(f.fileLog).toHaveBeenCalledWith(
            expect.stringContaining('Duplicate number in allowList: +111 (alias: none)')
        );
    });

    it('warns about a nameless number shared by both lists', async () => {
        await loadConfig({ allowList: [{ number: '+111' }], updateList: [{ number: '+111' }] });

        expect(f.fileLog).toHaveBeenCalledWith(
            expect.stringContaining('(alias: none) and updateList (alias: none)')
        );
    });
});