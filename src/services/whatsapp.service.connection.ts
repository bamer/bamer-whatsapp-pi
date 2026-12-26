import {
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    makeWASocket
} from 'baileys';
import P from 'pino';
import { t } from '../i18n.js';
import { installBaileysConsoleFilter } from './baileys-console-filter.js';
import { WhatsAppServiceBase } from './whatsapp.service.base.js';
import type { WhatsAppSocketLike, WhatsAppStartOptions } from './whatsapp.service.types.js';
import { fileLog } from './whatsapp.service.types.js';
import { describeSocketHealth, isSocketUsable } from './whatsapp.socket-health.js';

export abstract class WhatsAppServiceConnection extends WhatsAppServiceBase {
    protected static readonly INITIAL_RECONNECT_DELAY_MS = 5_000;
    protected static readonly MAX_RECONNECT_DELAY_MS = 120_000;
    /** How long a socket may stay 'connecting' before we declare it dead. */
    protected static readonly HANDSHAKE_TIMEOUT_MS = 20_000;
    /** How often a live connection is checked for a silently dead transport. */
    protected static readonly WATCHDOG_INTERVAL_MS = 30_000;

    /**
     * Watch a "connected" service for a transport that died without an event.
     *
     * WhatsApp sometimes drops the underlying socket without a close event
     * reaching Baileys; the service then keeps its socket object, status stays
     * 'connected', and every send fails with "Connection Closed". This watchdog
     * is the only place that notices.
     */
    protected startWatchdog(options: WhatsAppStartOptions) {
        this.clearWatchdog();
        this.watchdogStrikes = 0;
        this.watchdogInterval = setInterval(() => {
            if (this.intentionalStop) return;
            if (!this.socket) return;
            if (isSocketUsable(this.socket as any)) {
                this.watchdogStrikes = 0;
                return;
            }
            this.watchdogStrikes++;
            fileLog(`[WhatsApp-Pi] [watchdog] dead transport detected (strike ${this.watchdogStrikes}) — ${describeSocketHealth(this.socket as any)}`);
            this.cleanupSocket();
            this.isReconnecting = false;
            void this.sessionManager.setStatus('disconnected');
            this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
            this.scheduleReconnect(options);
        }, WhatsAppServiceConnection.WATCHDOG_INTERVAL_MS);
        // Never keep the process alive just for the watchdog.
        this.watchdogInterval.unref?.();
    }

    protected clearWatchdog() {
        if (this.watchdogInterval) {
            clearInterval(this.watchdogInterval);
            this.watchdogInterval = undefined;
        }
    }

    /** Public health probe used by the send path before attempting a message. */
    public isTransportHealthy(): boolean {
        return isSocketUsable(this.socket as any);
    }

    protected clearReconnectTimeout() {
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = undefined;
        }
    }

    protected getReconnectDelayMs(): number {
        const delay = WhatsAppServiceConnection.INITIAL_RECONNECT_DELAY_MS * (2 ** Math.max(0, this.reconnectAttempts - 1));
        return Math.min(delay, WhatsAppServiceConnection.MAX_RECONNECT_DELAY_MS);
    }

    protected scheduleReconnect(options: WhatsAppStartOptions) {
        if (this.intentionalStop) {
            fileLog('[WhatsApp-Pi] Reconnect suppressed: intentional stop in progress');
            return;
        }
        this.isReconnecting = true;
        this.reconnectAttempts++;
        const delay = this.getReconnectDelayMs();
        this.onStatusUpdate?.(t('service.whatsapp.reconnecting'));
        this.clearReconnectTimeout();
        // Every scheduling decision is journaled: a silent retry loop can look
        // like a healthy connection from the outside.
        fileLog(`[WhatsApp-Pi] Reconnect scheduled: attempt=${this.reconnectAttempts}, delay=${delay}ms`);
        this.reconnectTimeout = setTimeout(async () => {
            this.isReconnecting = false;
            if (this.intentionalStop) {
                fileLog('[WhatsApp-Pi] Reconnect abandoned: intentional stop in progress');
                return;
            }
            try {
                await this.start(options);
            } catch (error) {
                this.logSwallowed('reconnect-attempt', error);
                if (!this.intentionalStop) {
                    this.scheduleReconnect(options);
                }
            }
        }, delay);
    }

    protected clearHandshakeTimeout() {
        if (this.handshakeTimeout) {
            clearTimeout(this.handshakeTimeout);
            this.handshakeTimeout = undefined;
        }
    }

    /**
     * A start() that never reaches 'open' used to leave the service believing
     * it was connected forever: no timeout, no retry, no log. Arm a timer that
     * declares the attempt failed and hands over to the backoff loop.
     */
    protected armHandshakeTimeout(options: WhatsAppStartOptions) {
        this.clearHandshakeTimeout();
        this.handshakeTimeout = setTimeout(() => {
            if (this.intentionalStop) return;
            if (this.everConnected && isSocketUsable(this.socket as any)) return;
            fileLog(`[WhatsApp-Pi] Handshake timeout after ${WhatsAppServiceConnection.HANDSHAKE_TIMEOUT_MS}ms — ${describeSocketHealth(this.socket as any)}`);
            this.cleanupSocket();
            this.isReconnecting = false;
            void this.sessionManager.setStatus('disconnected');
            this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
            this.scheduleReconnect(options);
        }, WhatsAppServiceConnection.HANDSHAKE_TIMEOUT_MS);
    }

    protected cleanupSocket() {
        this.clearReconnectTimeout();
        this.clearHandshakeTimeout();
        this.clearWatchdog();

        if (!this.socket) {
            return;
        }

        this.restoreBaileysConsoleFilter?.();
        this.restoreBaileysConsoleFilter = undefined;
        this.socket.ev.removeAllListeners('connection.update');
        this.socket.ev.removeAllListeners('creds.update');
        this.socket.ev.removeAllListeners('messages.upsert');

        try {
            this.socket.end(undefined);
        } catch (error) {
            this.logSwallowed('cleanup-end', error);
        }

        this.socket = undefined;
    }

    protected setSocket(socket: WhatsAppSocketLike) {
        this.socket = socket;
    }

    protected async createSocket(): Promise<WhatsAppSocketLike> {
        const { state, saveCreds } = await this.sessionManager.getAuthState();
        this.saveCreds = saveCreds;
        const { version } = await fetchLatestBaileysVersion();

        const logger = P({ level: this.verboseMode ? 'trace' : 'silent' });

        const groupMetadataCache = this.groupMetadataCache;

        const socket = makeWASocket({
            version,
            printQRInTerminal: false,
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, logger)
            },
            syncFullHistory: false,
            logger,
            // Linked-device reliability: without these, undecryptable messages stay
            // stuck as "waiting for this message" on recipients' devices.
            markOnlineOnConnect: false,
            enableAutoSessionRecreation: true,
            enableRecentMessageCache: true,
            msgRetryCounterCache: {
                get: (key: string) => this.msgRetryCounterCache.get(key) as any,
                set: (key: string, value: unknown) => {
                    this.msgRetryCounterCache.set(key, value);
                },
                del: (key: string) => {
                    this.msgRetryCounterCache.delete(key);
                },
                flushAll: () => {
                    this.msgRetryCounterCache.clear();
                },
            },
            placeholderResendCache: {
                get: (key: string) => this.placeholderResendCache.get(key) as any,
                set: (key: string, value: unknown) => {
                    this.placeholderResendCache.set(key, value);
                },
                del: (key: string) => {
                    this.placeholderResendCache.delete(key);
                },
                flushAll: () => {
                    this.placeholderResendCache.clear();
                },
            },
            getMessage: async (key: { remoteJid?: string | null; id?: string | null }) => {
                const storeKey = `${key.remoteJid ?? ''}|${key.id ?? ''}`;
                return this.recentSentMessages.get(storeKey) as any;
            },
            cachedGroupMetadata: async (jid: string) => {
                const entry = groupMetadataCache.get(jid);
                return entry?.data as any;
            }
        }) as WhatsAppSocketLike;

        return socket;
    }

    async start(options: WhatsAppStartOptions = {}) {
        this.intentionalStop = false;
        this.startOptions = options;
        if (this.isReconnecting) {
            fileLog('[WhatsApp-Pi] start() ignored: reconnect already in flight');
            return;
        }
        // Re-entrant start() used to cleanupSocket() unconditionally, tearing
        // down a healthy connection whenever a second start raced in. Guard on a
        // *live* socket only: a socket left behind by a failed attempt must be
        // replaced, otherwise the retry is a silent no-op.
        if (this.socket) {
            const usable = isSocketUsable(this.socket as any);
            fileLog(`[WhatsApp-Pi] start(): existing socket detected (${describeSocketHealth(this.socket as any)}) → ${usable ? 'reusing' : 'replacing'}`);
            if (usable) return;
        }
        this.lastStartAt = Date.now();
        this.onStatusUpdate?.(t('service.whatsapp.connecting'));

        this.cleanupSocket();

        const originalConsoleLog = console.log;
        const originalConsoleWarn = console.warn;
        const originalConsoleError = console.error;
        let socketInitialized = false;

        if (!this.verboseMode) {
            console.log = () => {};
            console.warn = () => {};
            console.error = () => {};
        }

        try {
            const socket = await this.createSocket();
            this.setSocket(socket);
            this.registerSocketListeners(socket, options, this.saveCreds ?? (async () => {}));
            socketInitialized = true;
            this.armHandshakeTimeout(options);
        } catch (error) {
            this.logSwallowed('start-createSocket', error);
            if (!this.verboseMode) {
                console.log = originalConsoleLog;
                console.warn = originalConsoleWarn;
                console.error = originalConsoleError;
            }
            throw error;
        } finally {
            if (!this.verboseMode) {
                console.log = originalConsoleLog;
                console.warn = originalConsoleWarn;
                console.error = originalConsoleError;
                if (socketInitialized) {
                    this.restoreBaileysConsoleFilter = installBaileysConsoleFilter(this.verboseMode);
                }
            }
        }
    }
}
