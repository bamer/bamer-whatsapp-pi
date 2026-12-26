import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerEvents } from '../../src/extension/events.ts';

const createDeps = (overrides: Record<string, any> = {}) => {
    const commands = new Map<string, any>();
    const handlers = new Map<string, any>();
    const deps: any = {
        pi: {
            registerCommand: vi.fn((name: string, command: any) => commands.set(name, command)),
            on: vi.fn((name: string, handler: any) => handlers.set(name, handler)),
            appendEntry: vi.fn()
        },
        sessionManager: {
            getStatus: vi.fn().mockReturnValue('connected'),
            getAllowList: vi.fn().mockReturnValue([]),
            getAllowedGroups: vi.fn().mockReturnValue([]),
            getReplyGroups: vi.fn().mockReturnValue([])
        },
        whatsappService: {
            getLastRemoteJid: vi.fn().mockReturnValue('111@s.whatsapp.net'),
            resolveOutboundRecipientJid: vi.fn((jid: string) => jid),
            sendPresence: vi.fn().mockResolvedValue(undefined),
            sendMessage: vi.fn().mockResolvedValue({ success: true, messageId: 'M1' }),
            detachRuntimeOnly: vi.fn(),
            stop: vi.fn().mockResolvedValue(undefined)
        },
        recentsService: { recordMessage: vi.fn().mockResolvedValue(undefined) },
        logger: { log: vi.fn(), error: vi.fn() },
        menuHandler: { handleCommand: vi.fn().mockResolvedValue(undefined) },
        isReplyEnabledConversation: vi.fn().mockResolvedValue(true),
        toRecentSenderNumber: vi.fn((jid: string) => jid.endsWith('@g.us') ? jid : `+${jid.split('@')[0]}`),
        refreshFooterStatus: vi.fn(),
        setCtx: vi.fn(),
        getCtx: vi.fn(),
        getToolSentToJid: vi.fn().mockReturnValue(null),
        setToolSentToJid: vi.fn(),
        ...overrides
    };
    return { deps, commands, handlers };
};

const assistantEvent = (text: string) => ({
    message: { role: 'assistant', content: [{ type: 'text', text }] }
});

const createCtx = () => ({ ui: { notify: vi.fn(), setStatus: vi.fn() } });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('/whatsapp command', () => {
    beforeEach(() => vi.clearAllMocks());

    it('opens the menu, persists the state and refreshes the footer', async () => {
        const { deps, commands } = createDeps();
        registerEvents(deps);
        const ctx = createCtx();

        await commands.get('whatsapp').handler('', ctx);

        expect(deps.setCtx).toHaveBeenCalledWith(ctx);
        expect(deps.menuHandler.handleCommand).toHaveBeenCalledWith(ctx);
        expect(deps.pi.appendEntry).toHaveBeenCalledWith('whatsapp-state', {
            status: 'connected',
            allowList: [],
            allowedGroups: [],
            replyGroups: []
        });
        expect(deps.refreshFooterStatus).toHaveBeenCalledOnce();
    });
});

describe('agent_start presence', () => {
    beforeEach(() => vi.clearAllMocks());

    it('does nothing while disconnected', async () => {
        const { deps, handlers } = createDeps({
            sessionManager: { getStatus: vi.fn().mockReturnValue('disconnected') }
        });
        registerEvents(deps);

        await handlers.get('agent_start')({}, createCtx());

        expect(deps.whatsappService.sendPresence).not.toHaveBeenCalled();
    });

    it('shows composing for a reply-enabled conversation', async () => {
        const { deps, handlers } = createDeps();
        registerEvents(deps);

        await handlers.get('agent_start')({}, createCtx());

        expect(deps.whatsappService.sendPresence).toHaveBeenCalledWith('111@s.whatsapp.net', 'composing');
    });

    it('stays silent for a conversation without replies', async () => {
        const { deps, handlers } = createDeps({
            isReplyEnabledConversation: vi.fn().mockResolvedValue(false)
        });
        registerEvents(deps);

        await handlers.get('agent_start')({}, createCtx());

        expect(deps.whatsappService.sendPresence).not.toHaveBeenCalled();
    });

    it('stays silent when there is no last conversation', async () => {
        const { deps, handlers } = createDeps();
        deps.whatsappService.getLastRemoteJid.mockReturnValue(null);
        registerEvents(deps);

        await handlers.get('agent_start')({}, createCtx());

        expect(deps.whatsappService.sendPresence).not.toHaveBeenCalled();
    });
});

describe('message_end auto-reply', () => {
    beforeEach(() => vi.clearAllMocks());

    it('sends the assistant text and records it', async () => {
        const { deps, handlers } = createDeps();
        registerEvents(deps);
        const ctx = createCtx();

        await handlers.get('message_end')(assistantEvent('Hello from the agent'), ctx);
        await flush();

        expect(deps.whatsappService.sendMessage).toHaveBeenCalledWith('111@s.whatsapp.net', 'Hello from the agent');
        expect(deps.recentsService.recordMessage).toHaveBeenCalledWith(expect.objectContaining({
            senderNumber: '+111',
            text: 'Hello from the agent',
            direction: 'outgoing'
        }));
        expect(ctx.ui.notify).toHaveBeenCalledWith('[message_end] SENT to 111@s.whatsapp.net', 'info');
    });

    it('ignores non-assistant messages', async () => {
        const { deps, handlers } = createDeps();
        registerEvents(deps);

        await handlers.get('message_end')({ message: { role: 'user', content: [] } }, createCtx());

        expect(deps.whatsappService.sendMessage).not.toHaveBeenCalled();
    });

    it('does nothing while disconnected', async () => {
        const { deps, handlers } = createDeps({
            sessionManager: { getStatus: vi.fn().mockReturnValue('disconnected') }
        });
        registerEvents(deps);

        await handlers.get('message_end')(assistantEvent('Hi'), createCtx());

        expect(deps.whatsappService.sendMessage).not.toHaveBeenCalled();
    });

    it('skips the reply the send tool already delivered', async () => {
        const { deps, handlers } = createDeps({
            getToolSentToJid: vi.fn().mockReturnValue('111@s.whatsapp.net')
        });
        registerEvents(deps);

        await handlers.get('message_end')(assistantEvent('Hi'), createCtx());

        expect(deps.setToolSentToJid).toHaveBeenCalledWith(null);
        expect(deps.whatsappService.sendMessage).not.toHaveBeenCalled();
    });

    it('does not answer a conversation without replies', async () => {
        const { deps, handlers } = createDeps({
            isReplyEnabledConversation: vi.fn().mockResolvedValue(false)
        });
        registerEvents(deps);

        await handlers.get('message_end')(assistantEvent('Hi'), createCtx());

        expect(deps.whatsappService.sendMessage).not.toHaveBeenCalled();
    });

    it('reports a failed send', async () => {
        const { deps, handlers } = createDeps({
            whatsappService: {
                getLastRemoteJid: vi.fn().mockReturnValue('111@s.whatsapp.net'),
                resolveOutboundRecipientJid: vi.fn((jid: string) => jid),
                sendMessage: vi.fn().mockResolvedValue({ success: false, error: 'blocked' })
            }
        });
        registerEvents(deps);
        const ctx = createCtx();

        await handlers.get('message_end')(assistantEvent('Hi'), ctx);
        await flush();

        expect(ctx.ui.notify).toHaveBeenCalledWith('[message_end] FAILED to 111@s.whatsapp.net: blocked', 'error');
    });

    it('reports a throwing send', async () => {
        const { deps, handlers } = createDeps({
            whatsappService: {
                getLastRemoteJid: vi.fn().mockReturnValue('111@s.whatsapp.net'),
                resolveOutboundRecipientJid: vi.fn((jid: string) => jid),
                sendMessage: vi.fn().mockRejectedValue(new Error('socket gone'))
            }
        });
        registerEvents(deps);
        const ctx = createCtx();

        await handlers.get('message_end')(assistantEvent('Hi'), ctx);
        await flush();

        expect(ctx.ui.notify.mock.calls[0][0]).toContain('[message_end] ERROR sending to 111@s.whatsapp.net');
    });

    it('ignores an empty assistant message', async () => {
        const { deps, handlers } = createDeps();
        registerEvents(deps);

        await handlers.get('message_end')({ message: { role: 'assistant', content: [{ type: 'image' }] } }, createCtx());

        expect(deps.whatsappService.sendMessage).not.toHaveBeenCalled();
    });

    it('stays silent when there is no last conversation to reply to', async () => {
        const { deps, handlers } = createDeps();
        deps.whatsappService.getLastRemoteJid.mockReturnValue(null);
        registerEvents(deps);

        await handlers.get('message_end')(assistantEvent('Hello'), createCtx());

        expect(deps.whatsappService.sendMessage).not.toHaveBeenCalled();
    });

    it('tolerates a recents store that rejects the outgoing entry', async () => {
        const { deps, handlers } = createDeps();
        deps.recentsService.recordMessage.mockRejectedValue(new Error('disk full'));
        registerEvents(deps);

        await handlers.get('message_end')(assistantEvent('Hello'), createCtx());
        await flush();

        // The rejection must not block the auto-reply send.
        expect(deps.whatsappService.sendMessage).toHaveBeenCalled();
    });
});

describe('session_shutdown', () => {
    beforeEach(() => vi.clearAllMocks());

    it('keeps the socket alive on a reload', async () => {
        const { deps, handlers } = createDeps();
        registerEvents(deps);

        await handlers.get('session_shutdown')({ reason: 'reload' });

        expect(deps.whatsappService.detachRuntimeOnly).toHaveBeenCalledOnce();
        expect(deps.whatsappService.stop).not.toHaveBeenCalled();
        expect(deps.logger.log).toHaveBeenCalledWith(expect.stringContaining('keeping WhatsApp connection alive'));
    });

    it('stops the service on a real quit', async () => {
        const { deps, handlers } = createDeps();
        registerEvents(deps);

        await handlers.get('session_shutdown')({ reason: 'quit' });

        expect(deps.whatsappService.stop).toHaveBeenCalledOnce();
        expect(deps.logger.log).toHaveBeenCalledWith(expect.stringContaining('Stopping WhatsApp service'));
    });

    it('stops the service when no reason is given', async () => {
        const { deps, handlers } = createDeps();
        registerEvents(deps);

        await handlers.get('session_shutdown')(undefined);

        expect(deps.whatsappService.stop).toHaveBeenCalledOnce();
    });
});
