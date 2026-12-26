import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../src/i18n.ts';
import {
    createMockContext,
    createMockPi,
    loadExtension,
    mocks,
} from './helpers/extension-mocks.ts';

vi.mock('../../src/services/session.manager.ts', async () => (await import('./helpers/extension-mocks.ts')).sessionManagerMockModule);
vi.mock('../../src/services/whatsapp.service.ts', async () => (await import('./helpers/extension-mocks.ts')).whatsappServiceMockModule);
vi.mock('../../src/services/audio.service.ts', async () => (await import('./helpers/extension-mocks.ts')).audioServiceMockModule);
vi.mock('../../src/ui/menu.handler.ts', async () => (await import('./helpers/extension-mocks.ts')).menuHandlerMockModule);
vi.mock('../../src/services/incoming-message.resolver.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMessageResolverMockModule);
vi.mock('../../src/services/incoming-media.service.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMediaServiceMockModule);
vi.mock('../../src/services/recents.service.ts', async (importOriginal) => ({
    ...(await importOriginal() as Record<string, unknown>),
    ...(await import('./helpers/extension-mocks.ts')).recentsServiceMockModule
}));

describe('whatsapp-pi — session lifecycle & history-only', () => {
    let pi: ReturnType<typeof createMockPi>;
    let messageCallback: ((m: any) => Promise<void>) | undefined;

    const boot = async () => {
        const registerExtension = await loadExtension();
        pi = createMockPi();
        registerExtension(pi as any);
        messageCallback = mocks.whatsappService.setMessageCallback.mock.calls[0][0];
    };

    const dm = (text: string, extra: Record<string, any> = {}) => ({
        messages: [{
            key: { remoteJid: '33684136128@s.whatsapp.net', id: 'M1', ...(extra.key ?? {}) },
            message: { conversation: text },
            pushName: 'Ben',
            ...(extra.top ?? {})
        }]
    });

    beforeEach(async () => {
        resetI18n();
        vi.stubEnv('WHATSAPP_PI_LOCALE', '');
        mocks.reset();
        vi.clearAllMocks();
        mocks.incomingMediaService.process.mockImplementation(async (resolved: any) => ({ text: resolved.text }));
        mocks.extractIncomingText.mockImplementation((message: any) => ({
            kind: 'text',
            text: message?.conversation ?? message?.extendedTextMessage?.text ?? ''
        }));
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await boot();
    });

    const lastSentText = (): string => {
        const calls = pi.sendUserMessage.mock.calls;
        return calls[calls.length - 1][0];
    };

    const lastEchoText = (): string => {
        const calls = pi.appendEntry.mock.calls;
        return calls[calls.length - 1][1].content;
    };
    describe('session lifecycle', () => {
        it('wires the incoming recorder into the recents service', async () => {
            const ctx = createMockContext();
            await pi.handlers.get('session_start')!({}, ctx);

            const recorder = mocks.whatsappService.setIncomingMessageRecorder.mock.calls[0][0];
            await recorder({
                id: 'REC1',
                remoteJid: '33684136128@s.whatsapp.net',
                pushName: 'Ben',
                text: 'hello',
                timestamp: 123
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith({
                messageId: 'REC1',
                senderNumber: '+33684136128',
                senderName: 'Ben',
                text: 'hello',
                direction: 'incoming',
                timestamp: 123
            });
        });

        it('records own-phone messages as outgoing and keeps the contact name', async () => {
            const ctx = createMockContext();
            await pi.handlers.get('session_start')!({}, ctx);

            const recorder = mocks.whatsappService.setIncomingMessageRecorder.mock.calls[0][0];
            await recorder({
                id: 'REC3',
                remoteJid: '129776916394021@s.whatsapp.net',
                pushName: 'Ben',
                text: 'sent from my phone',
                timestamp: 789,
                fromMe: true
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith({
                messageId: 'REC3',
                senderNumber: '+129776916394021',
                senderName: undefined,
                text: 'sent from my phone',
                direction: 'outgoing',
                timestamp: 789
            });
        });

        it('records group messages in the recorder with the group JID as sender', async () => {
            const ctx = createMockContext();
            await pi.handlers.get('session_start')!({}, ctx);

            const recorder = mocks.whatsappService.setIncomingMessageRecorder.mock.calls[0][0];
            await recorder({
                id: 'REC2',
                remoteJid: '120363409409770410@g.us',
                pushName: undefined,
                text: 'group msg',
                timestamp: 456
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
                expect.objectContaining({ senderNumber: '120363409409770410@g.us' })
            );
        });

        it('restores allow list and groups from the saved session state', async () => {
            const ctx = createMockContext();
            ctx.sessionManager.getEntries.mockReturnValue([
                {
                    type: 'custom',
                    customType: 'whatsapp-state',
                    data: {
                        status: 'connected',
                        allowList: ['+33684136128', { number: '+157831491797218', name: 'Patrice' }],
                        allowedGroups: [{ number: '120363409409770410@g.us', name: 'Family' }]
                    }
                }
            ]);

            await pi.handlers.get('session_start')!({}, ctx);

            expect(mocks.sessionManager.addNumber).toHaveBeenCalledWith('+33684136128', undefined);
            expect(mocks.sessionManager.addNumber).toHaveBeenCalledWith('+157831491797218', 'Patrice');
            expect(mocks.sessionManager.addAllowedGroup).toHaveBeenCalledWith(
                '120363409409770410@g.us', 'Family'
            );
        });

        it('does not replay the session allow list when config.json already exists', async () => {
            // Regression: the saved session entry used to be replayed over the
            // on-disk config on every restart, resurrecting contacts the user
            // had removed (and stale fixtures) forever.
            mocks.sessionManager.hasPersistedConfig.mockReturnValue(true);
            const ctx = createMockContext();
            ctx.sessionManager.getEntries.mockReturnValue([
                {
                    type: 'custom',
                    customType: 'whatsapp-state',
                    data: {
                        status: 'connected',
                        allowList: ['+1234567890', { number: '+99999999999', name: 'Ghost' }],
                        allowedGroups: [{ number: '120363012345@g.us', name: 'Stale' }]
                    }
                }
            ]);

            await pi.handlers.get('session_start')!({}, ctx);

            expect(mocks.sessionManager.addNumber).not.toHaveBeenCalledWith('+1234567890', undefined);
            expect(mocks.sessionManager.addNumber).not.toHaveBeenCalledWith('+99999999999', 'Ghost');
            expect(mocks.sessionManager.addAllowedGroup).not.toHaveBeenCalledWith(
                '120363012345@g.us', 'Stale'
            );
        });

        it('downgrades a restored connected status when auto-connect is off', async () => {
            const ctx = createMockContext();
            ctx.sessionManager.getEntries.mockReturnValue([
                { type: 'custom', customType: 'whatsapp-state', data: { status: 'connected' } }
            ]);
            mocks.sessionManager.getAutoConnect.mockReturnValue(false);

            await pi.handlers.get('session_start')!({}, ctx);

            expect(mocks.sessionManager.markStatusUnowned).toHaveBeenCalledWith('disconnected');
        });

        it('session_shutdown with reason quit stops the WhatsApp service', async () => {
            const ctx = createMockContext();

            await pi.handlers.get('session_shutdown')!({ reason: 'quit' }, ctx);

            expect(mocks.whatsappService.stop).toHaveBeenCalled();
        });

        it('session_shutdown on reload keeps the live connection instead of stopping it', async () => {
            const ctx = createMockContext();

            await pi.handlers.get('session_shutdown')!({ reason: 'reload' }, ctx);

            // A reload tears down the runtime, not the process: dropping the
            // socket here is what disconnected WhatsApp "for no reason".
            expect(mocks.whatsappService.detachRuntimeOnly).toHaveBeenCalled();
            expect(mocks.whatsappService.stop).not.toHaveBeenCalled();
        });

        it.each(['new', 'resume', 'fork'])('session_shutdown on %s keeps the connection', async (reason) => {
            const ctx = createMockContext();

            await pi.handlers.get('session_shutdown')!({ reason }, ctx);

            expect(mocks.whatsappService.detachRuntimeOnly).toHaveBeenCalled();
            expect(mocks.whatsappService.stop).not.toHaveBeenCalled();
        });

        it('session_start adopts a socket parked by a previous runtime', async () => {
            mocks.sessionManager.isRegistered.mockResolvedValue(true);
            mocks.sessionManager.getAutoConnect.mockReturnValue(true);
            mocks.whatsappService.adoptDetachedSocket.mockReturnValue(true);
            const ctx = createMockContext();

            await pi.handlers.get('session_start')!({}, ctx);

            expect(mocks.whatsappService.adoptDetachedSocket).toHaveBeenCalled();
            // Adoption must not trigger a fresh connect (which would drop it).
            expect(mocks.whatsappService.start).not.toHaveBeenCalled();
        });

        it('footer status shows the chat count when connected', async () => {
            mocks.sessionManager.getAllowList.mockReturnValue([{ number: '+111' }]);
            mocks.sessionManager.getAllowedGroups.mockReturnValue([{ number: 'g@g.us' }]);
            const ctx = createMockContext();

            await pi.handlers.get('session_start')!({}, ctx);

            // Drive the registered status callback with a connected status.
            const statusCb = mocks.whatsappService.setStatusCallback.mock.calls[0][0];
            (ctx.ui.setStatus as any).mockClear();
            statusCb(t('service.whatsapp.connected'));

            const last = (ctx.ui.setStatus as any).mock.calls.at(-1)[1];
            expect(last).toContain('2 chats');
        });

        it('footer status shows "No chats" when no lists are configured', async () => {
            const ctx = createMockContext();

            await pi.handlers.get('session_start')!({}, ctx);

            const statusCb = mocks.whatsappService.setStatusCallback.mock.calls[0][0];
            (ctx.ui.setStatus as any).mockClear();
            statusCb(t('service.whatsapp.connected'));

            expect((ctx.ui.setStatus as any).mock.calls.at(-1)[1]).toContain('No chats');
        });

        it('footer passes non-connected statuses through unchanged', async () => {
            const ctx = createMockContext();

            await pi.handlers.get('session_start')!({}, ctx);

            const statusCb = mocks.whatsappService.setStatusCallback.mock.calls[0][0];
            (ctx.ui.setStatus as any).mockClear();
            statusCb('| WhatsApp: Disconnected');

            expect((ctx.ui.setStatus as any).mock.calls.at(-1)[1]).toBe('| WhatsApp: Disconnected');
        });
    });
    describe('history-only conversations', () => {
        it('displays a DM with date and minutes without triggering a turn or typing', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(false);
            await messageCallback!(dm('historique', { key: { id: 'H1' }, top: { messageTimestamp: 1795310337 } }));
            expect(lastEchoText()).toMatch(/^\[\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\] Direct message from Ben/);
            expect(lastEchoText()).toContain('historique');
            expect(pi.sendUserMessage).not.toHaveBeenCalled();
            expect(mocks.whatsappService.sendPresence).not.toHaveBeenCalledWith(expect.anything(), 'composing');
        });

        it('displays an allowed group message without triggering a turn when replies are disabled', async () => {
            mocks.sessionManager.isReplyEnabledGroup.mockReturnValue(false);
            await messageCallback!(dm('message famille', {
                key: { remoteJid: '33783420742-1540048029@g.us', id: 'H2' }
            }));
            expect(lastEchoText()).toContain('message famille');
            expect(pi.sendUserMessage).not.toHaveBeenCalled();
            expect(mocks.whatsappService.sendPresence).not.toHaveBeenCalledWith(expect.anything(), 'composing');
        });

        it('renders history-only images locally without sending them to the model', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(false);
            mocks.incomingMediaService.process.mockResolvedValue({
                text: '[Image]',
                imageBuffer: Buffer.from('imgbytes'),
                imageMimeType: 'image/jpeg',
                savedMediaPath: '/tmp/history-image.jpg'
            });
            await messageCallback!(dm('photo', { key: { id: 'H3' } }));
            expect(pi.appendEntry).toHaveBeenCalledWith('whatsapp-photo', {
                path: '/tmp/history-image.jpg',
                mimeType: 'image/jpeg'
            });
            expect(lastEchoText()).toContain('[Image]');
            expect(pi.sendUserMessage).not.toHaveBeenCalled();
        });

        it('adds the timestamp to reply-enabled prompts too', async () => {
            await messageCallback!(dm('avec date', { key: { id: 'H4' }, top: { messageTimestamp: 1795310337 } }));
            expect(lastSentText()).toMatch(/^\[\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\] Direct message from Ben/);
        });
    });
});
