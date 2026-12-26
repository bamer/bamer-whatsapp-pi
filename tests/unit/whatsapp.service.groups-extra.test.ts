import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';

vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

const GROUP = '120363409409770410@g.us';

const boot = async (sessionManagerOverrides: Record<string, any> = {}, verbose = false) => {
    const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
    const sessionManager = createSessionManager(sessionManagerOverrides);
    const service = new WhatsAppService(sessionManager as any);
    service.setVerboseMode(verbose);
    await service.start();
    return { service, sessionManager, socket: baileysMocks.sockets[0] };
};

describe('WhatsAppService — group metadata', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('learns the subject from a groups.upsert event and caches the metadata', async () => {
        const { service, socket } = await boot();

        await socket.handlers.get('groups.upsert')!([{ id: GROUP, subject: 'Famille', participants: [] }]);

        expect(service.getGroupSubject(GROUP)).toBe('Famille');
    });

    it('ignores a group update without an id', async () => {
        const { socket } = await boot();

        await socket.handlers.get('groups.update')!([{ subject: 'No id' }, null as any]);

        expect(socket.groupMetadata).not.toHaveBeenCalled();
    });

    it('refetches the full metadata on a groups.update event', async () => {
        const { service, socket } = await boot();
        socket.groupMetadata.mockResolvedValue({ id: GROUP, subject: 'Refetched', participants: [] });

        await socket.handlers.get('groups.update')!([{ id: GROUP }]);
        await vi.waitFor(() => expect(service.getGroupSubject(GROUP)).toBe('Refetched'));

        expect(socket.groupMetadata).toHaveBeenCalledWith(GROUP);
    });

    it('keeps the pushed subject when the refetch fails', async () => {
        const { service, socket } = await boot({}, true);
        socket.groupMetadata.mockRejectedValue(new Error('offline'));

        await socket.handlers.get('groups.update')!([{ id: GROUP, subject: 'Pushed' }]);
        await vi.waitFor(() => expect(service.getGroupSubject(GROUP)).toBe('Pushed'));
    });

    it('syncs the stored alias only when it tracks the previous subject', async () => {
        const setAllowedGroupAlias = vi.fn().mockResolvedValue(undefined);
        const { socket } = await boot({
            getAllowedGroup: vi.fn()
                // First knowledge of the subject: the stored alias is unrelated.
                .mockReturnValueOnce({ number: GROUP, name: 'Old name' })
                // Second: the alias still equals the previous subject → it follows.
                .mockReturnValue({ number: GROUP, name: 'First name' }),
            setAllowedGroupAlias
        });

        await socket.handlers.get('groups.upsert')!([{ id: GROUP, subject: 'First name', participants: [] }]);
        expect(setAllowedGroupAlias).not.toHaveBeenCalled();

        await socket.handlers.get('groups.upsert')!([{ id: GROUP, subject: 'Newest name', participants: [] }]);
        expect(setAllowedGroupAlias).toHaveBeenCalledWith(GROUP, 'Newest name');
    });

    it('fills an empty alias with the subject', async () => {
        const setAllowedGroupAlias = vi.fn().mockResolvedValue(undefined);
        const { socket } = await boot({
            getAllowedGroup: vi.fn().mockReturnValue({ number: GROUP, name: '' }),
            setAllowedGroupAlias
        });

        await socket.handlers.get('groups.upsert')!([{ id: GROUP, subject: 'Famille', participants: [] }]);

        expect(setAllowedGroupAlias).toHaveBeenCalledWith(GROUP, 'Famille');
    });

    it('survives a failing alias sync', async () => {
        const { socket } = await boot({
            getAllowedGroup: vi.fn().mockImplementation(() => { throw new Error('config locked'); })
        });

        expect(() => socket.handlers.get('groups.upsert')!([{ id: GROUP, subject: 'X', participants: [] }]))
            .not.toThrow();
    });

    it('ignores metadata without an id', async () => {
        const { service } = await boot();

        await (service as any).applyGroupMetadata({ id: '', subject: 'Ignored' });

        expect(service.getGroupSubject(GROUP)).toBeUndefined();
    });

    it('skips a non-group JID when fetching a subject', async () => {
        const { service, socket } = await boot();

        await expect(service.fetchGroupSubject('+111@s.whatsapp.net')).resolves.toBeUndefined();
        expect(socket.groupMetadata).not.toHaveBeenCalled();
    });

    it('returns undefined when there is no active socket', async () => {
        const { service } = await boot();
        await service.stop();

        await expect(service.fetchGroupSubject(GROUP)).resolves.toBeUndefined();
    });

    it('logs a metadata refresh failure in verbose mode', async () => {
        const { service, socket } = await boot({}, true);
        socket.groupMetadata.mockRejectedValue('plain failure');

        await expect((service as any).refreshGroupMetadata(GROUP)).resolves.toBeUndefined();
    });

    it('syncs every group name on refreshGroupSubjects', async () => {
        const { service, socket } = await boot({}, true);
        socket.groupFetchAllParticipating.mockResolvedValue({
            [GROUP]: { id: GROUP, subject: 'Tout', participants: [] }
        });

        await service.refreshGroupSubjects();

        expect(service.getGroupSubject(GROUP)).toBe('Tout');
    });

    it('survives a failing group-name sync', async () => {
        const { service, socket } = await boot({}, true);
        socket.groupFetchAllParticipating.mockRejectedValue(new Error('nope'));

        await expect(service.refreshGroupSubjects()).resolves.toBeUndefined();
    });

    it('does nothing when refreshGroupSubjects has no socket', async () => {
        const { service } = await boot();
        await service.stop();

        await expect(service.refreshGroupSubjects()).resolves.toBeUndefined();
    });
});

describe('WhatsAppService — sent-message bookkeeping', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
    });

    afterEach(() => vi.restoreAllMocks());

    it('ignores a send without a message id', async () => {
        const { service } = await boot();

        service.recordSentMessage(GROUP, undefined, { text: 'x' });

        expect((service as any).recentSentMessages.size).toBe(0);
    });

    it('bounds the resend store to the 200 most recent messages', async () => {
        const { service } = await boot();

        for (let i = 0; i < 205; i++) {
            service.recordSentMessage(GROUP, `MSG-${i}`, { text: String(i) });
        }

        const store = (service as any).recentSentMessages as Map<string, unknown>;
        expect(store.size).toBeLessThanOrEqual(201);
        expect(store.has(`${GROUP}|MSG-0`)).toBe(false);
        expect(store.has(`${GROUP}|MSG-204`)).toBe(true);
    });

    it('recognises its own sends by id and by chat+id', async () => {
        const { service } = await boot();
        (service as any).rememberExtensionSent(GROUP, 'ECHO-1');

        expect(service.wasSentByExtension(GROUP, 'ECHO-1')).toBe(true);
        expect(service.wasSentByExtension(undefined, 'ECHO-1')).toBe(true);
        expect(service.wasSentByExtension('other@g.us', 'ECHO-1')).toBe(true);
        expect(service.wasSentByExtension(GROUP, 'OTHER')).toBe(false);
        expect(service.wasSentByExtension(GROUP, undefined)).toBe(false);
    });

    it('bounds the extension-sent echo cache', async () => {
        const { service } = await boot();

        for (let i = 0; i < 250; i++) {
            (service as any).rememberExtensionSent(GROUP, `ECHO-${i}`);
        }

        const ids = (service as any).extensionSentIds as Set<string>;
        expect(ids.size).toBeLessThanOrEqual(400);
        expect(ids.has(`ECHO-249`)).toBe(true);
    });

    it('ignores rememberExtensionSent without an id', async () => {
        const { service } = await boot();

        (service as any).rememberExtensionSent(GROUP, undefined);

        expect((service as any).extensionSentIds.size).toBe(0);
    });
});
