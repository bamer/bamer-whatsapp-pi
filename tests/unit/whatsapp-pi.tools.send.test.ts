import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../src/i18n.ts';
import {
    createMockPi,
    flushAsync,
    loadExtension,
    mocks,
    parseContent,
} from './helpers/extension-mocks.ts';

vi.mock('../../src/services/session.manager.ts', async () => (await import('./helpers/extension-mocks.ts')).sessionManagerMockModule);
vi.mock('../../src/services/whatsapp.service.ts', async () => (await import('./helpers/extension-mocks.ts')).whatsappServiceMockModule);
vi.mock('../../src/services/recents.service.ts', async () => (await import('./helpers/extension-mocks.ts')).recentsServiceMockModule);
vi.mock('../../src/services/audio.service.ts', async () => (await import('./helpers/extension-mocks.ts')).audioServiceMockModule);
vi.mock('../../src/ui/menu.handler.ts', async () => (await import('./helpers/extension-mocks.ts')).menuHandlerMockModule);
vi.mock('../../src/services/incoming-message.resolver.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMessageResolverMockModule);
vi.mock('../../src/services/incoming-media.service.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMediaServiceMockModule);

describe('whatsapp-pi tools — send_wa_message', () => {
    let pi: ReturnType<typeof createMockPi>;

    beforeEach(async () => {
        resetI18n();
        vi.stubEnv('WHATSAPP_PI_LOCALE', '');
        mocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});

        const registerExtension = await loadExtension();
        pi = createMockPi();
        registerExtension(pi as any);
    });

    describe('send_wa_message', () => {
        it('errors when no JID and no active conversation exist', async () => {
            mocks.whatsappService.getLastRemoteJid.mockReturnValue(null);
            mocks.whatsappService.getOperatorJid.mockReturnValue('');

            const tool = pi.tools.get('send_wa_message');
            const result = await tool.execute('tc', { message: 'hi' });

            expect(result.isError).toBe(true);
            expect(parseContent(result)).toEqual({
                success: false,
                error: 'No JID provided and no active conversation to reply to',
                attempts: 0,
            });
        });

        it('errors when the service is disconnected', async () => {
            mocks.whatsappService.getStatus.mockReturnValue('disconnected');

            const result = await pi.tools.get('send_wa_message').execute('tc', {
                jid: '+111@s.whatsapp.net',
                message: 'hi'
            });

            expect(result.isError).toBe(true);
            expect(parseContent(result).error).toBe(t('tool.error.notConnected'));
        });

        it('blocks recipients outside the update list', async () => {
            mocks.sessionManager.getUpdateList.mockReturnValue([{ number: '+approved' }]);
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(false);

            const result = await pi.tools.get('send_wa_message').execute('tc', {
                jid: '+stranger@s.whatsapp.net',
                message: 'spam'
            });

            expect(result.isError).toBe(true);
            const parsed = parseContent(result);
            expect(parsed.success).toBe(false);
            expect(parsed.error).toContain('not reply-enabled');
            expect(mocks.whatsappService.sendMessage).not.toHaveBeenCalled();
        });

        it('blocks a history-only group', async () => {
            mocks.sessionManager.isReplyEnabledGroup.mockReturnValue(false);
            const result = await pi.tools.get('send_wa_message').execute('tc', {
                jid: '33783420742-1540048029@g.us',
                message: 'no family reply'
            });
            expect(result.isError).toBe(true);
            expect(parseContent(result).error).toContain('not reply-enabled');
            expect(mocks.whatsappService.sendMessage).not.toHaveBeenCalled();
        });

        it('allows a reply-enabled group even when the contact update list is not empty', async () => {
            mocks.sessionManager.getUpdateList.mockReturnValue([{ number: '+approved' }]);
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(false);
            mocks.sessionManager.isReplyEnabledGroup.mockReturnValue(true);
            const result = await pi.tools.get('send_wa_message').execute('tc', {
                jid: '120363409409770410@g.us',
                message: 'group update'
            });
            expect(result.isError).toBe(false);
            expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith('120363409409770410@g.us', 'group update');
        });

        it('sends fire-and-forget to an approved target and records a pending message', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(true);
            // Deferred send: the tool must return BEFORE the send resolves.
            let releaseSend: (r: any) => void = () => {};
            const sendPromise = new Promise<any>((resolve) => { releaseSend = resolve; });
            mocks.whatsappService.sendMessage.mockReturnValue(sendPromise);

            const execution = pi.tools.get('send_wa_message').execute('tc', {
                jid: '5511999998888@s.whatsapp.net',
                message: 'bonjour'
            });

            const result = await execution; // resolves without waiting for the send

            // Immediate optimistic response — the deferred send has NOT resolved.
            expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith(
                '5511999998888@s.whatsapp.net', 'bonjour'
            );
            expect(result.isError).toBe(false);
            const parsed = parseContent(result);
            expect(parsed).toEqual({ success: true, pending: true, messageId: expect.any(String) });

            releaseSend({ success: true, messageId: 'MSG-LATER' });
            await flushAsync();

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
                expect.objectContaining({
                    text: 'bonjour',
                    direction: 'outgoing',
                    senderNumber: '+5511999998888'
                })
            );
        });

        it('lets messages to the operator bypass the update-list filter', async () => {
            mocks.whatsappService.getOperatorJid.mockReturnValue('33684136128@s.whatsapp.net');
            mocks.sessionManager.getUpdateList.mockReturnValue([]);
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(false);

            const result = await pi.tools.get('send_wa_message').execute('tc', {
                jid: '33684136128@s.whatsapp.net',
                message: 'note to self'
            });

            expect(result.isError).toBe(false);
            await flushAsync();
            expect(mocks.whatsappService.sendMessage).toHaveBeenCalled();
        });

        it('tolerates a recents store that rejects the pending entry', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(true);
            mocks.recentsService.recordMessage.mockRejectedValue(new Error('disk full'));

            const result = await pi.tools.get('send_wa_message').execute('tc', {
                jid: '5511999998888@s.whatsapp.net',
                message: 'bonjour'
            });
            await flushAsync();

            expect(result.isError).toBe(false);
        });

        it('logs a failed background send', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(true);
            mocks.whatsappService.sendMessage.mockResolvedValue({ success: false, error: 'blocked', attempts: 1 });

            await pi.tools.get('send_wa_message').execute('tc', {
                jid: '5511999998888@s.whatsapp.net',
                message: 'bonjour'
            });
            await flushAsync();

            expect(mocks.whatsappService.sendMessage).toHaveBeenCalled();
        });

        it('logs a throwing background send', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(true);
            mocks.whatsappService.sendMessage.mockRejectedValue(new Error('socket died'));

            await pi.tools.get('send_wa_message').execute('tc', {
                jid: '5511999998888@s.whatsapp.net',
                message: 'bonjour'
            });
            await flushAsync();

            expect(mocks.whatsappService.sendMessage).toHaveBeenCalled();
        });

        it('sends an empty message when none is provided', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(true);

            await pi.tools.get('send_wa_message').execute('tc', {
                jid: '5511999998888@s.whatsapp.net'
            });
            await flushAsync();

            expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith('5511999998888@s.whatsapp.net', '');
        });

        it('falls back to recipient_jid then lastRemoteJid', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(true);

            await pi.tools.get('send_wa_message').execute('tc', {
                recipient_jid: '5522988887777@s.whatsapp.net',
                message: 'alt key'
            });
            await flushAsync();
            expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith(
                '5522988887777@s.whatsapp.net', 'alt key'
            );

            mocks.whatsappService.getLastRemoteJid.mockReturnValue('+last@s.whatsapp.net');
            await pi.tools.get('send_wa_message').execute('tc', { message: 'reply mode' });
            await flushAsync();
            expect(mocks.whatsappService.sendMessage).toHaveBeenLastCalledWith(
                '+last@s.whatsapp.net', 'reply mode'
            );
        });
    });

});
