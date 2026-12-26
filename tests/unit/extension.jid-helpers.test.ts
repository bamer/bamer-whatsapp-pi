import { describe, expect, it } from 'vitest';
import {
    describeSelfDevice,
    getExtensionRunMode,
    isExtensionRunMode,
    isPassiveRunMode,
    parseJid,
    shouldStartPolling
} from '../../src/extension/jid-helpers.ts';

describe('run-mode helpers', () => {
    it('recognises the known Pi run modes', () => {
        expect(isExtensionRunMode('tui')).toBe(true);
        expect(isExtensionRunMode('rpc')).toBe(true);
        expect(isExtensionRunMode('json')).toBe(true);
        expect(isExtensionRunMode('print')).toBe(true);
        expect(isExtensionRunMode('nope')).toBe(false);
        expect(isExtensionRunMode(undefined)).toBe(false);
    });

    it('reads the mode from a context', () => {
        expect(getExtensionRunMode({ mode: 'tui' })).toBe('tui');
        expect(getExtensionRunMode({ mode: 'unknown' })).toBeUndefined();
        expect(getExtensionRunMode({})).toBeUndefined();
        expect(getExtensionRunMode(null)).toBeUndefined();
        expect(getExtensionRunMode('tui')).toBeUndefined();
    });

    it('treats json and print as passive modes', () => {
        expect(isPassiveRunMode({ mode: 'json' })).toBe(true);
        expect(isPassiveRunMode({ mode: 'print' })).toBe(true);
        expect(isPassiveRunMode({ mode: 'tui' })).toBe(false);
        expect(isPassiveRunMode(undefined)).toBe(false);
    });

    it('starts polling outside passive modes', () => {
        expect(shouldStartPolling({ mode: 'tui' })).toBe(true);
        expect(shouldStartPolling({ mode: 'print' })).toBe(false);
    });
});

describe('parseJid', () => {
    it('returns empty parts for a missing or bare JID', () => {
        expect(parseJid('')).toEqual({ user: '', server: '', isLid: false });
        expect(parseJid('no-at-sign')).toEqual({ user: 'no-at-sign', server: '', isLid: false });
        // Nullish input: the ?? fallback still yields an empty user.
        expect(parseJid(undefined as any)).toEqual({ user: '', server: '', isLid: false });
    });

    it('handles a JID with an empty local part', () => {
        expect(parseJid('@lid')).toEqual({ user: '', server: 'lid', isLid: true });
    });

    it('reads the device from the number:device form', () => {
        expect(parseJid('5511999998888:49@s.whatsapp.net')).toEqual({
            user: '5511999998888',
            device: 49,
            server: 's.whatsapp.net',
            isLid: false
        });
    });

    it('falls back to the .N suffix of a LID JID', () => {
        expect(parseJid('5511999998888.3@lid')).toEqual({
            user: '5511999998888',
            device: 3,
            server: 'lid',
            isLid: true
        });
    });

    it('prefers the explicit device segment of a LID JID', () => {
        expect(parseJid('5511999998888.3:12@lid').device).toBe(12);
    });

    it('leaves the device undefined when neither form carries one', () => {
        const parsed = parseJid('5511999998888@s.whatsapp.net');

        expect(parsed.device).toBeUndefined();
        expect(parsed.user).toBe('5511999998888');
    });
});

describe('describeSelfDevice', () => {
    it('labels the primary phone, linked devices and this extension', () => {
        expect(describeSelfDevice(undefined, 0)).toBe('you');
        expect(describeSelfDevice(0, 49)).toBe('you, from your phone');
        expect(describeSelfDevice(49, 49)).toBe('you, from this assistant (extension)');
        expect(describeSelfDevice(7, 49)).toBe('you, from your linked device #7');
        expect(describeSelfDevice(7, undefined)).toBe('you, from your linked device #7');
    });
});
