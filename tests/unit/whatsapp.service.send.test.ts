import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';

// Intercept fileLog writes (appendFileSync) so nothing touches the real ~/.pi log.
vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

describe('WhatsAppService — outbound sends', () => {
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
    describe('sendMenuMessage', () => {
        it('fails fast with a not-connected error when there is no active socket', async () => {
            const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
            const sessionManager = createSessionManager();
            sessionManager.getStatus.mockReturnValue('disconnected');
            const service = new WhatsAppService(sessionManager as any);

            const result = await service.sendMenuMessage('+33123456789', 'hello');

            expect(result.success).toBe(false);
            expect(result.attempts).toBe(0);
        });

        it('sends through the raw socket with composing/paused presence bracketing', async () => {
            const { service, socket, sessionManager } = await boot();
            sessionManager.getStatus.mockReturnValue('connected');

            const result = await service.sendMenuMessage('+33123456789@s.whatsapp.net', 'menu text');

            expect(result.success).toBe(true);
            expect(result.messageId).toBe('WELCOME');
            expect(socket.sendMessage).toHaveBeenCalledWith(
                '+33123456789@s.whatsapp.net',
                expect.objectContaining({ text: 'menu text' })
            );
            expect(socket.sendPresenceUpdate).toHaveBeenCalledWith('composing', '+33123456789@s.whatsapp.net');
            expect(socket.sendPresenceUpdate).toHaveBeenCalledWith('paused', '+33123456789@s.whatsapp.net');

            await service.stop();
        });

        it('returns a formatted failure when the raw send throws', async () => {
            const { service, sessionManager, socket } = await boot();
            sessionManager.getStatus.mockReturnValue('connected');
            socket.sendMessage.mockRejectedValue(new Error('stale session'));

            const result = await service.sendMenuMessage('+33123456789@s.whatsapp.net', 'oops');

            expect(result.success).toBe(false);
            expect(result.error).toBe('stale session');
            expect(result.attempts).toBe(1);

            await service.stop();
        });

        it('resolves the recipient through the allowed-contact send number', async () => {
            const { service, socket, sessionManager } = await boot();
            sessionManager.getStatus.mockReturnValue('connected');
            sessionManager.getAllowedContact.mockImplementation((num: string) =>
                num === '1234567890' || num === '+1234567890'
                    ? { number: '+1234567890', sendNumber: '+5511888887777' }
                    : undefined
            );

            await service.sendMenuMessage('+1234567890@s.whatsapp.net', 'reroute me');

            expect(socket.sendMessage).toHaveBeenCalledWith(
                '5511888887777@s.whatsapp.net',
                expect.objectContaining({ text: 'reroute me' })
            );

            await service.stop();
        });
    });

    describe('presence & read receipts', () => {
        it('sendPresence and markRead are silent no-ops without an active socket', async () => {
            const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
            const sessionManager = createSessionManager();
            sessionManager.getStatus.mockReturnValue('disconnected');
            const service = new WhatsAppService(sessionManager as any);

            await expect(service.sendPresence('+111', 'composing')).resolves.toBeUndefined();
            await expect(service.markRead('+111', 'MSG1')).resolves.toBeUndefined();
        });

        it('markRead forwards to readMessages and swallows errors', async () => {
            const { service, socket, sessionManager } = await boot();
            sessionManager.getStatus.mockReturnValue('connected');

            await service.markRead('+111@s.whatsapp.net', 'MSG-9', true);
            expect(socket.readMessages).toHaveBeenCalledWith([
                { remoteJid: '+111@s.whatsapp.net', id: 'MSG-9', fromMe: true }
            ]);

            socket.readMessages.mockRejectedValue(new Error('read failed'));
            await expect(service.markRead('+111@s.whatsapp.net', 'MSG-10')).resolves.toBeUndefined();

            await service.stop();
        });
    });

    describe('prepareGroupSession caching', () => {
        const GROUP = '120363409409770410@g.us';

        it('ignores non-group JIDs entirely', async () => {
            const { service, socket, sessionManager } = await boot();
            sessionManager.getStatus.mockReturnValue('connected');

            await service.prepareGroupSession('+111@s.whatsapp.net');

            expect(socket.groupMetadata).not.toHaveBeenCalled();
            await service.stop();
        });

        it('fetches and caches metadata, then serves later calls from the cache', async () => {
            const { service, socket, sessionManager } = await boot();
            sessionManager.getStatus.mockReturnValue('connected');

            await service.prepareGroupSession(GROUP);
            expect(socket.groupMetadata).toHaveBeenCalledTimes(1);

            await service.prepareGroupSession(GROUP); // cache HIT
            expect(socket.groupMetadata).toHaveBeenCalledTimes(1);

            await service.prepareGroupSession(GROUP, true); // forced refresh
            expect(socket.groupMetadata).toHaveBeenCalledTimes(2);

            await service.stop();
        });

        it('tolerates metadata fetch failures', async () => {
            const { service, socket, sessionManager } = await boot();
            sessionManager.getStatus.mockReturnValue('connected');
            socket.groupMetadata.mockRejectedValue(new Error('not in group'));

            await expect(service.prepareGroupSession(GROUP)).resolves.toBeUndefined();

            await service.stop();
        });

        it('skips fetching when there is no active socket', async () => {
            const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
            const sessionManager = createSessionManager();
            sessionManager.getStatus.mockReturnValue('disconnected');
            const service = new WhatsAppService(sessionManager as any);

            await service.prepareGroupSession(GROUP);

            expect(baileysMocks.sockets.length).toBe(0); // never dialed
        });
    });

    it('media and participant helpers delegate to the message sender', async () => {
        const { service } = await boot();

        const mediaSpy = vi.spyOn((service as any).messageSender, 'sendMedia')
            .mockResolvedValue({ success: true, messageId: 'MEDIA-X', attempts: 1 });
        const _addSpy = vi.spyOn((service as any).messageSender, 'addGroupParticipants')
            .mockResolvedValue({ success: true });
        const _removeSpy = vi.spyOn((service as any).messageSender, 'removeGroupParticipants')
            .mockResolvedValue({ success: true });

        await expect(service.sendMediaMessage('+111', '/tmp/p.jpg', 'image', 'cap')).resolves.toEqual({
            success: true, messageId: 'MEDIA-X', attempts: 1
        });
        await expect(service.addGroupParticipants('g@g.us', ['+111'])).resolves.toEqual({ success: true });
        await expect(service.removeGroupParticipants('g@g.us', ['+111'])).resolves.toEqual({ success: true });

        expect(mediaSpy).toHaveBeenCalledWith('+111', '/tmp/p.jpg', 'image', 'cap');

        await service.stop();
    });
});
