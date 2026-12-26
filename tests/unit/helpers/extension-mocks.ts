import { vi } from 'vitest';

/**
 * Shared mocks for the extension test files (bamer-whatsapp-pi.ts). Each test
 * file wires them with
 * `vi.mock('<module>', async () => (await import('./helpers/extension-mocks.ts')).xModule)`
 * so the factories reach these bindings lazily.
 */

const buildMocks = () => {
    const createSessionManager = () => ({
        ensureInitialized: vi.fn().mockResolvedValue(undefined),
        hasPersistedConfig: vi.fn().mockReturnValue(false),
        isRegistered: vi.fn().mockResolvedValue(false),
        setStatus: vi.fn().mockResolvedValue(undefined),
        markStatusUnowned: vi.fn(),
        addNumber: vi.fn().mockResolvedValue(undefined),
        addAllowedGroup: vi.fn().mockResolvedValue(undefined),
        addReplyGroup: vi.fn().mockResolvedValue(undefined),
        getAssistantName: vi.fn().mockReturnValue('Agent Pi'),
        getAgentSignature: vi.fn().mockReturnValue('π'),
        getContactLanguages: vi.fn().mockReturnValue(undefined),
        getAllowedGroupLanguages: vi.fn().mockReturnValue(undefined),
        getStatus: vi.fn().mockReturnValue('connected'),
        getAllowList: vi.fn().mockReturnValue([]),
        getAllowedGroups: vi.fn().mockReturnValue([]),
        getReplyGroups: vi.fn().mockReturnValue([]),
        isReplyEnabledGroup: vi.fn().mockReturnValue(true),
        getMarkIncomingAsRead: vi.fn().mockReturnValue(true),
        getUpdateList: vi.fn().mockReturnValue([]),
        getAutoConnect: vi.fn().mockReturnValue(false),
        getFooterMode: vi.fn().mockReturnValue("full"),
        isAllowedUpdateTarget: vi.fn().mockResolvedValue(true),
        setGroupJidForAuth: vi.fn(),
        getConnectionLockPath: vi.fn().mockReturnValue('/tmp/whatsapp-pi/connection.lock'),
        getLogMaxSizeMB: vi.fn().mockReturnValue(5),
        getLogRetentionDays: vi.fn().mockReturnValue(7)
    });

    const createWhatsAppService = () => ({
        setVerboseMode: vi.fn(),
        setStatusCallback: vi.fn(),
        setIncomingMessageRecorder: vi.fn(),
        setMessageCallback: vi.fn(),
        setGroupBinding: vi.fn(),
        getBoundGroupJid: vi.fn().mockReturnValue(null),
        getOperatorJid: vi.fn().mockReturnValue(''),
        getSocket: vi.fn().mockReturnValue(null),
        getContactsService: vi.fn().mockReturnValue({ fetchContactsFromGroups: vi.fn(), reclassifyContacts: vi.fn(), getContact: vi.fn() }),
        getGroupSubject: vi.fn().mockReturnValue(undefined),
        wasSentByExtension: vi.fn().mockReturnValue(false),
        sendMediaMessage: vi.fn().mockResolvedValue({ success: true, messageId: 'MEDIA1' }),
        addGroupParticipants: vi.fn().mockResolvedValue({ success: true }),
        removeGroupParticipants: vi.fn().mockResolvedValue({ success: true }),
        getStatus: vi.fn().mockReturnValue('connected'),
        isVerbose: vi.fn().mockReturnValue(false),
        start: vi.fn().mockResolvedValue(undefined),
        stop: vi.fn().mockResolvedValue(undefined),
        detachRuntimeOnly: vi.fn(),
        adoptDetachedSocket: vi.fn().mockReturnValue(false),
        sendMessage: vi.fn().mockResolvedValue({ success: true, messageId: 'MSG123', attempts: 1 }),
        resolveOutboundRecipientJid: vi.fn((recipient: string) => recipient),
        getLastRemoteJid: vi.fn().mockReturnValue('5511999998888@s.whatsapp.net'),
        markRead: vi.fn(),
        sendPresence: vi.fn().mockResolvedValue(undefined)
    });

    const createRecentsService = () => ({
        ensureInitialized: vi.fn().mockResolvedValue(undefined),
        recordMessage: vi.fn().mockResolvedValue(undefined),
        getRecentConversations: vi.fn().mockResolvedValue([
            { senderNumber: '+111@s.whatsapp.net', lastMessageDirection: 'incoming', isAllowed: true },
            { senderNumber: '+222@s.whatsapp.net', lastMessageDirection: 'outgoing', isAllowed: false },
        ])
    });

    const createMenuHandler = () => ({
        handleCommand: vi.fn().mockResolvedValue(undefined)
    });

    const createIncomingMediaService = () => ({
        process: vi.fn().mockResolvedValue({ text: 'hello from whatsapp' })
    });

    return {
        sessionManager: createSessionManager(),
        whatsappService: createWhatsAppService(),
        recentsService: createRecentsService(),
        menuHandler: createMenuHandler(),
        incomingMediaService: createIncomingMediaService(),
        extractIncomingText: vi.fn().mockReturnValue({ kind: 'text', text: 'hello from whatsapp' }),
        reset() {
            this.sessionManager = createSessionManager();
            this.whatsappService = createWhatsAppService();
            this.recentsService = createRecentsService();
            this.menuHandler = createMenuHandler();
            this.incomingMediaService = createIncomingMediaService();
            this.extractIncomingText = vi.fn().mockReturnValue({ kind: 'text', text: 'hello from whatsapp' });
        }
    };
};

/**
 * Singleton across `vi.resetModules()` reloads: the test file keeps the first
 * reference while the mock factories re-import this module after a reset, so
 * both must observe the same mock instances.
 */
const globals = globalThis as typeof globalThis & { __whatsappPiTestMocks?: ReturnType<typeof buildMocks> };
export const mocks = globals.__whatsappPiTestMocks ??= buildMocks();

export const sessionManagerMockModule = {
    SessionManager: Object.assign(vi.fn(function () { return mocks.sessionManager; }), {
        isGroupJid: (jid: string) => jid.endsWith('@g.us')
    })
};

export const whatsappServiceMockModule = {
    WhatsAppService: vi.fn(function () { return mocks.whatsappService; })
};

export const recentsServiceMockModule = {
    RecentsService: vi.fn(function () { return mocks.recentsService; })
};

export const audioServiceMockModule = {
    AudioService: vi.fn(function () { return {}; })
};

export const menuHandlerMockModule = {
    MenuHandler: vi.fn(function () { return mocks.menuHandler; })
};

export const incomingMessageResolverMockModule = {
    extractIncomingText: (...args: unknown[]) => mocks.extractIncomingText(...args)
};

export const incomingMediaServiceMockModule = {
    IncomingMediaService: vi.fn(function () { return mocks.incomingMediaService; })
};

export type PiHandler = (event: any, ctx: any) => Promise<void>;

export interface MockPi {
    flags: Map<string, unknown>;
    handlers: Map<string, PiHandler>;
    commands: Map<string, any>;
    tools: Map<string, any>;
    registerFlag: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    registerCommand: ReturnType<typeof vi.fn>;
    registerTool: ReturnType<typeof vi.fn>;
    getFlag: ReturnType<typeof vi.fn>;
    appendEntry: ReturnType<typeof vi.fn>;
    exec: ReturnType<typeof vi.fn>;
    sendUserMessage: ReturnType<typeof vi.fn>;
    sendMessage: ReturnType<typeof vi.fn>;
    registerMessageRenderer: ReturnType<typeof vi.fn>;
    registerEntryRenderer: ReturnType<typeof vi.fn>;
}

export const createMockPi = (): MockPi => {
    const flags = new Map<string, unknown>();
    const handlers = new Map<string, PiHandler>();
    const commands = new Map<string, any>();
    const tools = new Map<string, any>();

    return {
        flags,
        handlers,
        commands,
        tools,
        registerFlag: vi.fn((name: string, config: unknown) => flags.set(name, config)),
        on: vi.fn((name: string, handler: PiHandler) => handlers.set(name, handler)),
        registerCommand: vi.fn((name: string, command: unknown) => commands.set(name, command)),
        registerTool: vi.fn((tool: { name: string }) => tools.set(tool.name, tool)),
        getFlag: vi.fn().mockReturnValue(false),
        appendEntry: vi.fn(),
        exec: vi.fn().mockResolvedValue({ code: 0 }),
        sendUserMessage: vi.fn(),
        sendMessage: vi.fn(),
        registerMessageRenderer: vi.fn(),
        registerEntryRenderer: vi.fn()
    };
};

export const createMockContext = () => ({
    ui: {
        setStatus: vi.fn(),
        notify: vi.fn()
    },
    sessionManager: {
        getEntries: vi.fn().mockReturnValue([])
    },
    compact: vi.fn(),
    abort: vi.fn()
});

export const loadExtension = async () => {
    vi.resetModules();
    const module = await import('../../../bamer-whatsapp-pi.ts');
    return module.default;
};

export const makeAssistantEvent = (text: string) => ({
    message: {
        role: 'assistant',
        content: [{ type: 'text', text }]
    }
});

// Flushes the fire-and-forget promise chains used by the message_end handler.
export const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 0));


/** Reads the JSON payload of a tool result. */
export const parseContent = (result: any) => JSON.parse(result.content[0].text);
