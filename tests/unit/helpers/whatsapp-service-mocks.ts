import { vi } from 'vitest';

/**
 * Shared mocks for the WhatsAppService test files: the `fs` and `baileys`
 * module doubles plus the SessionManager stub. Test files wire them with
 * `vi.mock(..., async () => (await import(...)).xModule)` so the factory can
 * reach these bindings lazily.
 */

export const appendFileSync = vi.fn();
export const readFileSync = vi.fn();
export const writeFileSync = vi.fn();
export const unlinkSync = vi.fn();

export const fsMockModule = {
    appendFileSync,
    readFileSync,
    writeFileSync,
    existsSync: vi.fn().mockReturnValue(false),
    mkdirSync: vi.fn(),
    readdirSync: vi.fn().mockReturnValue([]),
    statSync: vi.fn().mockReturnValue({ size: 0, mtimeMs: 0 }),
    unlinkSync,
    default: { appendFileSync }
};

const sockets: any[] = [];

/** Mutable so a test file can change what a send returns (e.g. the message id). */
export const socketDefaults = { sentMessageId: 'WELCOME' };

const createSocket = () => {
    const handlers = new Map<string, (event: any) => Promise<void>>();
    const socket = {
        handlers,
        user: { id: '5511999998888:0@s.whatsapp.net', lid: '64175502004378:0@lid' },
        sendMessage: vi.fn().mockImplementation(async () => ({ key: { id: socketDefaults.sentMessageId } })),
        logout: vi.fn().mockResolvedValue(undefined),
        readMessages: vi.fn().mockResolvedValue(undefined),
        sendPresenceUpdate: vi.fn().mockResolvedValue(undefined),
        groupMetadata: vi.fn().mockResolvedValue({
            id: '120363409409770410@g.us',
            participants: [{ id: 'a@s.whatsapp.net' }, { jid: 'b@s.whatsapp.net' }]
        }),
        groupFetchAllParticipating: vi.fn().mockResolvedValue({}),
        end: vi.fn(),
        ws: { isOpen: true, isClosed: false, isClosing: false, isConnecting: false, readyState: 1 },
        ev: {
            on: vi.fn((event: string, handler: (event: any) => Promise<void>) => {
                handlers.set(event, handler);
            }),
            removeAllListeners: vi.fn()
        }
    };
    sockets.push(socket);
    return socket;
};

export const baileysMocks = {
    sockets,
    makeWASocket: vi.fn(() => createSocket()),
    fetchLatestBaileysVersion: vi.fn().mockResolvedValue({ version: [2, 3000, 0] }),
    makeCacheableSignalKeyStore: vi.fn((_keys: any, _logger: any) => _keys),
    reset() {
        sockets.length = 0;
        this.makeWASocket.mockReset().mockImplementation(() => createSocket());
        this.fetchLatestBaileysVersion.mockReset().mockResolvedValue({ version: [2, 3000, 0] });
        this.makeCacheableSignalKeyStore.mockReset().mockImplementation((_k: any, _l: any) => _k);
    }
};

export const baileysMockModule = {
    makeWASocket: baileysMocks.makeWASocket,
    fetchLatestBaileysVersion: baileysMocks.fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore: baileysMocks.makeCacheableSignalKeyStore,
    downloadContentFromMessage: vi.fn(),
    extractMessageContent: vi.fn((c: any) => c),
    DisconnectReason: {
        loggedOut: 401,
        badSession: 500,
        connectionReplaced: 440,
        timedOut: 408,
        connectionLost: 409
    }
};

export const createSessionManager = (overrides: Record<string, any> = {}) => ({
    getAuthState: vi.fn().mockResolvedValue({
        state: { creds: {}, keys: {} },
        saveCreds: vi.fn().mockResolvedValue(undefined)
    }),
    markAuthStateAvailable: vi.fn().mockResolvedValue(undefined),
    getStatus: vi.fn().mockReturnValue('connected'),
    setStatus: vi.fn().mockResolvedValue(undefined),
    deleteAuthState: vi.fn().mockResolvedValue(undefined),
    isAllowed: vi.fn().mockReturnValue(true),
    isConversationAllowed: vi.fn().mockReturnValue(true),
    isAllowedUpdateTarget: vi.fn().mockResolvedValue(false),
    getAgentSignature: vi.fn().mockReturnValue('π'),
    getBrandVisibility: vi.fn().mockReturnValue(true),
    getOperatorJid: vi.fn().mockReturnValue(''),
    setOperatorJid: vi.fn().mockResolvedValue(undefined),
    getAllowedContact: vi.fn().mockReturnValue(undefined),
    getAllowedGroup: vi.fn().mockReturnValue(undefined),
    setAllowedGroupAlias: vi.fn().mockResolvedValue(undefined),
    trackIgnoredNumber: vi.fn().mockResolvedValue(undefined),
    isAllowedGroup: vi.fn().mockReturnValue(true),
    ...overrides
});
