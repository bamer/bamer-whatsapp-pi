import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { appendFileSync, baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';
import { createStoragePaths } from '../../src/services/storage-path.ts';

vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

const boot = async (sessionManagerOverrides: Record<string, any> = {}, verbose = false) => {
    const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
    const sessionManager = createSessionManager(sessionManagerOverrides);
    const service = new WhatsAppService(sessionManager as any);
    service.setVerboseMode(verbose);
    await service.start();
    return { service, sessionManager, socket: baileysMocks.sockets[0] };
};

const openConnection = async (socket: any) => {
    await socket.handlers.get('connection.update')!({ connection: 'open' });
};

describe('WhatsAppService — watchdog, reconnect and start edges', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        delete (globalThis as any).__whatsappPiDetachedSocket;
    });

    it('watchdog stays idle once the service is shutting down', async () => {
        vi.useFakeTimers();
        const { service, socket } = await boot();
        await openConnection(socket);

        // logout() flags the stop without tearing the watchdog down.
        await service.logout();
        await vi.advanceTimersByTimeAsync(60_000);

        expect(baileysMocks.sockets.length).toBe(1);
    });

    it('watchdog ignores a service whose socket is already gone', async () => {
        vi.useFakeTimers();
        const { service, socket } = await boot();
        await openConnection(socket);

        (service as any).socket = undefined;
        (service as any).startWatchdog({});
        await vi.advanceTimersByTimeAsync(60_000);

        expect((service as any).reconnectTimeout).toBeUndefined();
    });

    it('abandons a pending reconnect when logout happens first', async () => {
        vi.useFakeTimers();
        const { service, socket } = await boot();
        await openConnection(socket);

        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 409 } } }
        });
        await service.logout();
        await vi.advanceTimersByTimeAsync(120_000);

        expect(baileysMocks.sockets.length).toBe(1);
    });

    it('does not reschedule a failed reconnect when the stop lands mid-start', async () => {
        vi.useFakeTimers();
        const { service, socket } = await boot();
        await openConnection(socket);

        let resolveVersion: (value: unknown) => void = () => {};
        baileysMocks.fetchLatestBaileysVersion.mockImplementationOnce(
            () => new Promise((resolve) => { resolveVersion = resolve; })
        );

        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 409 } } }
        });

        // The reconnect fires and start() suspends on the version fetch.
        await vi.advanceTimersByTimeAsync(10_000);
        // A stop lands while start() is in flight, then creation fails.
        await service.logout();
        baileysMocks.makeWASocket.mockImplementation(() => { throw new Error('create failed'); });
        resolveVersion({ version: [2, 3000, 0] });
        await vi.advanceTimersByTimeAsync(1_000);

        expect((service as any).reconnectTimeout).toBeUndefined();
    });

    it('skips the operator welcome when it was already sent', async () => {
        const { service, socket, sessionManager } = await boot({
            hasSentQrWelcome: vi.fn().mockReturnValue(true),
            markQrWelcomeSent: vi.fn()
        });

        await (service as any).sendQrWelcome();

        expect(socket.sendMessage).not.toHaveBeenCalled();
        expect(sessionManager.markQrWelcomeSent).not.toHaveBeenCalled();
    });

    it('logs a session rejection that carries no status code', async () => {
        const { socket } = await boot();
        await openConnection(socket);

        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { message: 'Bad MAC failure' } }
        });

        expect(appendFileSync).toHaveBeenCalledWith(
            expect.anything(),
            expect.stringContaining('unknown')
        );
    });

    it('does not stack a second reconnect while one is in flight', async () => {
        vi.useFakeTimers();
        const { socket } = await boot();
        await openConnection(socket);

        const close = {
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 409 } } }
        };
        await socket.handlers.get('connection.update')!(close);
        await socket.handlers.get('connection.update')!(close);

        expect(baileysMocks.sockets.length).toBe(1);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(baileysMocks.sockets.length).toBe(2);
    });

    it('reuses the existing healthy socket on a second start()', async () => {
        const { service } = await boot();

        await service.start();

        expect(baileysMocks.sockets.length).toBe(1);
    });

    it('falls back to a no-op creds saver when auth state provides none', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager({
            getAuthState: vi.fn().mockResolvedValue({ state: { creds: {}, keys: {} }, saveCreds: undefined })
        });
        const service = new WhatsAppService(sessionManager as any);

        await service.start();
        const socket = baileysMocks.sockets[0];

        await socket.handlers.get('creds.update')!({});

        expect(sessionManager.markAuthStateAvailable).toHaveBeenCalled();
    });

    it('silences console output while creating the socket outside verbose mode', async () => {
        const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
        const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        baileysMocks.fetchLatestBaileysVersion.mockImplementationOnce(async () => {
            console.log('baileys noise');
            console.warn('baileys warning');
            console.error('baileys error');
            return { version: [2, 3000, 0] };
        });

        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const service = new WhatsAppService(createSessionManager() as any);
        await service.start();

        expect(consoleLog).not.toHaveBeenCalledWith('baileys noise');
        expect(consoleWarn).not.toHaveBeenCalledWith('baileys warning');
        expect(consoleError).not.toHaveBeenCalledWith('baileys error');
    });

    it('propagates socket creation failures in verbose mode', async () => {
        baileysMocks.makeWASocket.mockImplementation(() => { throw new Error('no socket'); });
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const service = new WhatsAppService(createSessionManager() as any);
        service.setVerboseMode(true);

        await expect(service.start()).rejects.toThrow('no socket');
    });
});

describe('WhatsAppService — detached socket adoption', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete (globalThis as any).__whatsappPiDetachedSocket;
    });

    const parkSocket = (overrides: Record<string, any> = {}) => {
        const parked = baileysMocks.sockets[0];
        (globalThis as any).__whatsappPiDetachedSocket = {
            socket: parked,
            everConnected: true,
            storageRoot: createStoragePaths().root,
            ...overrides
        };
        return parked;
    };

    it('adopts a parked socket without a recorded attempt count', async () => {
        const { service, socket } = await boot();
        await openConnection(socket);
        service.detachRuntimeOnly();
        // Re-park without reconnectAttempts (older runtime shape).
        parkSocket({ reconnectAttempts: undefined });
        delete (globalThis as any).__whatsappPiDetachedSocket.reconnectAttempts;

        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const service2 = new WhatsAppService(createSessionManager() as any);

        expect(service2.adoptDetachedSocket()).toBe(true);
        expect((service2 as any).reconnectAttempts).toBe(0);
    });

    it('discards a dead parked socket and swallows an ending failure', async () => {
        const { service, socket } = await boot();
        socket.ws.isOpen = false;
        socket.end.mockImplementation(() => { throw new Error('already closed'); });
        service.detachRuntimeOnly();

        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const service2 = new WhatsAppService(createSessionManager() as any);

        expect(service2.adoptDetachedSocket()).toBe(false);
        expect((globalThis as any).__whatsappPiDetachedSocket).toBeUndefined();
    });

    it('rebinds the adopted socket listeners to the new runtime', async () => {
        const { service, socket } = await boot();
        await openConnection(socket);
        service.detachRuntimeOnly();

        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service2 = new WhatsAppService(sessionManager as any);
        const received: any[] = [];
        service2.setMessageCallback((m) => { received.push(m); });

        expect(service2.adoptDetachedSocket()).toBe(true);
        expect(socket.ev.removeAllListeners).toHaveBeenCalledWith('messages.upsert');

        // The rebound handlers now route into the adopting runtime.
        await socket.handlers.get('messages.upsert')!({
            type: 'notify',
            messages: [{
                key: { remoteJid: '5511999998888@s.whatsapp.net', id: 'IN1', fromMe: false },
                message: { conversation: 'salut' },
                messageTimestamp: 1_800_000_000
            }]
        });
        expect(received.length).toBe(1);

        // connection.update rebind: an empty update is a safe no-op.
        await socket.handlers.get('connection.update')!({});
    });
});