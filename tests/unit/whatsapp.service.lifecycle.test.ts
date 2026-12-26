import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';

// Intercept fileLog writes (appendFileSync) so nothing touches the real ~/.pi log.
vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

describe('WhatsAppService — socket lifecycle', () => {
    const statusMessages: string[] = [];

    const boot = async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        service.setStatusCallback((msg: string) => statusMessages.push(msg));
        await service.start();
        return { service, sessionManager, socket: baileysMocks.sockets[0] };
    };

    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        statusMessages.length = 0;
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('creds.update persists credentials and marks auth state available', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const sessionManager = createSessionManager();
        const service = new WhatsAppService(sessionManager as any);
        await service.start();
        const socket = baileysMocks.sockets[0];
        const saveCreds = (await sessionManager.getAuthState.mock.results[0].value).saveCreds;

        await socket.handlers.get('creds.update')!({});

        expect(saveCreds).toHaveBeenCalled();
        expect(sessionManager.markAuthStateAvailable).toHaveBeenCalled();

        await service.stop();
    });

    it('connection open without prior QR reaches connected without sending a welcome', async () => {
        const { service, sessionManager, socket } = await boot();

        await socket.handlers.get('connection.update')!({ connection: 'open' });

        expect(sessionManager.setStatus).toHaveBeenCalledWith('connected');
        expect(sessionManager.setOperatorJid).not.toHaveBeenCalled();
        expect(socket.sendMessage).not.toHaveBeenCalled();

        await service.stop();
    });

    it('schedules a reconnect after a retryable close and dials again', async () => {
        vi.useFakeTimers();
        const { service, socket } = await boot();

        // Retryable disconnect (timed out = 408, not loggedOut 401).
        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 408 } } }
        });

        expect(statusMessages.some((m) => m.toLowerCase().includes('reconnect'))).toBe(true);

        await vi.advanceTimersByTimeAsync(120_000); // beyond the capped backoff

        expect(baileysMocks.sockets.length).toBeGreaterThan(1); // a new socket was dialed

        await service.stop();
    });

    it('does not reconnect after an intentional stop', async () => {
        vi.useFakeTimers();
        const { service, socket } = await boot();

        await service.stop(); // intentionalStop = true

        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 408 } } }
        });
        await vi.advanceTimersByTimeAsync(120_000);

        expect(baileysMocks.sockets.length).toBe(1); // no redial
    });

    it('treats a loggedOut close as final: disconnected status, no redial', async () => {
        vi.useFakeTimers();
        const { service, sessionManager } = await boot();
        const socket = baileysMocks.sockets[0];

        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 401 } } }
        });
        await vi.advanceTimersByTimeAsync(120_000);

        expect(sessionManager.setStatus).toHaveBeenCalledWith('disconnected');
        expect(baileysMocks.sockets.length).toBe(1);

        await service.stop();
    });

    it('shows Session Preserved on an auth-rejected close (400) without redialing', async () => {
        vi.useFakeTimers();
        const { service, sessionManager } = await boot();
        const socket = baileysMocks.sockets[0];

        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 400 }, message: 'bad-request' } }
        });

        // Session Preserved: auth files are kept, no reconnect loop, user re-pairs via QR.
        expect(statusMessages.some((m) => m.includes('Session Preserved'))).toBe(true);
        expect(sessionManager.setStatus).toHaveBeenCalledWith('disconnected');
        expect(sessionManager.deleteAuthState).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(120_000);
        expect(baileysMocks.sockets.length).toBe(1); // no redial

        await service.stop();
    });

    it('retries a Stream Errored (500) close instead of dropping the session', async () => {
        vi.useFakeTimers();
        const { service, sessionManager } = await boot();
        const socket = baileysMocks.sockets[0];

        // Regression: 500 is DisconnectReason.badSession numerically, but WhatsApp
        // also sends it for a transient "Stream Errored (ack)". Treating it as an
        // auth rejection killed the connection permanently after a hiccup.
        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 500 }, message: 'Stream Errored (ack)' } }
        });

        // Must NOT be treated as a definitive session rejection.
        expect(sessionManager.deleteAuthState).not.toHaveBeenCalled();
        expect(statusMessages.some((m) => m.includes('Session rejected'))).toBe(false);
        expect(statusMessages.some((m) => m.toLowerCase().includes('reconnect'))).toBe(true);

        // And it must actually dial a new socket after the backoff.
        await vi.advanceTimersByTimeAsync(10_000);
        expect(baileysMocks.sockets.length).toBeGreaterThan(1);

        await service.stop();
    });

    it('reports a dedicated status on Bad MAC errors', async () => {
        const { service, sessionManager } = await boot();
        const socket = baileysMocks.sockets[0];

        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 500 }, message: 'Bad MAC' } }
        });

        expect(statusMessages.some((m) => m.toLowerCase().includes('bad mac'))).toBe(true);
        expect(sessionManager.setStatus).toHaveBeenCalledWith('disconnected');

        await service.stop();
    });

    it('handles connectionReplaced (440) without scheduling a redial', async () => {
        vi.useFakeTimers();
        const { service, sessionManager } = await boot();
        const socket = baileysMocks.sockets[0];

        await socket.handlers.get('connection.update')!({
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 440 } } }
        });
        await vi.advanceTimersByTimeAsync(120_000);

        expect(statusMessages.length).toBeGreaterThan(0); // conflict notice emitted
        expect(sessionManager.setStatus).toHaveBeenCalledWith('disconnected');
        expect(baileysMocks.sockets.length).toBe(1);

        await service.stop();
    });

    it('stop() saves creds, tears down the socket and flips to disconnected', async () => {
        const { service, sessionManager, socket } = await boot();

        // Simulate a connection that was actually opened: the session owned it.
        await socket.handlers.get('connection.update')!({ connection: 'open' });
        sessionManager.setStatus.mockClear();

        await service.stop();

        expect(socket.end).toHaveBeenCalled();
        expect(socket.ev.removeAllListeners).toHaveBeenCalledWith('connection.update');
        expect(sessionManager.setStatus).toHaveBeenCalledWith('disconnected');
    });

    it('stop() of a spectator session (never connected) keeps the shared status untouched', async () => {
        const { service, sessionManager, socket } = await boot();
        // boot() never delivers connection 'open' — this session is a spectator.

        await service.stop();

        expect(socket.end).toHaveBeenCalled();
        expect(sessionManager.setStatus).not.toHaveBeenCalled();
    });

    it('logout() attempts socket logout then always deletes auth state', async () => {
        const { service, sessionManager, socket } = await boot();

        await service.logout();

        expect(socket.logout).toHaveBeenCalled();
        expect(sessionManager.deleteAuthState).toHaveBeenCalled();
    });

    it('logout() survives a socket.logout() rejection', async () => {
        const { service, sessionManager, socket } = await boot();
        socket.logout.mockRejectedValue(new Error('socket closed'));

        await expect(service.logout()).resolves.toBeUndefined();
        expect(sessionManager.deleteAuthState).toHaveBeenCalled();
    });
});
