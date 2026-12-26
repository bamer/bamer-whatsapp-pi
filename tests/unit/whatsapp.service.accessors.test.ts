import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { appendFileSync, baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';

// Intercept fileLog writes (appendFileSync) so nothing touches the real ~/.pi log.
vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

describe('WhatsAppService — send failure paths', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    it('sendMenuMessage reports the underlying send failure', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        await service.start();

        // Force the socket send to reject.
        baileysMocks.sockets[0].sendMessage.mockRejectedValue(new Error('stale session'));

        const result = await (service as any).sendMenuMessage(
            '+33684136128@s.whatsapp.net', 'hello'
        );

        expect(result.success).toBe(false);
        expect(result.error).toBeTruthy();

        await service.stop();
    });
});

describe('WhatsAppService — accessors & verbose paths', () => {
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

    it('exposes accessors: getSocket, getOperatorJid, setLogger', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);

        expect(service.getSocket()).toBeUndefined();
        expect(service.getOperatorJid()).toBe('');

        const fakeLogger = { log: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() };
        (service as any).setLogger(fakeLogger);
        expect((service as any).logger).toBe(fakeLogger);
    });

    it('getEffectiveStatus downgrades connected-without-socket to disconnected', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        sessionManager.getStatus.mockReturnValue('connected');
        const service = new WhatsAppService(sessionManager as any);

        // No start() -> no socket.
        expect(service.getEffectiveStatus()).toBe('disconnected');
    });

    it('resolveOutboundRecipientJid normalizes bare numbers and keeps JIDs', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const service = new WhatsAppService(createSessionManager() as any);

        expect(service.resolveOutboundRecipientJid('33684136128')).toBe('33684136128@s.whatsapp.net');
        expect(service.resolveOutboundRecipientJid('+33684136128')).toBe('33684136128@s.whatsapp.net');
        expect(service.resolveOutboundRecipientJid('120363409409770410@g.us')).toBe('120363409409770410@g.us');
    });

    it('runs connection lifecycle logging paths in verbose mode', async () => {
        vi.useFakeTimers();
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        (service as any).setVerboseMode(true);
        await service.start();

        const socket = baileysMocks.sockets[0];
        // 400 -> auth-rejected -> Session Preserved verbose branches.
        await expect(socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 400 }, message: 'bad-request' } }
        })).resolves.toBeUndefined();

        // Fresh socket; Bad MAC close -> verbose bad-mac branch.
        await service.start();
        await baileysMocks.sockets[1].handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 500 }, message: 'Bad MAC' } }
        });

        expect(sessionManager.setStatus).toHaveBeenCalledWith('disconnected');

        await service.stop();
    });;

    it('declares a start() that never reaches open as failed, then reconnects', async () => {
        // The incident: start() created a socket, the handshake silently never
        // completed, and the service believed it was connected forever — no
        // timeout, no retry, no log.
        vi.useFakeTimers();
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        await service.start();

        const socket = baileysMocks.sockets[0];
        // Transport never opens.
        socket.ws = { isOpen: false, isClosed: false, isClosing: false, isConnecting: true, readyState: 0 };

        appendFileSync.mockClear();
        await vi.advanceTimersByTimeAsync(20_000);

        const logs = appendFileSync.mock.calls.map((c: any[]) => String(c[1])).join('\n');
        expect(logs).toContain('Handshake timeout');
        expect(sessionManager.setStatus).toHaveBeenCalledWith('disconnected');
        // A retry was scheduled rather than giving up.
        expect(logs).toContain('Reconnect scheduled');
        await service.stop();
    });

    it('watchdog detects a transport that died without a close event', async () => {
        vi.useFakeTimers();
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        await service.start();

        const socket = baileysMocks.sockets[0];
        await socket.handlers.get('connection.update')!({ connection: 'open' });

        // WhatsApp drops the ws with no connection.update(close) reaching us.
        socket.ws = { isOpen: false, isClosed: true, isClosing: false, isConnecting: false, readyState: 3 };

        appendFileSync.mockClear();
        await vi.advanceTimersByTimeAsync(30_000);

        const logs = appendFileSync.mock.calls.map((c: any[]) => String(c[1])).join('\n');
        expect(logs).toContain('[watchdog] dead transport detected');
        expect(logs).toContain('Reconnect scheduled');
        expect(sessionManager.setStatus).toHaveBeenCalledWith('disconnected');
        await service.stop();
    });

    it('isTransportHealthy is false when the ws transport is dead', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        await service.start();
        const socket = baileysMocks.sockets[0];
        expect(service.isTransportHealthy()).toBe(true);

        socket.ws = { isOpen: false, isClosed: true, isClosing: false, isConnecting: false, readyState: 3 };
        expect(service.isTransportHealthy()).toBe(false);
        await service.stop();
    });

    it('treats a socket with no ws transport as unusable', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        await service.start();
        const socket = baileysMocks.sockets[0];
        delete (socket as any).ws;
        expect(service.isTransportHealthy()).toBe(false);
        await service.stop();
    });

});
