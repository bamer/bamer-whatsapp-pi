import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { baileysMocks, createSessionManager, socketDefaults } from './helpers/whatsapp-service-mocks.ts';

// Intercept fileLog writes (appendFileSync) so nothing touches the real ~/.pi log.
vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);
describe('WhatsAppService — incoming message flows', () => {
    let recordedIncoming: any[];

    const boot = async (sessionManager?: any) => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const manager = sessionManager ?? createSessionManager();
        recordedIncoming = [];
        const service = new WhatsAppService(manager);
        service.setIncomingMessageRecorder((msg) => { recordedIncoming.push(msg); });
        service.setMessageCallback(vi.fn());
        await service.start();
        return { service, manager, socket: baileysMocks.sockets[0] };
    };

    const msg = (remoteJid: string, text: string, extra: Record<string, any> = {}) => ({
        messages: [{
            key: { remoteJid, id: 'MSG-1', ...(extra.key ?? {}) },
            message: { conversation: text },
            messageTimestamp: extra.timestamp ?? 1_800_000_000,
            pushName: extra.pushName
        }]
    });

    beforeEach(() => {
        resetI18n();
        socketDefaults.sentMessageId = 'SENT';
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(async () => {
        // Ensure no stray reconnect timers survive between tests.
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('routes an allowed DM to the message callback and the recorder', async () => {
        const { service, manager, socket } = await boot();

        await socket.handlers.get('messages.upsert')!(msg('+33123456789@s.whatsapp.net', 'hello'));

        expect(service.getLastRemoteJid()).toBe('+33123456789@s.whatsapp.net');
        expect(manager.trackIgnoredNumber).not.toHaveBeenCalled();
        expect(recordedIncoming).toHaveLength(1);
        expect(recordedIncoming[0]).toEqual({
            id: 'MSG-1',
            remoteJid: '+33123456789@s.whatsapp.net',
            pushName: undefined,
            text: 'hello',
            timestamp: 1_800_000_000,
            fromMe: false
        });

        await service.stop();
    });

    it('records pushName and tolerates string timestamps', async () => {
        const { service, socket } = await boot();

        await socket.handlers.get('messages.upsert')!(
            msg('+33123456789@s.whatsapp.net', 'yo', { timestamp: '1800000001', pushName: 'Ana' })
        );

        expect(recordedIncoming[0].pushName).toBe('Ana');
        expect(recordedIncoming[0].timestamp).toBe(1_800_000_001);

        await service.stop();
    });

    it('records location messages with coordinates in the recents preview', async () => {
        const { service, socket } = await boot();

        const payload = {
            messages: [{
                key: { remoteJid: '+33123456789@s.whatsapp.net', id: 'LOC-1' },
                message: {
                    locationMessage: {
                        degreesLatitude: 18.0896653,
                        degreesLongitude: 102.7445857,
                        name: 'Villa Mahasub'
                    }
                },
                messageTimestamp: 1_800_000_500
            }]
        };
        await socket.handlers.get('messages.upsert')!(payload);

        expect(recordedIncoming).toHaveLength(1);
        expect(recordedIncoming[0].text).toContain('Villa Mahasub');
        expect(recordedIncoming[0].text).toContain('https://maps.google.com/?q=18.08967,102.74459');

        await service.stop();
    });

    it('falls back to Date.now() for missing or junk timestamps', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(77_777);
        const { service, socket } = await boot();

        const payload = { messages: [{ key: { remoteJid: '+111@s.whatsapp.net', id: 'M' }, message: { conversation: 'x' } }] };
        await socket.handlers.get('messages.upsert')!(payload);

        expect(recordedIncoming[0].timestamp).toBe(77_777);

        await service.stop();
    });

    it('ignores messages when status is not connected', async () => {
        const { service, socket, manager } = await boot();
        manager.getStatus.mockReturnValue('disconnected');

        await socket.handlers.get('messages.upsert')!(msg('+111@s.whatsapp.net', 'hi'));

        expect(service.getLastRemoteJid()).toBeNull();
        expect(recordedIncoming).toHaveLength(0);

        await service.stop();
    });

    it('ignores payloads without a message or remoteJid', async () => {
        const { service, socket } = await boot();

        await socket.handlers.get('messages.upsert')!({ messages: [] });
        await socket.handlers.get('messages.upsert')!({ messages: [{ key: {} }] });

        expect(service.getLastRemoteJid()).toBeNull();

        await service.stop();
    });

    it('drops Pi-generated messages (signature suffix)', async () => {
        const { service, socket } = await boot();

        await socket.handlers.get('messages.upsert')!(msg('+111@s.whatsapp.net', 'my own echo π'));

        expect(recordedIncoming).toHaveLength(0);
        expect(service.getLastRemoteJid()).toBeNull();

        await service.stop();
    });

    it('flags own-phone messages (fromMe) so the caller can attribute them as outgoing', async () => {
        const { service, socket } = await boot();

        await socket.handlers.get('messages.upsert')!(
            msg('+33123456789@s.whatsapp.net', 'typed from phone', { key: { fromMe: true } })
        );

        expect(recordedIncoming[0].fromMe).toBe(true);

        await service.stop();
    });

    it('never re-ingests the echo of a message sent by this extension', async () => {
        const { service, socket } = await boot();

        const result = await service.sendMessage('+33123456789@s.whatsapp.net', 'sent by Carl');
        expect(result.success).toBe(true);

        await socket.handlers.get('messages.upsert')!(
            msg('+33123456789@s.whatsapp.net', 'sent by Carl', { key: { fromMe: true, id: 'SENT' } })
        );

        expect(recordedIncoming).toHaveLength(0);
        expect(service.getLastRemoteJid()).toBeNull();

        await service.stop();
    });

    it('accepts fromMe messages when the JID is in the allow list (linked devices)', async () => {
        const { service, socket, manager } = await boot();

        const payload = msg('+33123456789@s.whatsapp.net', 'typed from phone', { key: { fromMe: true } });
        await socket.handlers.get('messages.upsert')!(payload);

        expect(manager.isAllowedUpdateTarget).toHaveBeenCalled();
        expect(recordedIncoming).toHaveLength(1);
        expect(service.getLastRemoteJid()).toBe('+33123456789@s.whatsapp.net');

        await service.stop();
    });

    it('accepts fromMe when the JID is an update target even if not allowed', async () => {
        const manager = createSessionManager({
            isConversationAllowed: vi.fn().mockReturnValue(false),
            isAllowedUpdateTarget: vi.fn().mockResolvedValue(true)
        });
        const { service, socket } = await boot(manager);

        await socket.handlers.get('messages.upsert')!(
            msg('+9999@s.whatsapp.net', 'self note', { key: { fromMe: true } })
        );

        expect(recordedIncoming).toHaveLength(1);

        await service.stop();
    });

    it('drops fromMe messages targeting unknown contacts', async () => {
        const manager = createSessionManager({
            isConversationAllowed: vi.fn().mockReturnValue(false),
            isAllowedUpdateTarget: vi.fn().mockResolvedValue(false)
        });
        const { service, socket } = await boot(manager);

        await socket.handlers.get('messages.upsert')!(
            msg('+8888@s.whatsapp.net', 'sent to someone else', { key: { fromMe: true } })
        );

        expect(recordedIncoming).toHaveLength(0);
        expect(service.getLastRemoteJid()).toBeNull();

        await service.stop();
    });

});
