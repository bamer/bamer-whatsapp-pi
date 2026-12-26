import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerIncomingHandler } from '../../src/extension/incoming-handler.ts';

const mockExtract = vi.hoisted(() => vi.fn());
vi.mock('../../src/services/incoming-message.resolver.ts', () => ({
    extractIncomingText: (...args: unknown[]) => mockExtract(...args)
}));

/** Builds the deps bag and captures the message callback the handler registers. */
const build = (overrides: Record<string, any> = {}) => {
    let callback: ((m: any) => Promise<void>) | undefined;
    const whatsappService = {
        setMessageCallback: vi.fn((cb: any) => { callback = cb; }),
        markRead: vi.fn(),
        getOperatorJid: vi.fn().mockReturnValue(''),
        getSocket: vi.fn().mockReturnValue(null),
        getContactsService: vi.fn().mockReturnValue({ getContact: vi.fn().mockReturnValue(undefined) }),
        getGroupSubject: vi.fn().mockReturnValue(undefined),
        wasSentByExtension: vi.fn().mockReturnValue(false),
        sendPresence: vi.fn().mockResolvedValue(undefined),
        sendMessage: vi.fn().mockResolvedValue({ success: true })
    };
    const sessionManager = {
        getMarkIncomingAsRead: vi.fn().mockReturnValue(true),
        getAssistantName: vi.fn().mockReturnValue('Agent Pi'),
        getAllowList: vi.fn().mockReturnValue([]),
        getUpdateList: vi.fn().mockReturnValue([]),
        getAllowedGroups: vi.fn().mockReturnValue([]),
        getReplyGroups: vi.fn().mockReturnValue([]),
        getContactLanguages: vi.fn().mockReturnValue(undefined),
        getAllowedGroupLanguages: vi.fn().mockReturnValue(undefined)
    };
    const pi = { appendEntry: vi.fn(), sendUserMessage: vi.fn() };
    const logger = { log: vi.fn() };
    // Echo the resolved text back, like the real media service does for plain text.
    const incomingMediaService = {
        process: vi.fn().mockImplementation(async (resolved: any) => ({ text: resolved?.text ?? 'hello' }))
    };
    const ctx = { compact: vi.fn(), abort: vi.fn() };
    const deps = {
        pi,
        sessionManager,
        whatsappService,
        logger,
        incomingMediaService,
        isReplyEnabledConversation: vi.fn().mockResolvedValue(true),
        setToolSentToJid: vi.fn(),
        getCtx: vi.fn().mockReturnValue(ctx),
        ...overrides
    };
    registerIncomingHandler(deps as any);
    return {
        deps, whatsappService, sessionManager, pi, logger, incomingMediaService, ctx,
        fire: (m: any) => callback!(m)
    };
};

const makeMsg = (overrides: Record<string, any> = {}) => ({
    messages: [{
        key: {
            remoteJid: '33684136128@s.whatsapp.net',
            participant: '33684136128@s.whatsapp.net',
            id: 'MSGID',
            fromMe: false,
            ...(overrides.key ?? {})
        },
        message: overrides.message ?? { conversation: 'salut' },
        pushName: overrides.pushName ?? 'Ben',
        messageTimestamp: overrides.messageTimestamp ?? 1_800_000_000
    }]
});

describe('extension incoming-handler — sender identity resolution', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockExtract.mockReturnValue({ kind: 'text', text: 'hello' });
    });

    it('ignores payloads without a message content', async () => {
        const h = build();
        await h.fire({});
        await h.fire({ messages: [{}] });
        expect(h.pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it('marks messages read and resets the tool-sent flag', async () => {
        const h = build();
        await h.fire(makeMsg());
        expect(h.whatsappService.markRead).toHaveBeenCalledWith(
            '33684136128@s.whatsapp.net', 'MSGID', false
        );
        expect(h.deps.setToolSentToJid).toHaveBeenCalledWith(null);
    });

    it('skips markRead when the preference is off or the key has no id', async () => {
        const h = build();
        (h.sessionManager.getMarkIncomingAsRead as any).mockReturnValue(false);
        await h.fire(makeMsg());
        expect(h.whatsappService.markRead).not.toHaveBeenCalled();

        const h2 = build();
        await h2.fire(makeMsg({ key: { id: '' } }));
        expect(h2.whatsappService.markRead).not.toHaveBeenCalled();
    });

    it('logs system protocol messages without injecting a prompt', async () => {
        const h = build();
        mockExtract.mockReturnValue({ kind: 'system', text: 'group updated' });
        await h.fire(makeMsg());
        expect(h.logger.log).toHaveBeenCalledWith(expect.stringContaining('group updated'));
        expect(h.pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it.each([
        ['image', '📷 Photo'],
        ['video', '🎥 Video'],
        ['audio', '🎤 Audio'],
        ['document', '📄 Document'],
        ['contact', '👤 Contact'],
        ['location', '📍 Location'],
        ['reaction', '❤️ Reaction'],
        ['text', '']
    ])('tags a %s message with its media indicator', async (kind, indicator) => {
        const h = build();
        mockExtract.mockReturnValue({ kind, text: 'payload' });
        // Own messages are the ones whose header carries the media indicator.
        await h.fire(makeMsg({ key: { fromMe: true } }));
        const content = h.pi.appendEntry.mock.calls[0][1].content as string;
        expect(content).toContain(indicator || 'sent to');
    });

    it('falls back to the WhatsApp User name when pushName is empty', async () => {
        const h = build();
        await h.fire(makeMsg({ pushName: '' }));
        expect(h.pi.sendUserMessage.mock.calls[0][0]).toContain('WhatsApp User');
    });

    it('labels the operator and still sends the prompt', async () => {
        const h = build();
        (h.whatsappService.getOperatorJid as any).mockReturnValue('33684136128@s.whatsapp.net');
        await h.fire(makeMsg());
        expect(h.pi.sendUserMessage.mock.calls[0][0]).toContain('[Operator] Ben (33684136128):');
    });

    it('resolves the DM display name from contacts, allow lists, or the JID', async () => {
        // lookupName only feeds the own-message header ("sent to X (DM)").
        const ownDm = () => makeMsg({ key: { fromMe: true, participant: '33684136128:0@s.whatsapp.net' } });
        const echoed = (h: ReturnType<typeof build>) => h.pi.appendEntry.mock.calls[0][1].content as string;

        // Contact with a name.
        const h1 = build();
        (h1.whatsappService.getContactsService as any).mockReturnValue({
            getContact: vi.fn().mockReturnValue({ name: 'Ana' })
        });
        await h1.fire(ownDm());
        expect(echoed(h1)).toContain('Ana (DM)');

        // Contact with only a notify name.
        const h2 = build();
        (h2.whatsappService.getContactsService as any).mockReturnValue({
            getContact: vi.fn().mockReturnValue({ notify: 'Anon' })
        });
        await h2.fire(ownDm());
        expect(echoed(h2)).toContain('Anon (DM)');

        // Contacts service throws: fall through to the allow list (+ form).
        const h3 = build();
        (h3.whatsappService.getContactsService as any).mockImplementation(() => { throw new Error('nope'); });
        (h3.sessionManager.getAllowList as any).mockReturnValue([{ number: '+33684136128', name: 'Ben' }]);
        await h3.fire(ownDm());
        expect(echoed(h3)).toContain('Ben (DM)');

        // Allow list entry stored without the +.
        const h4 = build();
        (h4.sessionManager.getUpdateList as any).mockReturnValue([{ number: '33684136128', name: 'Raw' }]);
        await h4.fire(ownDm());
        expect(echoed(h4)).toContain('Raw (DM)');

        // Nothing matches: the JID number is the display name.
        const h5 = build();
        (h5.sessionManager.getAllowList as any).mockReturnValue([{ number: '+999', name: 'Other' }]);
        await h5.fire(ownDm());
        expect(echoed(h5)).toContain('33684136128 (DM)');
    });

    it('resolves group names from subject, aliases, then the JID', async () => {
        const groupMsg = () => makeMsg({ key: { remoteJid: '120363@g.us', participant: '33684@s.whatsapp.net' } });

        const h1 = build();
        (h1.whatsappService.getGroupSubject as any).mockReturnValue('Famille');
        await h1.fire(groupMsg());
        expect(h1.pi.sendUserMessage.mock.calls[0][0]).toContain('Famille (group)');

        const h2 = build();
        (h2.sessionManager.getAllowedGroups as any).mockReturnValue([{ number: '120363@g.us', name: 'Maison' }]);
        await h2.fire(groupMsg());
        expect(h2.pi.sendUserMessage.mock.calls[0][0]).toContain('Maison (group)');

        const h3 = build();
        (h3.sessionManager.getReplyGroups as any).mockReturnValue([{ number: '120363@g.us', name: 'Sport' }]);
        await h3.fire(groupMsg());
        expect(h3.pi.sendUserMessage.mock.calls[0][0]).toContain('Sport (group)');

        const h4 = build();
        await h4.fire(groupMsg());
        expect(h4.pi.sendUserMessage.mock.calls[0][0]).toContain('120363@g.us (group)');
    });

    it('describes own messages by sending device', async () => {
        const fromMe = (participant: string) => makeMsg({ key: { fromMe: true, participant } });

        // Primary phone (device 0).
        const h1 = build();
        await h1.fire(fromMe('33684136128:0@s.whatsapp.net'));
        expect(h1.pi.appendEntry).toHaveBeenCalledWith('whatsapp-echo', expect.objectContaining({
            content: expect.stringContaining('you, from your phone')
        }));

        // No device segment: "you".
        const h2 = build();
        await h2.fire(fromMe('33684136128@s.whatsapp.net'));
        expect(h2.pi.appendEntry.mock.calls[0][1].content).toContain('Ben [you]');

        // This extension's own device.
        const h3 = build();
        (h3.whatsappService.getSocket as any).mockReturnValue({ user: { id: '33684136128:13@s.whatsapp.net' } });
        await h3.fire(fromMe('33684136128:13@s.whatsapp.net'));
        expect(h3.pi.appendEntry.mock.calls[0][1].content).toContain('from this assistant (extension)');

        // Another linked device.
        const h4 = build();
        await h4.fire(fromMe('33684136128:5@s.whatsapp.net'));
        expect(h4.pi.appendEntry.mock.calls[0][1].content).toContain('linked device #5');

        // Sent by the extension itself.
        const h5 = build();
        (h5.whatsappService.wasSentByExtension as any).mockReturnValue(true);
        await h5.fire(fromMe('33684136128:0@s.whatsapp.net'));
        expect(h5.pi.appendEntry.mock.calls[0][1].content).toContain('assistant (extension)');
    });

    it('describes other senders with PN/LID and device', async () => {
        // describeSender only feeds the group header ("Message from X (…) in group").
        const inGroup = (key: Record<string, any>) =>
            makeMsg({ key: { remoteJid: '120363@g.us', ...key } });

        // participantAlt wins over the participant JID.
        const h1 = build();
        await h1.fire(inGroup({ participant: '33684136128:13@s.whatsapp.net', participantAlt: '999888.0:13@lid' }));
        expect(h1.pi.sendUserMessage.mock.calls[0][0]).toContain('+999888 · device #13');

        // LID participant without alt.
        const h2 = build();
        await h2.fire(inGroup({ participant: '33684136128.0:13@lid' }));
        expect(h2.pi.sendUserMessage.mock.calls[0][0]).toContain('33684136128@lid · device #13');

        // No device segment: bare number.
        const h3 = build();
        await h3.fire(inGroup({ participant: '33684136128@s.whatsapp.net' }));
        expect(h3.pi.sendUserMessage.mock.calls[0][0]).toContain('(+33684136128)');

        // Empty participant: falls back to the JID sender number (the group JID).
        const h4 = build();
        await h4.fire(inGroup({ participant: '' }));
        expect(h4.pi.sendUserMessage.mock.calls[0][0]).toContain('(+120363)');
    });

    it('uses the assistant name for pushName-less own messages', async () => {
        const h = build();
        await h.fire(makeMsg({ key: { fromMe: true, participant: '33684136128:0@s.whatsapp.net' }, pushName: '' }));
        expect(h.pi.appendEntry.mock.calls[0][1].content).toContain('Agent Pi [');
    });

    it('adds language tags for DMs and groups', async () => {
        const h1 = build();
        (h1.sessionManager.getContactLanguages as any).mockReturnValue('fr');
        await h1.fire(makeMsg());
        expect(h1.pi.sendUserMessage.mock.calls[0][0]).toContain('[speaks: French]');

        const h2 = build();
        (h2.sessionManager.getAllowedGroupLanguages as any).mockReturnValue('lo');
        await h2.fire(makeMsg({ key: { remoteJid: '120363@g.us' } }));
        expect(h2.pi.sendUserMessage.mock.calls[0][0]).toContain('[group language: Lao]');
    });

    it.each([
        [1_800_000_000, 'seconds'],
        [1_800_000_000_000, 'milliseconds'],
        ['not-a-number', 'invalid']
    ])('formats a %s timestamp', async (raw, _label) => {
        const h = build();
        await h.fire(makeMsg({ messageTimestamp: raw }));
        expect(h.logger.log).toHaveBeenCalledWith(expect.stringMatching(/^\[WhatsApp-Pi\] \[\d{2}\/\d{2}\/\d{4}/));
    });
});
