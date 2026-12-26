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

const withContact = async (number = '+33123456789') => {
    const sm = makeManager();
    await sm.addNumber(number, 'Ana');
    return sm;
};

describe('SessionManager — contact and group languages', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    });

    it('normalises the languages of an allowed contact', async () => {
        const sm = await withContact();

        await sm.setContactLanguages('+33123456789', ' LO, EN ');

        expect(sm.getContactLanguages('+33123456789')).toBe('lo,en');
    });

    it('clears the languages of an allowed contact with an empty value', async () => {
        const sm = await withContact();
        await sm.setContactLanguages('+33123456789', 'fr');

        await sm.setContactLanguages('+33123456789', '   ');

        expect(sm.getContactLanguages('+33123456789')).toBe('');
    });

    it('ignores an unknown contact', async () => {
        const sm = makeManager();

        await sm.setContactLanguages('+999', 'fr');

        expect(sm.getContactLanguages('+999')).toBeUndefined();
    });

    it('normalises the languages of an allowed group', async () => {
        const sm = makeManager();
        await sm.addAllowedGroup('120363@g.us', 'Famille');

        await sm.setAllowedGroupLanguages('120363@g.us', ' FR, EN ');

        expect(sm.getAllowedGroupLanguages('120363@g.us')).toBe('fr,en');
    });

    it('clears the group languages and ignores an unknown group', async () => {
        const sm = makeManager();
        await sm.addAllowedGroup('120363@g.us');
        await sm.setAllowedGroupLanguages('120363@g.us', 'fr');
        await sm.setAllowedGroupLanguages('120363@g.us', '');
        expect(sm.getAllowedGroupLanguages('120363@g.us')).toBe('');

        await sm.setAllowedGroupLanguages('999@g.us', 'fr');
        expect(sm.getAllowedGroupLanguages('999@g.us')).toBeUndefined();
    });
});

describe('SessionManager — reply groups', () => {
    beforeEach(() => vi.clearAllMocks());

    it('ignores a JID that is not a group', async () => {
        const sm = makeManager();

        await sm.addReplyGroup('+33123456789', 'Not a group');

        expect(sm.getReplyGroups()).toHaveLength(0);
    });

    it('does not rewrite an existing reply group without a new name', async () => {
        const sm = makeManager();
        await sm.addReplyGroup('120363@g.us', 'Famille');
        f.writeFile.mockClear();

        await sm.addReplyGroup('120363@g.us');
        await sm.addReplyGroup('120363@g.us', 'Another name');

        expect(sm.getReplyGroups()).toEqual([{ number: '120363@g.us', name: 'Famille' }]);
        expect(f.writeFile).not.toHaveBeenCalled();
    });

    it('fills the name of an existing reply group', async () => {
        const sm = makeManager();
        await sm.addReplyGroup('120363@g.us');

        await sm.addReplyGroup('120363@g.us', 'Famille');

        expect(sm.getReplyGroups()[0].name).toBe('Famille');
    });
});

describe('SessionManager — settings and status ownership', () => {
    beforeEach(() => vi.clearAllMocks());

    it('persists the agent signature', async () => {
        const sm = makeManager();

        await sm.setAgentSignature('✳');

        expect(sm.getAgentSignature()).toBe('✳');
    });

    it('reports whether an on-disk config was loaded', async () => {
        const sm = makeManager();
        expect(sm.hasPersistedConfig()).toBe(false);

        f.readFile.mockResolvedValue(JSON.stringify({ allowList: [] }));
        await sm.ensureInitialized();

        expect(sm.hasPersistedConfig()).toBe(true);
    });

    const writtenConfig = () => JSON.parse(f.writeFile.mock.calls[0][1] as string);

    it('adopts a status without owning it: the on-disk value wins', async () => {
        const sm = makeManager();
        f.readFile.mockResolvedValue(JSON.stringify({ status: 'disconnected' }));
        f.writeFile.mockClear();

        sm.markStatusUnowned('connected');
        await sm.saveConfig();

        expect(sm.getStatus()).toBe('connected');
        expect(writtenConfig().status).toBe('disconnected');
    });

    it('owns a status set through setStatus', async () => {
        const sm = makeManager();
        f.readFile.mockResolvedValue(JSON.stringify({ status: 'disconnected' }));
        f.writeFile.mockClear();

        await sm.setStatus('connected');

        expect(sm.getStatus()).toBe('connected');
        expect(writtenConfig().status).toBe('connected');
    });

    it('exposes the connection lock path inside the storage root', () => {
        const sm = makeManager();

        expect(sm.getConnectionLockPath()).toContain('connection.lock');
    });

    it('remembers that the QR welcome was sent', async () => {
        const sm = makeManager();
        expect(sm.hasSentQrWelcome()).toBe(false);

        await sm.markQrWelcomeSent();

        expect(sm.hasSentQrWelcome()).toBe(true);
    });
});
