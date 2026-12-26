import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import {
    baileysMocks,
    createSessionManager,
    readFileSync,
    unlinkSync
} from './helpers/whatsapp-service-mocks.ts';
import { createStoragePaths } from '../../src/services/storage-path.ts';
import { WhatsAppService } from '../../src/services/whatsapp.service.ts';

vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

const boot = async (sessionManagerOverrides: Record<string, any> = {}) => {
    const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
    const sessionManager = createSessionManager(sessionManagerOverrides);
    const service = new WhatsAppService(sessionManager as any);
    const statuses: string[] = [];
    service.setStatusCallback((msg: string) => statuses.push(msg));
    await service.start();
    return { service, sessionManager, socket: baileysMocks.sockets[0], statuses };
};

const openConnection = async (socket: any) => {
    await socket.handlers.get('connection.update')!({ connection: 'open' });
};

describe('WhatsAppService — watchdog and reconnect', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('reconnects when the watchdog finds a dead transport', async () => {
        vi.useFakeTimers();
        const { service, sessionManager, socket } = await boot();
        await openConnection(socket);
        expect(service.isTransportHealthy()).toBe(true);

        socket.ws.isOpen = false;
        await vi.advanceTimersByTimeAsync(30_000);
        expect(sessionManager.setStatus).toHaveBeenCalledWith('disconnected');

        await vi.advanceTimersByTimeAsync(5_000);
        expect(baileysMocks.sockets.length).toBeGreaterThan(1);
    });

    it('keeps the socket when the transport is still healthy', async () => {
        vi.useFakeTimers();
        const { socket } = await boot();
        await openConnection(socket);

        await vi.advanceTimersByTimeAsync(60_000);

        expect(baileysMocks.sockets.length).toBe(1);
    });

    it('does not reconnect after an intentional stop', async () => {
        vi.useFakeTimers();
        const { service, socket } = await boot();
        await openConnection(socket);
        await service.stop();

        socket.ws.isOpen = false;
        await vi.advanceTimersByTimeAsync(40_000);

        expect(baileysMocks.sockets.length).toBe(1);
    });

    it('suppresses a reconnect scheduled during an intentional stop', async () => {
        const { service } = await boot();
        (service as any).intentionalStop = true;

        (service as any).scheduleReconnect({});

        expect((service as any).reconnectTimeout).toBeUndefined();
        expect((service as any).reconnectAttempts).toBe(0);
    });

    it('abandons a pending reconnect when the stop happens first', async () => {
        vi.useFakeTimers();
        const { service, sessionManager } = await boot();
        (service as any).scheduleReconnect({});
        await service.stop();

        await vi.advanceTimersByTimeAsync(60_000);

        expect(baileysMocks.sockets.length).toBe(1);
        expect(sessionManager.setStatus).not.toHaveBeenCalledWith('connected');
    });

    it('ignores a start() while a reconnect is in flight', async () => {
        const { service } = await boot();
        (service as any).isReconnecting = true;
        const socketsBefore = baileysMocks.sockets.length;

        await service.start();

        expect(baileysMocks.sockets.length).toBe(socketsBefore);
    });

    it('replaces a dead socket left behind by a failed attempt', async () => {
        const { service, socket } = await boot();
        socket.ws.isOpen = false;

        await service.start();

        expect(baileysMocks.sockets.length).toBe(2);
    });

    it('logs a socket that throws while ending', async () => {
        const { service, socket } = await boot();
        socket.end.mockImplementation(() => { throw new Error('already closed'); });

        await service.stop();

        expect(socket.end).toHaveBeenCalledOnce();
    });

    it('skips the handshake timeout once the connection is live', async () => {
        vi.useFakeTimers();
        const { service, socket } = await boot();
        await openConnection(socket);

        (service as any).armHandshakeTimeout({});
        await vi.advanceTimersByTimeAsync(25_000);

        expect(baileysMocks.sockets.length).toBe(1);
    });

    it('skips the handshake timeout when the service is stopping', async () => {
        vi.useFakeTimers();
        const { service } = await boot();
        (service as any).intentionalStop = true;

        (service as any).armHandshakeTimeout({});
        await vi.advanceTimersByTimeAsync(25_000);

        expect((service as any).reconnectTimeout).toBeUndefined();
    });
});

describe('WhatsAppService — Baileys cache wiring', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
    });

    afterEach(() => vi.restoreAllMocks());

    const socketConfig = async () => {
        const { service } = await boot();
        await service.stop();
        return baileysMocks.makeWASocket.mock.calls[0][0];
    };

    it('wires the retry-counter and placeholder caches', async () => {
        const config = await socketConfig();

        config.msgRetryCounterCache.set('k1', { v: 1 });
        expect(config.msgRetryCounterCache.get('k1')).toEqual({ v: 1 });
        config.msgRetryCounterCache.del('k1');
        expect(config.msgRetryCounterCache.get('k1')).toBeUndefined();
        config.msgRetryCounterCache.set('k2', { v: 2 });
        config.msgRetryCounterCache.flushAll();
        expect(config.msgRetryCounterCache.get('k2')).toBeUndefined();

        config.placeholderResendCache.set('p1', 'placeholder');
        expect(config.placeholderResendCache.get('p1')).toBe('placeholder');
        config.placeholderResendCache.del('p1');
        expect(config.placeholderResendCache.get('p1')).toBeUndefined();
        config.placeholderResendCache.set('p2', 'placeholder');
        config.placeholderResendCache.flushAll();
        expect(config.placeholderResendCache.get('p2')).toBeUndefined();
    });

    it('serves a recorded message and cached group metadata to Baileys', async () => {
        const { service } = await boot();
        const config = baileysMocks.makeWASocket.mock.calls[0][0];
        service.recordSentMessage('120@g.us', 'MSG-9', { text: 'recorded' });
        await (service as any).prepareGroupSession('120@g.us', true);

        expect(await config.getMessage({ remoteJid: '120@g.us', id: 'MSG-9' })).toEqual({ text: 'recorded' });
        expect(await config.getMessage({})).toBeUndefined();
        expect(await config.cachedGroupMetadata('120@g.us')).toBeDefined();
        expect(await config.cachedGroupMetadata('unknown@g.us')).toBeUndefined();
        await service.stop();
    });
});

describe('WhatsAppService — connection lock and runtime hand-over', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        (globalThis as any).__whatsappPiDetachedSocket = undefined;
    });

    afterEach(() => {
        vi.restoreAllMocks();
        (globalThis as any).__whatsappPiDetachedSocket = undefined;
    });

    it('removes a lock file owned by this process', () => {
        readFileSync.mockReturnValue(JSON.stringify({ pid: process.pid }));
        const service = new WhatsAppService(createSessionManager() as any);

        service.removeConnectionLockIfOurs();

        expect(unlinkSync).toHaveBeenCalledOnce();
    });

    it('leaves a lock owned by another process alone', () => {
        readFileSync.mockReturnValue(JSON.stringify({ pid: process.pid + 1 }));
        const service = new WhatsAppService(createSessionManager() as any);

        service.removeConnectionLockIfOurs();

        expect(unlinkSync).not.toHaveBeenCalled();
    });

    it('survives a missing or unreadable lock file', () => {
        readFileSync.mockImplementation(() => { throw new Error('ENOENT'); });
        const service = new WhatsAppService(createSessionManager() as any);

        expect(() => service.removeConnectionLockIfOurs()).not.toThrow();
    });

    it('parks the socket on detach and refuses to adopt when nothing was parked', () => {
        const service = new WhatsAppService(createSessionManager() as any);

        expect(service.detachRuntimeOnly()).toBeUndefined();
        expect(service.adoptDetachedSocket()).toBe(false);
    });

    it('refuses a parked socket from another storage root', async () => {
        const { service, socket } = await boot();
        (globalThis as any).__whatsappPiDetachedSocket = {
            socket,
            storageRoot: '/somewhere/else',
            everConnected: true
        };

        expect(service.adoptDetachedSocket()).toBe(false);
    });

    it('buries a parked socket that already died', async () => {
        const { service, socket } = await boot();
        socket.ws.isOpen = false;
        (globalThis as any).__whatsappPiDetachedSocket = {
            socket,
            storageRoot: createStoragePaths().root,
            everConnected: true
        };

        expect(service.adoptDetachedSocket()).toBe(false);
        expect((globalThis as any).__whatsappPiDetachedSocket).toBeUndefined();
        expect(socket.end).toHaveBeenCalled();
    });

    it('adopts a live parked socket and rebinds its listeners', async () => {
        const { service, socket } = await boot();
        await openConnection(socket);
        service.detachRuntimeOnly();
        expect((globalThis as any).__whatsappPiDetachedSocket).toBeDefined();

        const fresh = new WhatsAppService(createSessionManager() as any);
        expect(fresh.adoptDetachedSocket()).toBe(true);
        expect(fresh.getSocket()).toBe(socket);
        expect(socket.ev.on).toHaveBeenCalledWith('messages.upsert', expect.any(Function));
        expect(socket.ev.on).toHaveBeenCalledWith('connection.update', expect.any(Function));
    });

    it('does not rebind listeners when there is no socket', () => {
        const service = new WhatsAppService(createSessionManager() as any);

        expect(() => (service as any).rebindSocketListeners()).not.toThrow();
    });

    it('skips the QR welcome when the socket has no user id', async () => {
        const { service, socket, sessionManager } = await boot();
        socket.user = undefined;

        await (service as any).sendQrWelcome();

        expect(sessionManager.setOperatorJid).not.toHaveBeenCalled();
    });
});
