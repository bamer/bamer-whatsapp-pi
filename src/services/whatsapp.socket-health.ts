import { DisconnectReason } from 'baileys';
import type { BoomLikeError } from './whatsapp.service.types.js';
import { fileLog } from './whatsapp.service.types.js';

export function getDisconnectStatusCode(error: unknown): number | undefined {
    if (!error || typeof error !== 'object') {
        return undefined;
    }

    const candidate = error as BoomLikeError;
    return candidate.output?.statusCode;
}

export function getErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }

    if (typeof error === 'object' && error !== null && 'message' in error) {
        const candidate = error as { message?: unknown };
        return typeof candidate.message === 'string' ? candidate.message : '';
    }

    return '';
}

/**
 * True when the socket still has an open, usable connection.
 *
 * Baileys' WebSocketClient exposes isOpen/isClosed/isClosing computed from
 * the underlying ws readyState. Treating a missing/unknown transport as
 * usable is how a dead socket kept passing the guard: prefer a false
 * negative (fresh reconnect) over a false positive (silent dead socket).
 */
export function isSocketUsable(socket: any): boolean {
    if (!socket) return false;
    const ws = socket.ws;
    if (!ws) {
        fileLog('[WhatsApp-Pi] [socket-health] socket has no ws transport — treating as unusable');
        return false;
    }
    if (typeof ws.isOpen === 'boolean') return ws.isOpen;
    if (ws.isClosed || ws.isClosing) return false;
    if (typeof ws.readyState === 'number') return ws.readyState === 1; // OPEN
    fileLog('[WhatsApp-Pi] [socket-health] ws transport exposes no readyState — treating as unusable');
    return false;
}

/** Human-readable transport state, for diagnostics only. */
export function describeSocketHealth(socket: any): string {
    if (!socket) return 'socket=absent';
    const ws = socket.ws;
    if (!ws) return 'socket=present,ws=absent';
    const parts = [
        `readyState=${typeof ws.readyState === 'number' ? ws.readyState : '?'}`,
        `isOpen=${String(ws.isOpen)}`,
        `isClosed=${String(ws.isClosed)}`,
        `isConnecting=${String(ws.isConnecting)}`,
    ];
    return `socket=present,${parts.join(',')}`;
}

export function isBadMacError(errorMessage: string): boolean {
    return errorMessage.includes('Bad MAC');
}

/**
 * A *definitive* rejection of the stored credentials.
 *
 * `DisconnectReason.badSession` is numerically 500, but WhatsApp also sends
 * 500 for "Stream Errored" — a transient stream failure. Treating 500 as an
 * auth rejection made the service give up reconnecting after an ordinary
 * network hiccup (the socket died and stayed dead, with nothing but a
 * "session rejected" line to explain it). Only 401/loggedOut and an explicit
 * bad-request are definitive; everything else is retried.
 */
export function isAuthRejected(statusCode: number | undefined, errorMessage: string): boolean {
    const explicitRejection =
        errorMessage.includes('bad-request')
        || errorMessage.includes('logged out')
        || errorMessage.includes('Logged Out')
        || errorMessage.includes('invalid session');
    return explicitRejection
        || statusCode === 400
        || statusCode === 401
        || statusCode === DisconnectReason.loggedOut;
}
