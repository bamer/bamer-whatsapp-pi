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

describe('extension incoming-handler', () => {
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

    it('echoes own DMs and extension-sent group messages without a turn', async () => {
        const h = build();
        await h.fire(makeMsg({ key: { fromMe: true } }));
        expect(h.pi.appendEntry).toHaveBeenCalledWith('whatsapp-echo', expect.objectContaining({ content: expect.any(String) }));
        expect(h.pi.sendUserMessage).not.toHaveBeenCalled();

        const h2 = build();
        (h2.whatsappService.wasSentByExtension as any).mockReturnValue(true);
        await h2.fire(makeMsg({ key: { fromMe: true, remoteJid: '120363@g.us' } }));
        expect(h2.pi.appendEntry).toHaveBeenCalledWith('whatsapp-echo', expect.anything());
        expect(h2.pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it('keeps own messages to an allowed group as a real prompt', async () => {
        const h = build();
        await h.fire(makeMsg({ key: { fromMe: true, remoteJid: '120363@g.us' } }));
        expect(h.pi.sendUserMessage).toHaveBeenCalled();
        expect(h.pi.appendEntry).not.toHaveBeenCalledWith('whatsapp-echo', expect.anything());
    });

    it('stores photos and echoes when the conversation is history-only', async () => {
        const h = build();
        (h.deps.isReplyEnabledConversation as any).mockResolvedValue(false);
        (h.incomingMediaService.process as any).mockResolvedValue({
            text: 'look',
            imageBuffer: Buffer.from('img'),
            imageMimeType: 'image/jpeg',
            savedMediaPath: '/tmp/p.jpg'
        });
        await h.fire(makeMsg());
        expect(h.pi.appendEntry).toHaveBeenCalledWith('whatsapp-photo', { path: '/tmp/p.jpg', mimeType: 'image/jpeg' });
        expect(h.pi.appendEntry).toHaveBeenCalledWith('whatsapp-echo', expect.objectContaining({ content: expect.stringContaining('look') }));
        expect(h.logger.log).toHaveBeenCalledWith(expect.stringContaining('Display only'));
        expect(h.pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it('sends typing presence only for reply-enabled chats with a JID', async () => {
        const h = build();
        await h.fire(makeMsg());
        expect(h.whatsappService.sendPresence).toHaveBeenCalledWith('33684136128@s.whatsapp.net', 'composing');

        const h2 = build();
        await h2.fire(makeMsg({ key: { remoteJid: undefined } }));
        expect(h2.whatsappService.sendPresence).not.toHaveBeenCalled();
    });

    it('sends images as base64 content blocks', async () => {
        const h = build();
        (h.incomingMediaService.process as any).mockResolvedValue({
            text: 'look',
            imageBuffer: Buffer.from('img'),
            imageMimeType: 'image/jpeg'
        });
        await h.fire(makeMsg());
        const blocks = h.pi.sendUserMessage.mock.calls[0][0];
        expect(Array.isArray(blocks)).toBe(true);
        expect(blocks[1]).toEqual({ type: 'image', data: Buffer.from('img').toString('base64'), mimeType: 'image/jpeg' });
    });

    it('handles /compact and /abort commands', async () => {
        const h = build();
        mockExtract.mockReturnValue({ kind: 'text', text: '/compact now' });
        await h.fire(makeMsg());
        expect(h.ctx.compact).toHaveBeenCalled();
        expect(h.whatsappService.sendMessage).toHaveBeenCalledWith('33684136128@s.whatsapp.net', 'Session compacted successfully! ✅');

        const h2 = build();
        mockExtract.mockReturnValue({ kind: 'text', text: '/ABORT' });
        await h2.fire(makeMsg());
        expect(h2.ctx.abort).toHaveBeenCalled();
        expect(h2.whatsappService.sendMessage).toHaveBeenCalledWith('33684136128@s.whatsapp.net', 'Aborted! ✅');
    });

    it('handles a + prefixed sender JID without doubling the prefix', async () => {
        const h = build();
        (h.sessionManager.getAllowList as any).mockReturnValue([{ number: '+33684136128', name: 'Ben' }]);

        await h.fire(makeMsg({ key: { fromMe: true, remoteJid: '+33684136128@s.whatsapp.net', participant: '33684136128:0@s.whatsapp.net' } }));

        expect(h.pi.appendEntry.mock.calls[0][1].content).toContain('Ben (DM)');
    });

    it('survives a failing confirmation message after /compact and /abort', async () => {
        const h = build();
        h.whatsappService.sendMessage.mockRejectedValue(new Error('offline'));
        mockExtract.mockReturnValue({ kind: 'text', text: '/compact' });
        await h.fire(makeMsg());
        mockExtract.mockReturnValue({ kind: 'text', text: '/abort' });
        await h.fire(makeMsg());

        expect(h.ctx.compact).toHaveBeenCalled();
        expect(h.ctx.abort).toHaveBeenCalled();
    });

    it('ignores commands when no context is available', async () => {
        const h = build();
        (h.deps.getCtx as any).mockReturnValue(undefined);
        mockExtract.mockReturnValue({ kind: 'text', text: '/compact' });
        await h.fire(makeMsg());
        mockExtract.mockReturnValue({ kind: 'text', text: '/abort' });
        await h.fire(makeMsg());
        expect(h.whatsappService.sendMessage).not.toHaveBeenCalled();
    });
});
