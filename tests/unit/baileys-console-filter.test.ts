import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    installBaileysConsoleFilter,
    shouldSuppressBaileysConsoleMessage
} from '../../src/services/baileys-console-filter.ts';

describe('baileys console filter', () => {
    let restoreFilter: (() => void) | undefined;

    afterEach(() => {
        restoreFilter?.();
        restoreFilter = undefined;
        vi.restoreAllMocks();
    });

    it('recognizes noisy Baileys/libsignal decrypt messages', () => {
        expect(shouldSuppressBaileysConsoleMessage([
            'Failed to decrypt message with any known session...'
        ])).toBe(true);

        expect(shouldSuppressBaileysConsoleMessage([
            'Session error:',
            new Error('Bad MAC')
        ])).toBe(true);

        expect(shouldSuppressBaileysConsoleMessage([
            'Closing open session in favor of incoming prekey bundle'
        ])).toBe(true);

        expect(shouldSuppressBaileysConsoleMessage([
            'Closing session:',
            { registrationId: 65653820 }
        ])).toBe(true);
    });

    it('does not suppress unrelated application errors', () => {
        expect(shouldSuppressBaileysConsoleMessage([
            '[WhatsApp-Pi] Failed to send menu message',
            new Error('network down')
        ])).toBe(false);
    });

    it('filters noisy console output while preserving unrelated output', () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        restoreFilter = installBaileysConsoleFilter(false);

        console.error('Failed to decrypt message with any known session...');
        console.error('[WhatsApp-Pi] real error');

        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith('[WhatsApp-Pi] real error');
    });

    it('filters libsignal session close output written through console.info', () => {
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
        restoreFilter = installBaileysConsoleFilter(false);

        console.info('Closing session:', { registrationId: 65653820 });
        console.info('[WhatsApp-Pi] real info');

        expect(infoSpy).toHaveBeenCalledTimes(1);
        expect(infoSpy).toHaveBeenCalledWith('[WhatsApp-Pi] real info');
    });

    it('does not install filtering in verbose mode', () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        restoreFilter = installBaileysConsoleFilter(true);

        console.error('Failed to decrypt message with any known session...');

        expect(errorSpy).toHaveBeenCalledWith('Failed to decrypt message with any known session...');
    });

    it('stringifies an Error without a stack trace', () => {
        const err = Object.assign(new Error('boom'), { stack: undefined });

        expect(shouldSuppressBaileysConsoleMessage([err])).toBe(false);
    });

    it('stringifies circular arguments without throwing', () => {
        const circular: any = {};
        circular.self = circular;

        expect(shouldSuppressBaileysConsoleMessage([circular])).toBe(false);
    });

    it('restores the console when nothing replaced the patched methods', () => {
        const before = console.log;
        const restore = installBaileysConsoleFilter(false);
        const patched = console.log;

        expect(patched).not.toBe(before);
        restore();

        // The replacement is gone: a bound original took its place.
        expect(console.log).not.toBe(patched);
        expect(typeof console.log).toBe('function');
    });

    it('leaves foreign console patches alone', () => {
        const originalLog = console.log;
        const restore = installBaileysConsoleFilter(false);
        const foreign = vi.fn();
        console.log = foreign as any;

        restore();

        // The filter must not clobber a method someone else replaced.
        expect(console.log).toBe(foreign);
        console.log = originalLog;
    });
});
