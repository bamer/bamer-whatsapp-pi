import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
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

describe('whatsapp-pi tools — reaction & media', () => {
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

    describe('send_reaction', () => {
        it('errors when there is no socket', async () => {
            const result = await pi.tools.get('send_reaction').execute('tc', {
                jid: '+111@s.whatsapp.net', messageId: 'M1', emoji: '👍'
            });

            expect(result.isError).toBe(true);
            expect(parseContent(result).success).toBe(false);
        });

        it('sends the reaction through the socket and reports success', async () => {
            const socket = { sendMessage: vi.fn().mockResolvedValue({ key: { id: 'R1' } }) };
            mocks.whatsappService.getSocket.mockReturnValue(socket);

            const result = await pi.tools.get('send_reaction').execute('tc', {
                jid: '+111@s.whatsapp.net', messageId: 'M1', emoji: '❤️'
            });

            expect(result.isError).toBe(false);
            expect(parseContent(result)).toEqual({ success: true, messageId: 'R1', error: undefined });
            expect(socket.sendMessage).toHaveBeenCalledWith('+111@s.whatsapp.net', expect.objectContaining({
                react: expect.objectContaining({
                    text: '❤️',
                    key: { remoteJid: '+111@s.whatsapp.net', id: 'M1', fromMe: false }
                })
            }));
        });

        it('reports failure when the socket rejects', async () => {
            const socket = { sendMessage: vi.fn().mockRejectedValue(new Error('stale')) };
            mocks.whatsappService.getSocket.mockReturnValue(socket);

            const result = await pi.tools.get('send_reaction').execute('tc', {
                jid: '+111@s.whatsapp.net', messageId: 'M1', emoji: '👍'
            });

            expect(result.isError).toBe(true);
            expect(parseContent(result).success).toBe(false);
        });

        it('defaults missing reaction parameters to empty strings', async () => {
            const socket = { sendMessage: vi.fn().mockResolvedValue({ key: { id: 'R2' } }) };
            mocks.whatsappService.getSocket.mockReturnValue(socket);

            const result = await pi.tools.get('send_reaction').execute('tc', {} as any);

            expect(result.isError).toBe(false);
            expect(socket.sendMessage).toHaveBeenCalledWith('', expect.objectContaining({
                react: expect.objectContaining({ text: '' })
            }));
        });

        it('reports a response without a message key', async () => {
            const socket = { sendMessage: vi.fn().mockResolvedValue({}) };
            mocks.whatsappService.getSocket.mockReturnValue(socket);

            const result = await pi.tools.get('send_reaction').execute('tc', {
                jid: '+111@s.whatsapp.net', messageId: 'M1', emoji: '👍'
            });

            expect(parseContent(result)).toEqual({ success: true, messageId: undefined, error: undefined });
        });

        it('stringifies non-Error socket rejections', async () => {
            const socket = { sendMessage: vi.fn().mockRejectedValue('boom') };
            mocks.whatsappService.getSocket.mockReturnValue(socket);

            const result = await pi.tools.get('send_reaction').execute('tc', {
                jid: '+111@s.whatsapp.net', messageId: 'M1', emoji: '👍'
            });

            expect(parseContent(result).error).toBe('Unknown error');
        });
    });

    describe('send_wa_media', () => {
        it.each(['image', 'video', 'document'] as const)('delegates %s sends to the service', async (type) => {
            const result = await pi.tools.get('send_wa_media').execute('tc', {
                jid: '5511999998888@s.whatsapp.net',
                mediaPath: '/tmp/file.bin',
                type,
                caption: 'cap'
            });

            expect(result.isError).toBe(false);
            expect(parseContent(result)).toEqual({ success: true, messageId: 'MEDIA1', error: undefined });
            expect(mocks.whatsappService.sendMediaMessage).toHaveBeenCalledWith(
                '5511999998888@s.whatsapp.net', '/tmp/file.bin', type, 'cap'
            );
        });

        it('flags failures with isError', async () => {
            mocks.whatsappService.sendMediaMessage.mockResolvedValue({
                success: false, error: 'file not found'
            });

            const result = await pi.tools.get('send_wa_media').execute('tc', {
                jid: '+111@s.whatsapp.net', mediaPath: '/nope.jpg', type: 'image'
            });

            expect(result.isError).toBe(true);
            expect(parseContent(result)).toEqual({ success: false, messageId: undefined, error: 'file not found' });
        });

        it('records the outgoing media send in the recents store', async () => {
            await pi.tools.get('send_wa_media').execute('tc', {
                jid: '5511999998888@s.whatsapp.net',
                mediaPath: '/tmp/photo.jpg',
                type: 'image',
                caption: 'photo du jour'
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
                expect.objectContaining({
                    messageId: 'MEDIA1',
                    senderNumber: '+5511999998888',
                    text: '[Image] photo du jour',
                    direction: 'outgoing'
                })
            );
        });

        it.each([
            ['image', '[Image]'],
            ['video', '[Video]'],
            ['document', '[Document]']
        ] as const)('labels a %s send without caption', async (type, label) => {
            await pi.tools.get('send_wa_media').execute('tc', {
                jid: '5511999998888@s.whatsapp.net',
                mediaPath: '/tmp/file.bin',
                type
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
                expect.objectContaining({ text: label, direction: 'outgoing' })
            );
        });

        it('keeps a group JID as the recents sender', async () => {
            await pi.tools.get('send_wa_media').execute('tc', {
                jid: '120363431078352783@g.us',
                mediaPath: '/tmp/photo.jpg',
                type: 'image'
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
                expect.objectContaining({ senderNumber: '120363431078352783@g.us' })
            );
        });

        it('records a pending id when the media send returns none', async () => {
            mocks.whatsappService.sendMediaMessage.mockResolvedValue({ success: true, attempts: 1 });

            await pi.tools.get('send_wa_media').execute('tc', {
                jid: '5511999998888@s.whatsapp.net', mediaPath: '/tmp/photo.jpg', type: 'image'
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
                expect.objectContaining({ messageId: expect.stringMatching(/^pending-/) })
            );
        });

        it('tolerates a recents store that rejects the media entry', async () => {
            mocks.whatsappService.sendMediaMessage.mockResolvedValue({ success: true, messageId: 'M9', attempts: 1 });
            mocks.recentsService.recordMessage.mockRejectedValue(new Error('disk full'));

            await pi.tools.get('send_wa_media').execute('tc', {
                jid: '5511999998888@s.whatsapp.net', mediaPath: '/tmp/photo.jpg', type: 'image'
            });
            await flushAsync();

            expect(mocks.recentsService.recordMessage).toHaveBeenCalled();
        });

        it('does NOT record a media send that failed', async () => {
            mocks.whatsappService.sendMediaMessage.mockResolvedValue({
                success: false, error: 'file not found'
            });

            await pi.tools.get('send_wa_media').execute('tc', {
                jid: '5511999998888@s.whatsapp.net', mediaPath: '/nope.jpg', type: 'image'
            });

            expect(mocks.recentsService.recordMessage).not.toHaveBeenCalled();
        });

        it('resolves the recipient before sending and recording', async () => {
            mocks.whatsappService.resolveOutboundRecipientJid.mockReturnValue('33684136128@s.whatsapp.net');

            await pi.tools.get('send_wa_media').execute('tc', {
                jid: '33684136128', mediaPath: '/tmp/photo.jpg', type: 'image'
            });

            expect(mocks.whatsappService.resolveOutboundRecipientJid).toHaveBeenCalledWith('33684136128');
            expect(mocks.whatsappService.sendMediaMessage).toHaveBeenCalledWith(
                '33684136128@s.whatsapp.net', '/tmp/photo.jpg', 'image', undefined
            );
            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
                expect.objectContaining({ senderNumber: '+33684136128' })
            );
        });
    });

    describe.each([
        ['add_wa_group_participant', 'addGroupParticipants'],
        ['remove_wa_group_participant', 'removeGroupParticipants'],
    ])('%s', (toolName, serviceMethod) => {
        it('delegates to the service and returns success', async () => {
            const result = await pi.tools.get(toolName).execute('tc', {
                groupJid: '120363409409770410@g.us',
                participantJids: ['+33684136128']
            });

            expect(result.isError).toBe(false);
            expect(parseContent(result)).toEqual({ success: true });
            expect(mocks.whatsappService[serviceMethod]).toHaveBeenCalledWith(
                '120363409409770410@g.us', ['+33684136128']
            );
        });

        it('returns isError when the service fails', async () => {
            mocks.whatsappService[serviceMethod].mockResolvedValue({
                success: false, error: 'not an admin'
            });

            const result = await pi.tools.get(toolName).execute('tc', {
                groupJid: '120363409409770410@g.us',
                participantJids: ['+33684136128']
            });

            expect(result.isError).toBe(true);
            expect(parseContent(result)).toEqual({ success: false, error: 'not an admin' });
        });
    });

});
