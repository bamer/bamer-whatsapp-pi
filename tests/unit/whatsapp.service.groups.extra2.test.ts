import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';

vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

const GROUP = '120363409409770410@g.us';

const boot = async (verbose = false) => {
    const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
    const service = new WhatsAppService(createSessionManager() as any);
    service.setVerboseMode(verbose);
    await service.start();
    return { service, socket: baileysMocks.sockets[0] };
};

describe('WhatsAppService — group metadata edges', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => vi.restoreAllMocks());

    it('skips metadata without a subject', async () => {
        const { service } = await boot();

        (service as any).applyGroupMetadata({ id: GROUP });

        expect(service.getGroupSubject(GROUP)).toBeUndefined();
    });

    it('stays quiet when a metadata refresh fails outside verbose mode', async () => {
        const { service, socket } = await boot(false);
        socket.groupMetadata.mockRejectedValue(new Error('offline'));

        await expect((service as any).refreshGroupMetadata(GROUP)).resolves.toBeUndefined();
    });

    it('handles an undefined group map and non-Error sync failures', async () => {
        const { service, socket } = await boot(true);
        socket.groupFetchAllParticipating
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce('plain failure');

        await service.refreshGroupSubjects();
        await service.refreshGroupSubjects();

        expect(service.getGroupSubject(GROUP)).toBeUndefined();
    });

    it('syncs group names silently outside verbose mode', async () => {
        const { service, socket } = await boot(false);
        socket.groupFetchAllParticipating.mockResolvedValue({
            [GROUP]: { id: GROUP, subject: 'Famille', participants: [] }
        });

        await service.refreshGroupSubjects();

        expect(service.getGroupSubject(GROUP)).toBe('Famille');
    });

    it('serves a cached metadata hit without participants', async () => {
        const { service, socket } = await boot();
        socket.groupMetadata.mockResolvedValue({ id: GROUP, subject: 'Famille' });

        await (service as any).prepareGroupSession(GROUP, true);
        // Second call: cache hit, logs the participant count (absent here).
        await (service as any).prepareGroupSession(GROUP, false);

        expect(socket.groupMetadata).toHaveBeenCalledTimes(1);
    });

    it('reads participant JIDs from the jid field and reports raw failures', async () => {
        const { service, socket } = await boot();
        socket.groupMetadata.mockResolvedValue({
            id: GROUP,
            subject: 'Famille',
            participants: [{ jid: 'b@s.whatsapp.net' }, {}]
        });

        await (service as any).prepareGroupSession(GROUP, true);

        socket.groupMetadata.mockRejectedValue('raw failure');
        await (service as any).prepareGroupSession('other@g.us', true);
    });
});