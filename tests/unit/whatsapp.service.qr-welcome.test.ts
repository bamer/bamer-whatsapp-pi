import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';

// Intercept fileLog writes (appendFileSync) so we can assert log lines without
// touching the real ~/.pi log file.
const fsMocks = vi.hoisted(() => ({
    appendFileSync: vi.fn()
}));

vi.mock('fs', () => ({
    appendFileSync: fsMocks.appendFileSync,
    existsSync: vi.fn().mockReturnValue(false),
    mkdirSync: vi.fn(),
    readdirSync: vi.fn().mockReturnValue([]),
    statSync: vi.fn().mockReturnValue({ size: 0, mtimeMs: 0 }),
    unlinkSync: vi.fn(),
    default: { appendFileSync: fsMocks.appendFileSync }
}));

const SELF_JID_NORMALIZED = '5511999998888@s.whatsapp.net';

const baileysMocks = vi.hoisted(() => {
    const sockets: any[] = [];

    const createSocket = () => {
        const handlers = new Map<string, (event: any) => Promise<void>>();
        const socket = {
            handlers,
            user: { id: '5511999998888:0@s.whatsapp.net' },
            sendMessage: vi.fn().mockResolvedValue(undefined),
            ev: {
                on: vi.fn((event: string, handler: (event: any) => Promise<void>) => {
                    handlers.set(event, handler);
                }),
                removeAllListeners: vi.fn()
            },
            end: vi.fn(),
            ws: { isOpen: true, isClosed: false, isClosing: false, isConnecting: false, readyState: 1 },
        };
        sockets.push(socket);
        return socket;
    };

    return {
        sockets,
        makeWASocket: vi.fn(() => createSocket()),
        fetchLatestBaileysVersion: vi.fn().mockResolvedValue({ version: [2, 3000, 0] }),
        makeCacheableSignalKeyStore: vi.fn((_keys: any, _logger: any) => _keys),
        reset() {
            sockets.length = 0;
            this.makeWASocket.mockReset().mockImplementation(() => createSocket());
            this.fetchLatestBaileysVersion.mockReset().mockResolvedValue({ version: [2, 3000, 0] });
            this.makeCacheableSignalKeyStore.mockReset().mockImplementation((_keys: any, _logger: any) => _keys);
        }
    };
});

vi.mock('baileys', () => ({
    makeWASocket: baileysMocks.makeWASocket,
    fetchLatestBaileysVersion: baileysMocks.fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore: baileysMocks.makeCacheableSignalKeyStore,
    DisconnectReason: {
        loggedOut: 401,
        badSession: 500,
        connectionReplaced: 440
    }
}));

const createSessionManager = () => ({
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
    getOperatorJid: vi.fn().mockReturnValue(''),
    setOperatorJid: vi.fn().mockResolvedValue(undefined),
    hasSentQrWelcome: vi.fn().mockReturnValue(false),
    markQrWelcomeSent: vi.fn().mockResolvedValue(undefined)
});

describe('WhatsAppService QR welcome message', () => {
    let logSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('sends welcome self-message and logs qrConnected after QR pairing', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);

        await service.start();
        const socket = baileysMocks.sockets[0];

        await socket.handlers.get('connection.update')!({ qr: 'some-qr-string' });
        await socket.handlers.get('connection.update')!({ connection: 'open' });
        await Promise.resolve();

        expect(socket.sendMessage).toHaveBeenCalledOnce();
        expect(socket.sendMessage).toHaveBeenCalledWith(
            SELF_JID_NORMALIZED,
            expect.objectContaining({ text: expect.stringContaining("You're connected!") })
        );
        // Source logs via fileLog (appendFileSync), not console.log — assert the file line.
        expect(fsMocks.appendFileSync).toHaveBeenCalledWith(
            expect.any(String),
            expect.stringContaining('[WhatsApp-Pi] WhatsApp connected')
        );

        await service.stop();
    });

    it('does not send welcome when connecting from saved credentials (no QR event)', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);

        await service.start();
        const socket = baileysMocks.sockets[0];

        await socket.handlers.get('connection.update')!({ connection: 'open' });
        await Promise.resolve();

        expect(socket.sendMessage).not.toHaveBeenCalled();
        const welcomeCalls = logSpy.mock.calls.filter(args => args[0] === 'WhatsApp connected');
        expect(welcomeCalls).toHaveLength(0);

        await service.stop();
    });

    it('does not send welcome on a second connection open after initial QR pairing', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);

        await service.start();
        const socket = baileysMocks.sockets[0];

        await socket.handlers.get('connection.update')!({ qr: 'some-qr-string' });
        await socket.handlers.get('connection.update')!({ connection: 'open' });
        await Promise.resolve();

        expect(socket.sendMessage).toHaveBeenCalledOnce();

        await socket.handlers.get('connection.update')!({ connection: 'open' });
        await Promise.resolve();

        expect(socket.sendMessage).toHaveBeenCalledOnce();

        await service.stop();
    });

    it('session stays connected when sendQrWelcome send fails', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);

        await service.start();
        const socket = baileysMocks.sockets[0];
        socket.sendMessage.mockRejectedValue(new Error('network error'));

        await socket.handlers.get('connection.update')!({ qr: 'some-qr-string' });
        await socket.handlers.get('connection.update')!({ connection: 'open' });
        await Promise.resolve();

        expect(sessionManager.setStatus).toHaveBeenCalledWith('connected');

        await service.stop();
    });

    it('propagates status persistence failures before reporting connected', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const statusCallback = vi.fn();
        const service = new WhatsAppService(sessionManager as any);
        service.setStatusCallback(statusCallback);
        sessionManager.setStatus.mockRejectedValueOnce(new Error('write failed'));

        await service.start();
        const socket = baileysMocks.sockets[0];

        await expect(socket.handlers.get('connection.update')!({ connection: 'open' }))
            .rejects.toThrow('write failed');
        expect(statusCallback).not.toHaveBeenCalledWith('| WhatsApp: Connected');

        await service.stop();
    });
});
