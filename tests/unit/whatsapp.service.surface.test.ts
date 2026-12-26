import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';

// Intercept fileLog writes (appendFileSync) so nothing touches the real ~/.pi log.
vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

describe('WhatsAppService — service surface', () => {
    const statusMessages: string[] = [];

    const boot = async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        service.setStatusCallback((msg: string) => statusMessages.push(msg));
        await service.start();
        return { service, sessionManager, socket: baileysMocks.sockets[0] };
    };

    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        statusMessages.length = 0;
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });
    describe('service surface & verbose branches', () => {
        it('exposes getters and toggling verbose mode', async () => {
            const { service, sessionManager } = await boot();

            // No logger passed to the constructor here.
            expect(service.getLogger()).toBeUndefined();
            expect(service.getContactsService()).toBeDefined();
            expect(service.isVerbose()).toBe(false);
            expect(service.getBoundGroupJid()).toBeNull();
            expect(service.getBrandVisibility()).toBe(true);

            service.setGroupBinding('120363409409770410@g.us');
            expect(service.getBoundGroupJid()).toBe('120363409409770410@g.us');

            service.setVerboseMode(true);
            expect(service.isVerbose()).toBe(true);
            // Toggling again must not throw (restore filter is undefined).
            service.setVerboseMode(false);

            void sessionManager;
            await service.stop();
        });

        it('createSocket wires cachedGroupMetadata into the socket config', async () => {
            const { service } = await boot();

            const config = baileysMocks.makeWASocket.mock.calls[0][0];
            const metadata = { id: 'g@g.us', participants: [{ id: 'p@s.whatsapp.net' }] };
            (service as any).groupMetadataCache.set('g@g.us', { data: metadata, timestamp: Date.now() });

            await expect(config.cachedGroupMetadata('g@g.us')).resolves.toEqual(metadata);
            await expect(config.cachedGroupMetadata('unknown@g.us')).resolves.toBeUndefined();
        });

        it('createSocket wires linked-device reliability options', async () => {
            const { service } = await boot();

            const config = baileysMocks.makeWASocket.mock.calls[0][0];
            expect(config.enableAutoSessionRecreation).toBe(true);
            expect(config.enableRecentMessageCache).toBe(true);
            expect(config.markOnlineOnConnect).toBe(false);
            expect(typeof config.getMessage).toBe('function');
            // getMessage returns recorded outgoing messages keyed by remoteJid|id.
            (service as any).recentSentMessages.set('g@g.us|MSG1', { text: 'hello' });
            await expect(config.getMessage({ remoteJid: 'g@g.us', id: 'MSG1' })).resolves.toEqual({ text: 'hello' });
            await expect(config.getMessage({ remoteJid: 'g@g.us', id: 'OTHER' })).resolves.toBeUndefined();

            await service.stop();
        });

        it('group subject sync: upsert/update events learn names and keep the metadata cache fresh', async () => {
            const { service, socket } = await boot();
            socket.groupMetadata.mockResolvedValue({
                id: 'g1@g.us',
                subject: 'Renamed Group',
                participants: [{ id: 'a@s.whatsapp.net' }]
            });

            // groups.upsert carries full metadata.
            await socket.handlers.get('groups.upsert')!([{ id: 'g0@g.us', subject: 'First' }]);
            expect(service.getGroupSubject('g0@g.us')).toBe('First');

            // groups.update is partial: the service refetches full metadata.
            await socket.handlers.get('groups.update')!([{ id: 'g1@g.us', subject: 'Renamed Group' }]);
            expect(service.getGroupSubject('g1@g.us')).toBe('Renamed Group');
            expect((service as any).groupMetadataCache.get('g1@g.us')?.data.participants).toEqual([{ id: 'a@s.whatsapp.net' }]);

            // group-participants.update also refreshes the metadata snapshot.
            await socket.handlers.get('group-participants.update')!({ id: 'g1@g.us', participants: [], action: 'add' });
            expect(socket.groupMetadata).toHaveBeenCalledWith('g1@g.us');

            await service.stop();
        });

        it('subject change syncs the stored alias only when it tracks the previous subject', async () => {
            const { service, sessionManager, socket } = await boot();
            sessionManager.getAllowedGroup.mockReturnValue({ number: 'g2@g.us', name: 'Old Subject' });
            socket.groupMetadata
                .mockResolvedValueOnce({ id: 'g2@g.us', subject: 'New Subject', participants: [] })
                .mockResolvedValue({ id: 'g2@g.us', subject: 'Newer Subject', participants: [] });

            // First sync: previous subject unknown → a pre-existing alias is
            // considered manual and left untouched (conservative).
            await socket.handlers.get('groups.update')!([{ id: 'g2@g.us', subject: 'New Subject' }]);
            expect(sessionManager.setAllowedGroupAlias).not.toHaveBeenCalled();

            // Alias equals the previously-known subject → it tracks WhatsApp's
            // subject and must be updated when the group is renamed.
            sessionManager.setAllowedGroupAlias.mockClear();
            sessionManager.getAllowedGroup.mockReturnValue({ number: 'g2@g.us', name: 'New Subject' });
            await socket.handlers.get('groups.update')!([{ id: 'g2@g.us', subject: 'Newer Subject' }]);
            expect(sessionManager.setAllowedGroupAlias).toHaveBeenCalledWith('g2@g.us', 'Newer Subject');

            await service.stop();
        });

        it('refreshGroupSubjects syncs names from groupFetchAllParticipating on connect', async () => {
            const { service, socket } = await boot();
            socket.groupFetchAllParticipating.mockResolvedValue({
                'g3@g.us': { id: 'g3@g.us', subject: 'My py group', participants: [] }
            });

            await service.refreshGroupSubjects();

            expect(service.getGroupSubject('g3@g.us')).toBe('My py group');
            await service.stop();
        });

        it('sendMessage delegates with useCachedGroupMetadata=false', async () => {
            const { service } = await boot();
            const sendSpy = vi.spyOn((service as any).messageSender, 'send')
                .mockResolvedValue({ success: true, messageId: 'X1', attempts: 1 });

            const result = await service.sendMessage('+111@s.whatsapp.net', 'hello');

            expect(result.success).toBe(true);
            expect(sendSpy).toHaveBeenCalledWith(expect.objectContaining({
                recipientJid: '+111@s.whatsapp.net',
                text: 'hello',
                options: { useCachedGroupMetadata: false }
            }));

            await service.stop();
        });

        it('logs presence/read failures in verbose mode without throwing', async () => {
            const { service, socket } = await boot();
            service.setVerboseMode(true);
            socket.sendPresenceUpdate.mockRejectedValue(new Error('presence boom'));
            socket.readMessages.mockRejectedValue(new Error('read boom'));

            await expect(service.sendPresence('+111', 'composing')).resolves.toBeUndefined();
            await expect(service.markRead('+111', 'M1')).resolves.toBeUndefined();

            await service.stop();
        });

        it('stop() tolerates saveCreds failures', async () => {
            const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
            const sessionManager = createSessionManager();
            const failingSaveCreds = Promise.resolve().then(() => {
                throw new Error('disk full');
            });
            sessionManager.getAuthState.mockResolvedValue({
                state: { creds: {}, keys: {} },
                saveCreds: vi.fn().mockReturnValue(failingSaveCreds)
            });
            const service = new WhatsAppService(sessionManager as any);
            await service.start();
            service.setVerboseMode(true);

            await expect(service.stop()).resolves.toBeUndefined();
        });

        it('sendQrWelcome skips silently when the socket has no user id', async () => {
            const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
            const sessionManager = createSessionManager();
            const service = new WhatsAppService(sessionManager as any);
            await service.start();
            const socket = baileysMocks.sockets[0];
            (socket as any).user = undefined;

            await socket.handlers.get('connection.update')!({ qr: 'qr-string' });
            await socket.handlers.get('connection.update')!({ connection: 'open' });

            expect(sessionManager.setOperatorJid).not.toHaveBeenCalled();

            await service.stop();
        });
    });
});
