import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';

// Intercept fileLog writes (appendFileSync) so nothing touches the real ~/.pi log.
vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);
describe('WhatsAppService — incoming group handling', () => {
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

    describe('group handling', () => {
        const GROUP = '120363409409770410@g.us';

        it('routes an allowed group message and eagerly caches metadata', async () => {
            const { service, manager, socket } = await boot();

            await socket.handlers.get('messages.upsert')!(msg(GROUP, 'group chat'));
            // prepareGroupSession is fire-and-forget; give it a tick.
            await new Promise((r) => setTimeout(r, 0));

            expect(service.getLastRemoteJid()).toBe(GROUP);
            expect(socket.groupMetadata).toHaveBeenCalledWith(GROUP);
            expect(manager.trackIgnoredNumber).not.toHaveBeenCalled();

            await service.stop();
        });

        it('tracks and drops messages from a disallowed bound group', async () => {
            const manager = createSessionManager({ isConversationAllowed: vi.fn().mockReturnValue(false) });
            const { service, socket, manager: m } = await boot(manager);
            service.setGroupBinding(GROUP);

            await socket.handlers.get('messages.upsert')!(msg(GROUP, 'who are you?'));

            expect(m.trackIgnoredNumber).toHaveBeenCalledWith(GROUP, undefined);
            expect(recordedIncoming).toHaveLength(1); // recorder still sees the raw message
            expect(service.getLastRemoteJid()).toBeNull(); // but onMessage never fires

            await service.stop();
        });

        it('drops messages from other groups while a group binding is active', async () => {
            const { service, socket } = await boot();
            service.setGroupBinding(GROUP);

            await socket.handlers.get('messages.upsert')!(msg('999@g.us', 'wrong room'));

            expect(service.getLastRemoteJid()).toBeNull();

            await service.stop();
        });

        it('tracks non-allowed senders in direct mode', async () => {
            const manager = createSessionManager({
                isConversationAllowed: vi.fn().mockReturnValue(false)
            });
            const { service, socket } = await boot(manager);

            await socket.handlers.get('messages.upsert')!(
                msg('+666@s.whatsapp.net', 'spam?', { pushName: 'Spammy' })
            );

            expect(service.getLastRemoteJid()).toBeNull();

            await service.stop();
        });
    });
});
