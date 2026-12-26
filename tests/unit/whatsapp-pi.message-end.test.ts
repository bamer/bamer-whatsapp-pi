import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import {
    createMockContext,
    createMockPi,
    flushAsync,
    loadExtension,
    makeAssistantEvent,
    mocks,
} from './helpers/extension-mocks.ts';

vi.mock('../../src/services/session.manager.ts', async () => (await import('./helpers/extension-mocks.ts')).sessionManagerMockModule);
vi.mock('../../src/services/whatsapp.service.ts', async () => (await import('./helpers/extension-mocks.ts')).whatsappServiceMockModule);
vi.mock('../../src/services/recents.service.ts', async () => (await import('./helpers/extension-mocks.ts')).recentsServiceMockModule);
vi.mock('../../src/services/audio.service.ts', async () => (await import('./helpers/extension-mocks.ts')).audioServiceMockModule);
vi.mock('../../src/ui/menu.handler.ts', async () => (await import('./helpers/extension-mocks.ts')).menuHandlerMockModule);
vi.mock('../../src/services/incoming-message.resolver.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMessageResolverMockModule);
vi.mock('../../src/services/incoming-media.service.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMediaServiceMockModule);

describe('whatsapp-pi message_end handler', () => {
    beforeEach(() => {
        resetI18n();
        vi.stubEnv('WHATSAPP_PI_LOCALE', '');
        mocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('sends reply and records in recents on successful assistant message', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();

        registerExtension(pi as any);
        await pi.handlers.get('session_start')!({}, ctx);
        await pi.handlers.get('message_end')!(makeAssistantEvent('Hello back!'), ctx);
        await flushAsync();

        expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith(
            '5511999998888@s.whatsapp.net',
            'Hello back!'
        );
        // Recents are recorded BEFORE the fire-and-forget send, with a pending id.
        expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                senderNumber: '+5511999998888',
                text: 'Hello back!',
                direction: 'outgoing'
            })
        );
        expect(ctx.ui.notify).toHaveBeenCalledWith('[message_end] SENT to 5511999998888@s.whatsapp.net', 'info');
    });

    it('skips when session is not connected', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();
        mocks.sessionManager.getStatus.mockReturnValue('disconnected');

        registerExtension(pi as any);
        await pi.handlers.get('message_end')!(makeAssistantEvent('Hello'), ctx);

        expect(mocks.whatsappService.sendMessage).not.toHaveBeenCalled();
    });

    it('skips when message role is not assistant', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();

        registerExtension(pi as any);
        await pi.handlers.get('message_end')!({
            message: { role: 'user', content: [{ type: 'text', text: 'hi' }] }
        }, ctx);

        expect(mocks.whatsappService.sendMessage).not.toHaveBeenCalled();
    });

    it('notifies error when sendMessage returns failure', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();
        mocks.whatsappService.sendMessage.mockResolvedValue({ success: false, error: 'timeout', attempts: 3 });

        registerExtension(pi as any);
        await pi.handlers.get('session_start')!({}, ctx);
        await pi.handlers.get('message_end')!(makeAssistantEvent('Hello'), ctx);
        await flushAsync();

        // Fire-and-forget: recents are recorded even if the send fails.
        expect(mocks.recentsService.recordMessage).toHaveBeenCalled();
        expect(ctx.ui.notify).toHaveBeenCalledWith('[message_end] FAILED to 5511999998888@s.whatsapp.net: timeout', 'error');
    });

    it('notifies error when sendMessage throws', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();
        mocks.whatsappService.sendMessage.mockRejectedValue(new Error('network error'));

        registerExtension(pi as any);
        await pi.handlers.get('session_start')!({}, ctx);
        await pi.handlers.get('message_end')!(makeAssistantEvent('Hello'), ctx);
        await flushAsync();

        expect(ctx.ui.notify).toHaveBeenCalledWith('[message_end] ERROR sending to 5511999998888@s.whatsapp.net: Error: network error', 'error');
    });

    it('skips reply when send_wa_message tool already sent to the same JID', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();

        registerExtension(pi as any);
        await pi.handlers.get('session_start')!({}, ctx);

        await pi.tools.get('send_wa_message').execute(
            'tool-call-id',
            { jid: '5511999998888@s.whatsapp.net', message: 'Tool message' }
        );
        vi.clearAllMocks();

        await pi.handlers.get('message_end')!(makeAssistantEvent('Agent text'), ctx);

        expect(mocks.whatsappService.sendMessage).not.toHaveBeenCalled();
        expect(ctx.ui.notify).not.toHaveBeenCalled();
    });

    it('sends again after the dedup flag is cleared by a prior message_end', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();

        registerExtension(pi as any);
        await pi.handlers.get('session_start')!({}, ctx);

        await pi.tools.get('send_wa_message').execute(
            'tool-call-id',
            { jid: '5511999998888@s.whatsapp.net', message: 'Tool message' }
        );
        await pi.handlers.get('message_end')!(makeAssistantEvent('Skipped'), ctx);
        vi.clearAllMocks();

        await pi.handlers.get('message_end')!(makeAssistantEvent('Follow up'), ctx);
        await flushAsync();

        expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith(
            '5511999998888@s.whatsapp.net',
            'Follow up'
        );
    });
    it('does not auto-reply to a history-only contact', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();
        mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(false);
        registerExtension(pi as any);
        await pi.handlers.get('message_end')!(makeAssistantEvent('No reply'), ctx);
        expect(mocks.whatsappService.sendMessage).not.toHaveBeenCalled();
    });

    it('auto-replies to a reply-enabled group', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();
        mocks.whatsappService.getLastRemoteJid.mockReturnValue('120363409409770410@g.us');
        mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(false);
        mocks.sessionManager.isReplyEnabledGroup.mockReturnValue(true);
        registerExtension(pi as any);
        await pi.handlers.get('session_start')!({}, ctx);
        await pi.handlers.get('message_end')!(makeAssistantEvent('Group reply'), ctx);
        await flushAsync();
        expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith('120363409409770410@g.us', 'Group reply');
    });

    it('does not auto-reply to a history-only group', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        const ctx = createMockContext();
        mocks.whatsappService.getLastRemoteJid.mockReturnValue('33783420742-1540048029@g.us');
        mocks.sessionManager.isReplyEnabledGroup.mockReturnValue(false);
        registerExtension(pi as any);
        await pi.handlers.get('message_end')!(makeAssistantEvent('No family reply'), ctx);
        expect(mocks.whatsappService.sendMessage).not.toHaveBeenCalled();
    });
});
