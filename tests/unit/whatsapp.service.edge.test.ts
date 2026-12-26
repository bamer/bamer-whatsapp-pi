import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';

// Intercept fileLog writes (appendFileSync) so nothing touches the real ~/.pi log.
vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

describe('WhatsAppService — edge branches', () => {
    const boot = async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        await service.start();
        return { service, sessionManager, socket: baileysMocks.sockets[0] };
    };

    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('does not carry ctx-bound callbacks into a parked socket', async () => {
        // Regression: detachRuntimeOnly() parked the socket on globalThis while
        // keeping the callbacks registered by Baileys — and those closed over
        // the extension ctx. After a reload pi invalidates that ctx, so the
        // first status update from the parked socket threw
        // "This extension ctx is stale after session replacement or reload"
        // and crashed pi.
        const { service } = await boot();

        service.setStatusCallback(vi.fn());
        service.setIncomingMessageRecorder(vi.fn());
        service.setQRCodeCallback(vi.fn());

        service.detachRuntimeOnly();

        const parked = (globalThis as any).__whatsappPiDetachedSocket;
        expect(parked).toBeDefined();
        // The old, ctx-bound callbacks must not survive the park.
        expect(parked.onStatusUpdate).toBeUndefined();
        expect(parked.onIncomingMessageRecorded).toBeUndefined();
        expect(parked.onQRCode).toBeUndefined();
        // State worth carrying is kept.
        expect(parked.socket).toBeDefined();
        expect(typeof parked.storageRoot).toBe('string');
        expect(parked.pendingStatus).toBeDefined();

        delete (globalThis as any).__whatsappPiDetachedSocket;
    });

    it('refuses to adopt a parked socket that is already closed', async () => {
        // A socket can die while no runtime is watching it. Adopting it made the
        // service think it was connected while every send failed.
        const { service } = await boot();
        const socket = baileysMocks.sockets[0];
        socket.ws = { readyState: 3, isClosed: true };

        service.detachRuntimeOnly();
        // Simulate the dead socket being parked: restore the reference the
        // real detach would have produced before the ws died.
        (globalThis as any).__whatsappPiDetachedSocket.socket = socket;

        const service2 = new (service.constructor as any)(
            (service as any).sessionManager
        );
        expect(service2.adoptDetachedSocket()).toBe(false);
        expect(socket.end).toHaveBeenCalled();

        delete (globalThis as any).__whatsappPiDetachedSocket;
    });

    it('re-binds adopted socket listeners to the new runtime', async () => {
        const { service } = await boot();
        const socket = baileysMocks.sockets[0];
        service.detachRuntimeOnly();
        (globalThis as any).__whatsappPiDetachedSocket.socket = socket;

        const service2 = new (service.constructor as any)(
            (service as any).sessionManager
        );
        expect(service2.adoptDetachedSocket()).toBe(true);
        // Old listeners dropped, fresh ones registered on the adopting runtime.
        expect(socket.ev.removeAllListeners).toHaveBeenCalledWith('messages.upsert');
        expect(socket.ev.removeAllListeners).toHaveBeenCalledWith('connection.update');
        expect(socket.ev.on).toHaveBeenCalledWith('messages.upsert', expect.any(Function));
        expect(socket.ev.on).toHaveBeenCalledWith('connection.update', expect.any(Function));

        delete (globalThis as any).__whatsappPiDetachedSocket;
    });

    it('start() is a no-op while a reconnect is already in flight', async () => {
        vi.useFakeTimers();
        const { service } = await boot();
        const socket = baileysMocks.sockets[0];

        // Crash the socket -> reconnect scheduled.
        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 428 }, message: 'connection lost' } }
        });

        // A start() while reconnecting must not dial a second socket.
        await service.start();
        expect(baileysMocks.sockets.length).toBe(1);

        await service.stop();
    });

    it('scheduled reconnect does not fire after an intentional stop', async () => {
        vi.useFakeTimers();
        const { service } = await boot();
        const socket = baileysMocks.sockets[0];

        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 428 }, message: 'connection lost' } }
        });
        await service.stop();

        await vi.advanceTimersByTimeAsync(120_000);
        expect(baileysMocks.sockets.length).toBe(1); // no redial
    });

    it('handles non-object and Error-instance disconnect errors', async () => {
        vi.useFakeTimers();
        const { service } = await boot();
        const socket = baileysMocks.sockets[0];

        // undefined lastDisconnect -> statusCode undefined -> treated as retryable.
        await socket.handlers.get('connection.update')!({ connection: 'close' });

        await vi.advanceTimersByTimeAsync(120_000);
        expect(baileysMocks.sockets.length).toBeGreaterThan(1);

        await service.stop();
    });

    it('setQRCodeCallback routes QR payloads to the registered callback', async () => {
        const { service, socket } = await boot();
        const qrSpy = vi.fn();
        service.setQRCodeCallback(qrSpy);

        await socket.handlers.get('connection.update')!({
            connection: 'connecting',
            qr: 'QR-PAYLOAD'
        });

        expect(qrSpy).toHaveBeenCalledWith('QR-PAYLOAD');
        await service.stop();
    });

    it('sendMenuMessage skips the π suffix when the signature is empty', async () => {
        process.env.WHATSAPP_PI_TEST_ALLOWLIST = '';
        const { service, sessionManager } = await boot();
        (sessionManager as any).getAgentSignature.mockReturnValue('');

        const result = await (service as any).sendMenuMessage(
            '+33684136128@s.whatsapp.net', 'hello'
        );

        expect(result.success).toBe(true);
        const sent = baileysMocks.sockets[0].sendMessage.mock.calls[0][1];
        expect(sent.text).not.toContain('π');
        await service.stop();
    });

    it('deleteAuthState tolerates storage failures', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        (sessionManager as any).deleteAuthState = vi.fn().mockRejectedValue(new Error('disk full'));
        const service = new WhatsAppService(sessionManager as any);

        // Must not throw.
        await expect((service as any).logout()).resolves.toBeUndefined();
    });
});
