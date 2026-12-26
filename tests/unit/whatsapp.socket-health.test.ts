import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/whatsapp.service.types.js', () => ({
    fileLog: vi.fn()
}));

import {
    describeSocketHealth,
    getDisconnectStatusCode,
    getErrorMessage,
    isAuthRejected,
    isBadMacError,
    isSocketUsable
} from '../../src/services/whatsapp.socket-health.ts';

describe('getDisconnectStatusCode', () => {
    it('ignores non-object errors', () => {
        expect(getDisconnectStatusCode(undefined)).toBeUndefined();
        expect(getDisconnectStatusCode(null)).toBeUndefined();
        expect(getDisconnectStatusCode('boom')).toBeUndefined();
        expect(getDisconnectStatusCode(42)).toBeUndefined();
    });

    it('reads the Boom output status code', () => {
        expect(getDisconnectStatusCode({ output: { statusCode: 500 } })).toBe(500);
        expect(getDisconnectStatusCode({ output: {} })).toBeUndefined();
        expect(getDisconnectStatusCode({})).toBeUndefined();
    });
});

describe('getErrorMessage', () => {
    it('reads an Error instance', () => {
        expect(getErrorMessage(new Error('socket closed'))).toBe('socket closed');
    });

    it('reads a plain object carrying a message', () => {
        expect(getErrorMessage({ message: 'nope' })).toBe('nope');
        expect(getErrorMessage({ message: 42 })).toBe('');
    });

    it('falls back to an empty string', () => {
        expect(getErrorMessage(null)).toBe('');
        expect(getErrorMessage('text')).toBe('');
        expect(getErrorMessage({})).toBe('');
    });
});

describe('isSocketUsable', () => {
    it('rejects a missing socket or transport', () => {
        expect(isSocketUsable(null)).toBe(false);
        expect(isSocketUsable(undefined)).toBe(false);
        expect(isSocketUsable({})).toBe(false);
        expect(isSocketUsable({ ws: null })).toBe(false);
    });

    it('prefers the isOpen boolean', () => {
        expect(isSocketUsable({ ws: { isOpen: true } })).toBe(true);
        expect(isSocketUsable({ ws: { isOpen: false } })).toBe(false);
    });

    it('treats a closed or closing transport as unusable', () => {
        expect(isSocketUsable({ ws: { isClosed: true } })).toBe(false);
        expect(isSocketUsable({ ws: { isClosing: true } })).toBe(false);
    });

    it('falls back to the ws readyState', () => {
        expect(isSocketUsable({ ws: { readyState: 1 } })).toBe(true);
        expect(isSocketUsable({ ws: { readyState: 3 } })).toBe(false);
    });

    it('treats an unknown transport as unusable', () => {
        expect(isSocketUsable({ ws: {} })).toBe(false);
    });
});

describe('describeSocketHealth', () => {
    it('reports an absent socket', () => {
        expect(describeSocketHealth(null)).toBe('socket=absent');
    });

    it('reports a socket without a transport', () => {
        expect(describeSocketHealth({})).toBe('socket=present,ws=absent');
    });

    it('lists the transport fields', () => {
        expect(describeSocketHealth({ ws: { readyState: 1, isOpen: true, isClosed: false, isConnecting: false } }))
            .toBe('socket=present,readyState=1,isOpen=true,isClosed=false,isConnecting=false');
    });

    it('marks an unknown readyState', () => {
        expect(describeSocketHealth({ ws: { isOpen: true } }))
            .toContain('readyState=?');
    });
});

describe('isBadMacError', () => {
    it('detects the Bad MAC signature', () => {
        expect(isBadMacError('Bad MAC error')).toBe(true);
        expect(isBadMacError('stream errored')).toBe(false);
    });
});

describe('isAuthRejected', () => {
    it('accepts the explicit rejection messages', () => {
        expect(isAuthRejected(undefined, 'bad-request')).toBe(true);
        expect(isAuthRejected(undefined, 'logged out')).toBe(true);
        expect(isAuthRejected(undefined, 'Logged Out')).toBe(true);
        expect(isAuthRejected(undefined, 'invalid session')).toBe(true);
    });

    it('accepts the definitive status codes', () => {
        expect(isAuthRejected(400, '')).toBe(true);
        expect(isAuthRejected(401, '')).toBe(true);
        expect(isAuthRejected(undefined, '')).toBe(false);
    });

    it('retries a transient 500 (Stream Errored)', () => {
        expect(isAuthRejected(500, 'Stream Errored (ack)')).toBe(false);
    });
});
