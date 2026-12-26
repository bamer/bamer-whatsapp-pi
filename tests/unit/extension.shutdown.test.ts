import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installGracefulShutdownHandlers } from '../../src/extension/shutdown.ts';
import { shutdownState } from '../../src/extension/jid-helpers.ts';

const createLogger = () => ({ error: vi.fn(), log: vi.fn() });

describe('installGracefulShutdownHandlers', () => {
    let onceSpy: ReturnType<typeof vi.spyOn>;
    let handlers: Record<string, () => void>;

    beforeEach(() => {
        vi.clearAllMocks();
        handlers = {};
        onceSpy = vi.spyOn(process, 'once').mockImplementation((name: string, handler: any) => {
            handlers[name] = handler;
            return process;
        });
        shutdownState.__whatsappPiShutdown = { installed: false };
    });

    afterEach(() => {
        vi.restoreAllMocks();
        shutdownState.__whatsappPiShutdown = undefined;
    });

    it('registers SIGINT and SIGTERM once', () => {
        const logger = createLogger();
        installGracefulShutdownHandlers(logger as any);

        expect(onceSpy).toHaveBeenCalledWith('SIGINT', expect.any(Function));
        expect(onceSpy).toHaveBeenCalledWith('SIGTERM', expect.any(Function));
        expect(shutdownState.__whatsappPiShutdown?.installed).toBe(true);
    });

    it('does not register twice', () => {
        const logger = createLogger();
        installGracefulShutdownHandlers(logger as any);
        installGracefulShutdownHandlers(logger as any);

        expect(onceSpy).toHaveBeenCalledTimes(2);
    });

    it('stops the service on SIGINT', async () => {
        const logger = createLogger();
        const stop = vi.fn().mockResolvedValue(undefined);
        shutdownState.__whatsappPiShutdown = { installed: false, stop };
        installGracefulShutdownHandlers(logger as any);

        handlers['SIGINT']();
        await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('stops the service on SIGTERM', async () => {
        const logger = createLogger();
        const stop = vi.fn().mockResolvedValue(undefined);
        shutdownState.__whatsappPiShutdown = { installed: false, stop };
        installGracefulShutdownHandlers(logger as any);

        handlers['SIGTERM']();
        await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
    });

    it('logs a failing shutdown instead of crashing', async () => {
        const logger = createLogger();
        const stop = vi.fn().mockRejectedValue(new Error('socket stuck'));
        shutdownState.__whatsappPiShutdown = { installed: false, stop };
        installGracefulShutdownHandlers(logger as any);

        handlers['SIGINT']();
        await vi.waitFor(() => expect(logger.error).toHaveBeenCalledOnce());
        expect(logger.error.mock.calls[0][0]).toContain('SIGINT');
    });

    it('survives a shutdown slot with no stop function', async () => {
        const logger = createLogger();
        shutdownState.__whatsappPiShutdown = { installed: false };
        installGracefulShutdownHandlers(logger as any);

        expect(() => handlers['SIGINT']()).not.toThrow();
        await Promise.resolve();
        expect(logger.error).not.toHaveBeenCalled();
    });
});
