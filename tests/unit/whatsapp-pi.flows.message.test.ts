import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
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

describe('whatsapp-pi — incoming message formatting', () => {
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
    it('adds a [speaks: …] language tag from the stored contact hint', async () => {
        mocks.sessionManager.getContactLanguages.mockReturnValue('lo,en');

        await messageCallback!(dm('hello there', { key: { id: 'L1' } }));

        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining('[speaks: Lao, English]'),
            expect.anything()
        );
    });

    it('detects the language from the text when no hint is stored', async () => {
        await messageCallback!(dm('ສະບາຍດີ', { key: { id: 'L2' } }));

        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining('[speaks: Lao]'),
            expect.anything()
        );
    });

    it('adds a [group language: …] tag when the group has stored languages', async () => {
        mocks.sessionManager.getAllowedGroupLanguages.mockReturnValue('fr');

        await messageCallback!(dm('bonjour', {
            key: { remoteJid: '120363409409770410@g.us', id: 'L3' }
        }));

        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining('[group language: French]'),
            expect.anything()
        );
    });

    it('formats an incoming DM with the standard header', async () => {
        await messageCallback!(dm('couleur du ciel ?'));

        const sent = lastSentText();
        expect(sent).toContain('Direct message from Ben (33684136128):');
        expect(sent).toContain('couleur du ciel ?');
        expect(mocks.whatsappService.markRead).toHaveBeenCalled();
        expect(mocks.whatsappService.sendPresence).toHaveBeenCalledWith(expect.anything(), 'composing');
    });

    it('does not mark incoming messages as read when the preference is disabled', async () => {
        mocks.sessionManager.getMarkIncomingAsRead.mockReturnValue(false);

        await messageCallback!(dm('sans accusé de lecture'));

        expect(mocks.whatsappService.markRead).not.toHaveBeenCalled();
        expect(pi.sendUserMessage).toHaveBeenCalled();
    });

    it('formats fromMe messages as "sent to <looked-up name>"', async () => {
        mocks.sessionManager.getAllowList.mockReturnValue([
            { number: '+33684136128', name: 'Patrice' }
        ]);

        await messageCallback!(dm('photo envoyée', { key: { fromMe: true } }));

        const sent = lastEchoText();
        expect(sent).toContain('Ben [you] sent to Patrice (DM):');
        expect(sent).not.toContain('Message from');
        // Outgoing echoes must NOT trigger an assistant turn.
        expect(pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it('adds a media indicator for fromMe image messages', async () => {
        mocks.extractIncomingText.mockReturnValue({ kind: 'image', text: 'Photo' });
        mocks.incomingMediaService.process.mockResolvedValue({ text: 'Photo' });

        await messageCallback!(dm('Photo', { key: { fromMe: true } }));

        expect(lastEchoText()).toContain('📷 Photo');
    });

    it('formats operator messages with the [Operator] prefix', async () => {
        mocks.whatsappService.getOperatorJid.mockReturnValue('33684136128@s.whatsapp.net');

        await messageCallback!(dm('ordre du jour'));

        expect(lastSentText()).toContain('[Operator] Ben (33684136128):');
    });

    it('formats group messages with participant and group JID', async () => {
        const payload = {
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '56242697425006@lid',
                    id: 'M2'
                },
                message: { conversation: 'salut la team' },
                pushName: 'Sebastian'
            }]
        };

        await messageCallback!(payload);

        const sent = lastSentText();
        expect(sent).toContain('Message from Sebastian (56242697425006@lid) in group 120363409409770410@g.us (group):');
    });

    it('prefers the real WhatsApp group subject over the stored alias', async () => {
        mocks.whatsappService.getGroupSubject.mockReturnValue('My py group');

        await messageCallback!({
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '56242697425006@lid',
                    id: 'M3'
                },
                message: { conversation: 'salut' },
                pushName: 'Sebastian'
            }]
        });

        expect(lastSentText()).toContain('in group My py group (group):');
    });

    it('does NOT double-display own group messages (echo only when display-only)', async () => {
        await messageCallback!({
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '33684136128:0@s.whatsapp.net',
                    fromMe: true,
                    id: 'M5'
                },
                message: { conversation: 'message unique' },
                pushName: 'Ben'
            }]
        });

        // The prompt path shows it once; the echo entry must not duplicate it.
        expect(pi.appendEntry).not.toHaveBeenCalled();
        expect(pi.sendUserMessage).toHaveBeenCalledTimes(1);
    });

    it('triggers an assistant turn for own messages sent to an allowed group', async () => {
        await messageCallback!({
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '33684136128:0@s.whatsapp.net',
                    fromMe: true,
                    id: 'M4'
                },
                message: { conversation: 'que réponds-tu ?' },
                pushName: 'Ben'
            }]
        });

        // Shown ONCE, as the user prompt itself (no separate echo entry —
        // that used to display the message twice in the transcript).
        expect(pi.appendEntry).not.toHaveBeenCalled();
        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining(
                'Ben [you, from your phone] sent to 120363409409770410@g.us (group):'
            ),
            { deliverAs: 'followUp' }
        );
        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining('que réponds-tu ?'),
            { deliverAs: 'followUp' }
        );
    });

    it('does not trigger a turn for messages sent by the extension itself', async () => {
        mocks.whatsappService.wasSentByExtension.mockReturnValue(true);

        await messageCallback!({
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '33684136128:44@s.whatsapp.net',
                    fromMe: true,
                    id: 'M5'
                },
                message: { conversation: 'infos du jour' }
            }]
        });

        // Echo shown with the assistant label...
        const sent = lastEchoText();
        expect(sent).toContain('[assistant (extension)] sent to');
        // ...but NO user prompt: re-running on its own output is useless.
        expect(pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it('sends image messages with an image content block', async () => {
        mocks.incomingMediaService.process.mockResolvedValue({
            text: 'voici la photo',
            imageBuffer: Buffer.from('imgbytes'),
            imageMimeType: 'image/jpeg'
        });

        await messageCallback!(dm('regarde'));

        const call = pi.sendUserMessage.mock.calls[pi.sendUserMessage.mock.calls.length - 1];
        const blocks = call[0];
        expect(blocks[0].text).toContain('Direct message from Ben');
        expect(blocks[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
    });

    it('logs system messages without injecting them into the session', async () => {
        mocks.extractIncomingText.mockReturnValue({ kind: 'system', text: '[History sync]' });

        await messageCallback!(dm('ignored'));

        expect(pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it('handles /compact by compacting and confirming', async () => {
        const ctx = createMockContext();
        await pi.handlers.get('session_start')!({}, ctx);

        await messageCallback!(dm('/compact'));

        expect(ctx.compact).toHaveBeenCalled();
        expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith(
            '33684136128@s.whatsapp.net', expect.stringContaining('compacted')
        );
        // The message is injected first, then the command short-circuits the flow.
    });

    it('handles /abort by aborting and confirming', async () => {
        const ctx = createMockContext();
        await pi.handlers.get('session_start')!({}, ctx);

        await messageCallback!(dm('/ABORT'));

        expect(ctx.abort).toHaveBeenCalled();
        expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith(
            '33684136128@s.whatsapp.net', expect.stringContaining('Aborted')
        );
    });

});
