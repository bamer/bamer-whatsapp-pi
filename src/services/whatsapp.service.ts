import {
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    makeWASocket
} from 'baileys';
import { readFileSync, unlinkSync, writeFileSync } from 'fs';
import P from 'pino';
import { t } from '../i18n.js';
import { IncomingMessage, MessageResult, SessionStatus } from '../models/whatsapp.types.js';
import { installBaileysConsoleFilter } from './baileys-console-filter.js';
import { extractIncomingText } from './incoming-message.resolver.js';
import { ContactsService } from './contacts.service.js';
import { logWith } from './log-sink.js';
import { MessageSender } from './message.sender.js';
import { SessionManager } from './session.manager.js';
import { createStoragePaths } from './storage-path.js';
import { WhatsAppPiLogger } from './bamer-whatsapp-pi.logger.js';

function fileLog(msg: string) {
    logWith('[WhatsApp-Pi] ', msg);
}

export interface WhatsAppStartOptions {
    allowPairingOnAuthFailure?: boolean;
}

interface DisconnectPayload {
    error?: unknown;
}

interface ConnectionUpdateEvent {
    connection?: 'close' | 'open' | string;
    lastDisconnect?: DisconnectPayload;
    qr?: string;
}

interface IncomingMessageKey {
    id?: string;
    remoteJid?: string;
    fromMe?: boolean;
    participant?: string;
}

interface IncomingMessageContextInfo {
    mentionedJid?: string[];
}

interface IncomingMessageWithContext {
    contextInfo?: IncomingMessageContextInfo;
}

interface IncomingMessageContent {
    conversation?: string;
    extendedTextMessage?: {
        text?: string;
        contextInfo?: IncomingMessageContextInfo;
    };
    imageMessage?: IncomingMessageWithContext;
    videoMessage?: IncomingMessageWithContext;
    documentMessage?: IncomingMessageWithContext;
    audioMessage?: IncomingMessageWithContext;
    stickerMessage?: IncomingMessageWithContext;
    buttonsMessage?: IncomingMessageWithContext;
    templateMessage?: IncomingMessageWithContext;
    reactionMessage?: {
        text?: string;
        key?: {
            remoteJid?: string;
            id?: string;
            fromMe?: boolean;
        };
    };
}

interface IncomingMessageLike {
    key: IncomingMessageKey;
    message?: IncomingMessageContent;
    pushName?: string;
    messageTimestamp?: number | string;
}

interface MessagesUpsertEvent {
    messages?: IncomingMessageLike[];
    /**
     * 'notify' = live delivery, 'append' = replayed/history copy.
     *
     * Baileys emits the SAME message twice — once live and once through the
     * history/append path — with two DIFFERENT message IDs. Keying dedupe on
     * the ID alone therefore never merged them, and every photo Ben sent
     * started two assistant turns.
     */
    type?: 'append' | 'notify' | string;
}

/** Baileys v7 Contact type — see https://github.com/whiskeysockets/baileys/blob/master/src/Types/Contact.ts */
interface BaileysContact {
	id: string;
	lid?: string;
	phoneNumber?: string;
	name?: string;
	notify?: string;
	username?: string;
	verifiedName?: string;
	imgUrl?: string | null;
	status?: string;
}

/** Baileys v7 GroupMetadata subset used by this service */
interface BaileysGroupMetadata {
    id: string;
    subject?: string;
    participants?: Array<{ id: string; phoneNumber?: string }>;
}

interface WhatsAppSocketLike {
    user?: { id?: string; lid?: string };
    ev: {
        on(event: 'connection.update', handler: (update: ConnectionUpdateEvent) => void | Promise<void>): void;
        on(event: 'creds.update', handler: () => void | Promise<void>): void;
        on(event: 'messages.upsert', handler: (payload: MessagesUpsertEvent) => void | Promise<void>): void;
        on(event: 'contacts.upsert', handler: (contacts: BaileysContact[]) => void | Promise<void>): void;
        on(event: 'contacts.update', handler: (contacts: Partial<BaileysContact>[]) => void | Promise<void>): void;
    on(event: 'groups.upsert', handler: (groups: BaileysGroupMetadata[]) => void | Promise<void>): void;
    on(event: 'groups.update', handler: (updates: Partial<BaileysGroupMetadata>[]) => void | Promise<void>): void;
    on(event: 'group-participants.update', handler: (update: { id: string; participants: unknown[]; action: string }) => void | Promise<void>): void;
on(event: 'messaging-history.set', handler: (event: { contacts?: BaileysContact[]; messages?: unknown[]; chats?: unknown[]; isLatest?: boolean }) => void | Promise<void>): void;
        removeAllListeners(event: 'connection.update' | 'creds.update' | 'messages.upsert'): void;
    };
    end(reason?: unknown): void;
    logout(): Promise<void>;
    sendMessage(jid: string, content: { text: string }): Promise<{ key?: { id?: string } } | undefined>;
    sendPresenceUpdate(presence: 'composing' | 'recording' | 'paused', jid: string): Promise<void>;
    readMessages(messages: Array<{ remoteJid: string; id: string; fromMe: boolean }>): Promise<void>;
    groupMetadata(jid: string): Promise<{ id: string; subject: string; participants: Array<{ id: string }> }>;
    groupFetchAllParticipating(): Promise<Record<string, { id: string; subject: string; participants: Array<{ id: string; phoneNumber?: string }> }>>;
    onWhatsApp(...jids: string[]): Promise<{ jid: string; exists: boolean }[]>;
    groupParticipantsUpdate(jid: string, participants: string[], action: 'add' | 'remove' | 'demote' | 'promote'): Promise<any>;
    profilePictureUrl(jid: string, type?: 'preview' | 'image'): Promise<string | undefined>;
}

interface LastDisconnectLike {
    error?: unknown;
}

interface BoomLikeError {
    output?: {
        statusCode?: number;
    };
    message?: string;
}

export class WhatsAppService {
    private logger?: WhatsAppPiLogger;
    private static readonly INITIAL_RECONNECT_DELAY_MS = 5_000;
    private static readonly MAX_RECONNECT_DELAY_MS = 120_000;
    /** How long a socket may stay 'connecting' before we declare it dead. */
    private static readonly HANDSHAKE_TIMEOUT_MS = 20_000;
    /** How often a live connection is checked for a silently dead transport. */
    private static readonly WATCHDOG_INTERVAL_MS = 30_000;

    private socket?: WhatsAppSocketLike;
    private sessionManager: SessionManager;
    private messageSender: MessageSender;
    private isReconnecting = false;
    /** Options of the current start() call, needed when re-binding adopted listeners. */
    private startOptions: WhatsAppStartOptions = {};
    private reconnectAttempts = 0;
    private verboseMode = false;
    private onIncomingMessageRecorded?: (message: IncomingMessage) => void | Promise<void>;
    private saveCreds?: () => Promise<void>;
    private restoreBaileysConsoleFilter?: () => void;
    private reconnectTimeout?: ReturnType<typeof setTimeout>;
    /** Guard for a socket that never reaches 'open' after start(). */
    private handshakeTimeout?: ReturnType<typeof setTimeout>;
    /** Timestamp of the current start() attempt, for diagnostics. */
    private lastStartAt?: number;
    /** Periodic transport liveness check while the service believes it is connected. */
    private watchdogInterval?: ReturnType<typeof setInterval>;
    /** Consecutive watchdog failures, for diagnostics. */
    private watchdogStrikes = 0;
    private intentionalStop = false;
    private onQRCode?: (qr: string) => void;
    private onMessage?: (m: MessagesUpsertEvent) => void;
    private onStatusUpdate?: (status: string) => void;
    private lastRemoteJid: string | null = null;
    private qrWasShown = false;
    /** True once THIS session reached connection 'open' at least once —
     *  i.e. this session has owned the WhatsApp connection. Spectator
     *  sessions stay false and never write the shared status on shutdown. */
    private everConnected = false;
    private boundGroupJid: string | null = null;
    private groupMetadataCache: Map<string, { data: { id: string; subject: string; participants: Array<{ id: string }> }; timestamp: number }> = new Map();
    /** Real WhatsApp group names (subject) learned from groupMetadata / group events. */
    private groupSubjects: Map<string, string> = new Map();
    /** Outgoing message content store used by Baileys' getMessage callback (retry/resend). */
    private recentSentMessages: Map<string, unknown> = new Map();
    // Message IDs sent by THIS extension (tools/cron) — used to skip the
    // outgoing echo in the message handler so it never triggers a turn.
    private extensionSentIds: Set<string> = new Set();
    /** Retry-counter cache for failed message decryption (Baileys CacheStore contract). */
    private msgRetryCounterCache: Map<string, unknown> = new Map();
    /** Placeholder-resend cache for undecryptable messages (Baileys CacheStore contract). */
    private placeholderResendCache: Map<string, unknown> = new Map();
    /**
     * Delivery signatures already handled, with their timestamp.
     *
     * Baileys can deliver one message several times under different IDs (live
     * 'notify' plus a replayed 'append' copy). Dedupe on the ID was blind to
     * that, so the same photo triggered duplicate assistant turns.
     */
    private recentDeliveries: Map<string, { timestamp: number; seenAt: number }> = new Map();
    private static readonly DELIVERY_DEDUPE_TTL_MS = 120_000;
    /** The two copies of one media message can be stamped a second or two apart. */
    private static readonly DELIVERY_TIMESTAMP_TOLERANCE_S = 10;
    private contactsService: ContactsService;

    constructor(sessionManager: SessionManager) {
        this.sessionManager = sessionManager;
        this.messageSender = new MessageSender(this);
        this.contactsService = new ContactsService(createStoragePaths().contactsPath);
        void this.contactsService.load();
    }

    setLogger(logger: WhatsAppPiLogger) {
        this.logger = logger;
    }

    getLogger(): WhatsAppPiLogger | undefined {
        return this.logger;
    }

    public setGroupBinding(groupJid: string) {
        this.boundGroupJid = groupJid;
    }

    public getBoundGroupJid(): string | null {
        return this.boundGroupJid;
    }

    public getStatus(): SessionStatus {
        return this.sessionManager.getStatus();
    }

    public getEffectiveStatus(): SessionStatus {
        const status = this.sessionManager.getStatus();
        if (status === 'connected' && !this.socket) {
            return 'disconnected';
        }

        return status;
    }

    public getBrandVisibility(): boolean {
        return this.sessionManager.getBrandVisibility();
    }

    public getAgentSignature(): string {
        return this.sessionManager.getAgentSignature();
    }

    public setIncomingMessageRecorder(callback: (message: IncomingMessage) => void | Promise<void>) {
        this.onIncomingMessageRecorded = callback;
    }

    public getSocket(): WhatsAppSocketLike | undefined {
        return this.socket;
    }

    public getContactsService(): ContactsService {
        return this.contactsService;
    }

    public isVerbose(): boolean {
        return this.verboseMode;
    }

    public setVerboseMode(verbose: boolean) {
        this.verboseMode = verbose;
        if (verbose) {
            this.restoreBaileysConsoleFilter?.();
            this.restoreBaileysConsoleFilter = undefined;
        }
    }

    private normalizeContactNumber(value: string): string {
        if (value.startsWith('+')) {
            return value;
        }

        if (/^\d+$/.test(value)) {
            return `+${value}`;
        }

        return value;
    }

    private normalizeRecipientJid(jid: string): string {
        if (jid.includes('@')) return jid;
        const digits = jid.startsWith('+') ? jid.slice(1) : jid;
        return `${digits}@s.whatsapp.net`;
    }

    public resolveOutboundRecipientJid(recipient: string): string {
        if (SessionManager.isGroupJid(recipient)) {
            return recipient;
        }

        const senderNumber = this.normalizeContactNumber(recipient.split('@')[0]);
        const allowedContact = this.sessionManager.getAllowedContact(recipient)
            ?? this.sessionManager.getAllowedContact(senderNumber);

        if (allowedContact?.sendNumber) {
            return this.normalizeRecipientJid(allowedContact.sendNumber);
        }

        return this.normalizeRecipientJid(recipient);
    }

    private normalizeJidForComparison(jid: string): string {
        const [localPart, domain = ''] = jid.split('@');
        const normalizedLocal = localPart.split(':')[0];
        return domain ? `${normalizedLocal}@${domain}` : normalizedLocal;
    }

    private getDisconnectStatusCode(error: unknown): number | undefined {
        if (!error || typeof error !== 'object') {
            return undefined;
        }

        const candidate = error as BoomLikeError;
        return candidate.output?.statusCode;
    }

    private getErrorMessage(error: unknown): string {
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
     * Watch a "connected" service for a transport that died without an event.
     *
     * WhatsApp sometimes drops the underlying socket without a close event
     * reaching Baileys; the service then keeps its socket object, status stays
     * 'connected', and every send fails with "Connection Closed". This watchdog
     * is the only place that notices.
     */
    private startWatchdog(options: WhatsAppStartOptions) {
        this.clearWatchdog();
        this.watchdogStrikes = 0;
        this.watchdogInterval = setInterval(() => {
            if (this.intentionalStop) return;
            if (!this.socket) return;
            if (this.isSocketUsable()) {
                this.watchdogStrikes = 0;
                return;
            }
            this.watchdogStrikes++;
            fileLog(`[WhatsApp-Pi] [watchdog] dead transport detected (strike ${this.watchdogStrikes}) — ${this.describeSocketHealth()}`);
            this.cleanupSocket();
            this.isReconnecting = false;
            void this.sessionManager.setStatus('disconnected');
            this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
            this.scheduleReconnect(options);
        }, WhatsAppService.WATCHDOG_INTERVAL_MS);
        // Never keep the process alive just for the watchdog.
        this.watchdogInterval.unref?.();
    }

    private clearWatchdog() {
        if (this.watchdogInterval) {
            clearInterval(this.watchdogInterval);
            this.watchdogInterval = undefined;
        }
    }

    /** Public health probe used by the send path before attempting a message. */
    public isTransportHealthy(): boolean {
        return this.isSocketUsable();
    }

    /**
     * Log an error that the code deliberately swallows.
     *
     * These catches keep the service resilient, but when one of them fires the
     * log used to stay silent — which is exactly how a socket died unnoticed
     * for hours. Never silent again: prefix makes them greppable.
     */
    private logSwallowed(scope: string, error: unknown): void {
        const detail = error instanceof Error
            ? `${error.name}: ${error.message}`
            : String(error);
        fileLog(`[WhatsApp-Pi] [swallowed:${scope}] ${detail}`);
    }

    private clearReconnectTimeout() {
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = undefined;
        }
    }

    private getReconnectDelayMs(): number {
        const delay = WhatsAppService.INITIAL_RECONNECT_DELAY_MS * (2 ** Math.max(0, this.reconnectAttempts - 1));
        return Math.min(delay, WhatsAppService.MAX_RECONNECT_DELAY_MS);
    }

    private scheduleReconnect(options: WhatsAppStartOptions) {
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

    /**
     * True when the socket still has an open, usable connection.
     *
     * Baileys' WebSocketClient exposes isOpen/isClosed/isClosing computed from
     * the underlying ws readyState. Treating a missing/unknown transport as
     * usable is how a dead socket kept passing the guard: prefer a false
     * negative (fresh reconnect) over a false positive (silent dead socket).
     */
    private isSocketUsable(): boolean {
        const socket = this.socket as any;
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
    private describeSocketHealth(): string {
        const socket = this.socket as any;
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

    private clearHandshakeTimeout() {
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
    private armHandshakeTimeout(options: WhatsAppStartOptions) {
        this.clearHandshakeTimeout();
        this.handshakeTimeout = setTimeout(() => {
            if (this.intentionalStop) return;
            if (this.everConnected && this.isSocketUsable()) return;
            fileLog(`[WhatsApp-Pi] Handshake timeout after ${WhatsAppService.HANDSHAKE_TIMEOUT_MS}ms — ${this.describeSocketHealth()}`);
            this.cleanupSocket();
            this.isReconnecting = false;
            void this.sessionManager.setStatus('disconnected');
            this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
            this.scheduleReconnect(options);
        }, WhatsAppService.HANDSHAKE_TIMEOUT_MS);
    }

    private cleanupSocket() {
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

    private setSocket(socket: WhatsAppSocketLike) {
        this.socket = socket;
    }

    private registerSocketListeners(socket: WhatsAppSocketLike, options: WhatsAppStartOptions, saveCreds: () => Promise<void>) {
        socket.ev.on('creds.update', async () => {
            await saveCreds();
            await this.sessionManager.markAuthStateAvailable();
        });

        socket.ev.on('connection.update', async (update) => {
            await this.handleConnectionUpdate(update, options);
        });

        this.contactsService.attach(socket);

        // Live group metadata sync — Baileys docs recommend refreshing the
        // cachedGroupMetadata store on these events, otherwise group sessions
        // go stale and outgoing group messages fail to decrypt on recipients.
        socket.ev.on('groups.upsert', (groups) => {
            for (const group of groups) {
                this.applyGroupMetadata(group as BaileysGroupMetadata);
            }
        });

        socket.ev.on('groups.update', (updates) => {
            void this.handleGroupUpdates(updates);
        });

        socket.ev.on('group-participants.update', (update) => {
            void this.refreshGroupMetadata(update.id);
        });

        socket.ev.on('messages.upsert', (payload) => {
            void this.handleIncomingMessages(payload);
        });
    }

    /** Store a group metadata snapshot into the caches (subject + sender-key cache). */
    private applyGroupMetadata(metadata: BaileysGroupMetadata) {
        if (!metadata?.id) return;
        if (metadata.subject) {
            const previous = this.groupSubjects.get(metadata.id);
            if (previous !== metadata.subject) {
                this.groupSubjects.set(metadata.id, metadata.subject);
                this.syncStoredGroupAlias(metadata.id, metadata.subject, previous);
            }
        }
        this.groupMetadataCache.set(metadata.id, {
            data: metadata as { id: string; subject: string; participants: Array<{ id: string }> },
            timestamp: Date.now(),
        });
    }

    /**
     * Keep the locally stored group alias in sync with the real WhatsApp subject:
     * only overwrite when the alias was empty or equals the previous subject
     * (i.e. it was never a manually-set custom alias).
     */
    private syncStoredGroupAlias(groupJid: string, subject: string, previousSubject?: string) {
        try {
            const stored = this.sessionManager.getAllowedGroup(groupJid);
            if (!stored) return;
            if (!stored.name || stored.name === previousSubject) {
                void this.sessionManager.setAllowedGroupAlias(groupJid, subject);
            }
        } catch (error) {
            // Alias sync must never break group metadata handling, but a failing
            // alias is worth knowing about: it shows up as a wrong group name.
            this.logSwallowed('sync-group-alias', error);
        }
    }

    private async handleGroupUpdates(updates: Partial<BaileysGroupMetadata>[]) {
        for (const update of updates) {
            if (!update?.id) continue;
            // groups.update delivers partial metadata; refetch the full snapshot
            // so the sender-key cache stays complete (per Baileys documentation).
            const refreshed = await this.refreshGroupMetadata(update.id);
            if (!refreshed && update.subject) {
                this.applyGroupMetadata({ id: update.id, subject: update.subject });
            }
        }
    }

    /** Refetch full metadata for one group and refresh caches. Returns the subject when known. */
    private async refreshGroupMetadata(jid: string): Promise<string | undefined> {
        const socket = this.getActiveSocket();
        if (!socket || !jid.endsWith('@g.us')) return undefined;
        try {
            const metadata = await socket.groupMetadata(jid);
            this.applyGroupMetadata(metadata as BaileysGroupMetadata);
            return metadata?.subject;
        } catch (error) {
            if (this.verboseMode) {
                fileLog(`[WhatsApp-Pi] Failed to refresh group metadata for ${jid}: ${error instanceof Error ? error.message : String(error)}`);
            }
            return undefined;
        }
    }

    /** Fetch all groups the account participates in and sync names + metadata cache. */
    public async refreshGroupSubjects(): Promise<void> {
        const socket = this.getActiveSocket();
        if (!socket) return;
        try {
            const groups = await socket.groupFetchAllParticipating();
            const values = Object.values(groups ?? {}) as BaileysGroupMetadata[];
            for (const group of values) {
                this.applyGroupMetadata(group);
            }
            if (this.verboseMode) {
                fileLog(`[WhatsApp-Pi] Synced ${values.length} group names from WhatsApp`);
            }
        } catch (error) {
            if (this.verboseMode) {
                fileLog(`[WhatsApp-Pi] Failed to sync group names: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
    }

    /** Fetch fresh metadata for one group (used when allowing a group from the UI). */
    public async fetchGroupSubject(jid: string): Promise<string | undefined> {
        return this.refreshGroupMetadata(jid);
    }

    /** Real WhatsApp group name (subject) when known. */
    public getGroupSubject(jid: string): string | undefined {
        return this.groupSubjects.get(jid);
    }

    /** Record an outgoing message so Baileys can resend it on retry requests. */
    public recordSentMessage(remoteJid: string, messageId: string | undefined, content: unknown) {
        if (!messageId) return;
        this.recentSentMessages.set(`${remoteJid}|${messageId}`, content);
        // Keep the store bounded — retries only concern recent messages.
        if (this.recentSentMessages.size > 200) {
            const firstKey = this.recentSentMessages.keys().next().value;
            if (firstKey !== undefined) this.recentSentMessages.delete(firstKey);
        }
    }

    /** True when this message was sent by this extension itself (echo skip). */
    public wasSentByExtension(remoteJid: string | undefined, messageId: string | undefined): boolean {
        if (!messageId) return false;
        if (this.extensionSentIds.has(messageId)) return true;
        return remoteJid !== undefined && this.extensionSentIds.has(`${remoteJid}|${messageId}`);
    }

    private rememberExtensionSent(remoteJid: string, messageId: string | undefined) {
        if (!messageId) return;
        this.extensionSentIds.add(messageId);
        this.extensionSentIds.add(`${remoteJid}|${messageId}`);
        // Bounded: echoes only arrive within seconds of the send.
        if (this.extensionSentIds.size > 400) {
            const it = this.extensionSentIds.values();
            for (let i = 0; i < 200; i++) {
                const v = it.next().value;
                if (v === undefined) break;
                this.extensionSentIds.delete(v);
            }
        }
    }

    private async createSocket(): Promise<WhatsAppSocketLike> {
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
            const usable = this.isSocketUsable();
            fileLog(`[WhatsApp-Pi] start(): existing socket detected (${this.describeSocketHealth()}) → ${usable ? 'reusing' : 'replacing'}`);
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

    private async handleConnectionUpdate(update: ConnectionUpdateEvent, options: WhatsAppStartOptions) {
        const { connection, lastDisconnect, qr } = update;
        const allowPairingOnAuthFailure = options.allowPairingOnAuthFailure ?? true;

        if (qr) {
            await this.handlePairingQr(qr);
        }

        if (connection === 'close') {
            await this.handleConnectionClosed(lastDisconnect, allowPairingOnAuthFailure, options);
            return;
        }

        if (connection === 'open') {
            await this.handleConnectionOpen();
        }
    }

    private async handlePairingQr(qr: string) {
        await this.sessionManager.setStatus('pairing');
        this.onQRCode?.(qr);
        this.onStatusUpdate?.(t('service.whatsapp.typeToConnect'));
        this.qrWasShown = true;
    }

    private writeConnectionLock() {
        try {
            writeFileSync(createStoragePaths().root + '/connection.lock', JSON.stringify({ pid: process.pid, ts: Date.now() }));
        } catch (error) {
            // A missing lock lets a second instance grab the connection.
            this.logSwallowed('write-connection-lock', error);
        }
    }

    removeConnectionLockIfOurs() {
        try {
            const lockPath = createStoragePaths().root + '/connection.lock';
            const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: number };
            if (lock.pid === process.pid) unlinkSync(lockPath);
        } catch (error) {
            // Usually "no lock file", which is fine; anything else is not.
            this.logSwallowed('remove-connection-lock', error);
        }
    }

    /**
     * Release the extension runtime without tearing the WhatsApp connection
     * down. Used when pi replaces or reloads the session (reason !== 'quit'):
     * the socket is parked on globalThis so the next runtime can adopt it
     * instead of reconnecting (and dropping) a healthy link.
     */
    detachRuntimeOnly() {
        if (!this.socket) return;
        // The socket's Baileys listeners already captured this runtime's
        // callbacks. Those callbacks close over the extension ctx, which pi
        // invalidates the moment the session is replaced ('reload'): calling
        // ctx.ui.setStatus() from a parked socket throws
        // "This extension ctx is stale after session replacement or reload".
        // So re-wrap the callbacks to the state only — never to the old ctx —
        // and let the adopting runtime install its own.
        (globalThis as Record<string, unknown>).__whatsappPiDetachedSocket = {
            socket: this.socket,
            everConnected: this.everConnected,
            reconnectAttempts: this.reconnectAttempts,
            // Deliberately NOT carried over: they are bound to the old ctx.
            pendingStatus: this.sessionManager.getStatus(),
            storageRoot: createStoragePaths().root,
        };
        this.onStatusUpdate = undefined;
        this.onQRCode = undefined;
        this.onIncomingMessageRecorded = undefined;
        this.restoreBaileysConsoleFilter?.();
        this.restoreBaileysConsoleFilter = undefined;
        this.clearReconnectTimeout();
        this.socket = undefined;
        this.isReconnecting = false;
    }

    /** Adopt a socket parked by detachRuntimeOnly() in a previous runtime. */
    adoptDetachedSocket(): boolean {
        const parked = (globalThis as Record<string, any>).__whatsappPiDetachedSocket;
        if (!parked?.socket) return false;
        if (parked.storageRoot !== createStoragePaths().root) return false;
        // A parked socket may have died while no runtime was watching it: only
        // adopt a live one, otherwise bury it and let a fresh connect happen.
        this.socket = parked.socket;
        if (!this.isSocketUsable()) {
            this.socket = undefined;
            (globalThis as Record<string, unknown>).__whatsappPiDetachedSocket = undefined;
            fileLog('[WhatsApp-Pi] Detached socket is dead — discarded instead of adopted');
            try {
                parked.socket.end?.(undefined);
            } catch (error) {
                this.logSwallowed('discard-dead-detached-socket', error);
            }
            return false;
        }
        this.everConnected = Boolean(parked.everConnected);
        this.reconnectAttempts = parked.reconnectAttempts ?? 0;
        // The Baileys listeners still reference the OLD runtime's callbacks.
        // Re-bind them to this runtime so no stale ctx is ever called.
        this.rebindSocketListeners();
        (globalThis as Record<string, unknown>).__whatsappPiDetachedSocket = undefined;
        return true;
    }

    /**
     * Point the adopted socket's listeners at this runtime's callbacks.
     *
     * Baileys handlers were registered by the previous runtime and close over
     * its callbacks, which in turn close over a revoked ctx. Replacing them
     * with this runtime's handlers is what keeps ctx calls safe after a reload.
     */
    private rebindSocketListeners(): void {
        const socket = this.socket;
        if (!socket) return;
        socket.ev.removeAllListeners('messages.upsert');
        socket.ev.on('messages.upsert', (event: any) => {
            this.handleIncomingMessages(event);
        });
        socket.ev.removeAllListeners('connection.update');
        socket.ev.on('connection.update', (update: any) => {
            void this.handleConnectionUpdate(update, this.startOptions);
        });
    }

    private async handleConnectionOpen() {
        fileLog(t('service.whatsapp.connectionOpened'));

        this.everConnected = true;
        this.isReconnecting = false;
        this.reconnectAttempts = 0;
        this.clearReconnectTimeout();
        this.clearHandshakeTimeout();
        await this.saveCreds?.();
        await this.sessionManager.markAuthStateAvailable();
        await this.sessionManager.setStatus('connected');
        this.writeConnectionLock();
        this.onStatusUpdate?.(t('service.whatsapp.connected'));
        this.startWatchdog(this.startOptions);

        // Sync real group names (subjects) right after connecting so display
        // never falls back to stale/incorrect local aliases.
        void this.refreshGroupSubjects();

        if (this.qrWasShown) {
            this.qrWasShown = false;
            fileLog(t('service.whatsapp.qrConnected'));
            fileLog(t('service.whatsapp.qrWelcomeMessage'));
            void this.sendQrWelcome();
        }
    }

    private async sendQrWelcome(): Promise<void> {
        const rawId = this.socket?.user?.id;
        if (!rawId) return;
        const selfJid = this.normalizeJidForComparison(rawId);
        await this.sessionManager.setOperatorJid(selfJid);
        // Send the operator welcome reminder only once per install — it was
        // re-spamming on every QR reconnect.
        if (this.sessionManager.hasSentQrWelcome()) return;
        try {
            await this.socket?.sendMessage(selfJid, { text: t('service.whatsapp.qrWelcomeMessage') });
            await this.sessionManager.markQrWelcomeSent();
        } catch (error) {
            // Welcome send failure must not abort the session, but it is the
            // first proof that an outgoing path is broken.
            this.logSwallowed('qr-welcome-send', error);
        }
    }

    public getOperatorJid(): string {
        return this.sessionManager.getOperatorJid();
    }

    private isBadMacError(errorMessage: string): boolean {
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
    private isAuthRejected(statusCode: number | undefined, errorMessage: string): boolean {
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

    private async handleConnectionClosed(
        lastDisconnect: LastDisconnectLike | undefined,
        allowPairingOnAuthFailure: boolean,
        options: WhatsAppStartOptions
    ) {
        const statusCode = this.getDisconnectStatusCode(lastDisconnect?.error);
        const errorMessage = this.getErrorMessage(lastDisconnect?.error);
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        const isBadMac = this.isBadMacError(errorMessage);
        const isAuthRejected = this.isAuthRejected(statusCode, errorMessage);
        const shouldTreatAsLoggedOut = isBadMac || isAuthRejected;

        if (this.intentionalStop) {
            return;
        }

        // Connection lifecycle is always journaled: a silent close is exactly
        // how a 9-hour dead socket went unnoticed (diagnostics were verbose-only).
        fileLog(t('service.whatsapp.connectionClosed', { statusCode: statusCode ?? 'unknown', shouldReconnect: String(shouldReconnect) })
            + ` (reason: ${errorMessage || 'none'})`);

        if (shouldTreatAsLoggedOut) {
            fileLog(t('service.whatsapp.sessionRejected', { statusCode: statusCode ?? 'unknown' }));
            if (isBadMac) {
				fileLog(t('service.whatsapp.badMacDetected'));
                fileLog(t('service.whatsapp.runClearAuth'));
                this.onStatusUpdate?.(t('service.whatsapp.sessionErrorBadMac'));
            } else if (isAuthRejected && allowPairingOnAuthFailure) {
                this.onStatusUpdate?.('| WhatsApp: Session Preserved (Reconnect Failed)');
            }
            this.cleanupSocket();
            this.isReconnecting = false;
            this.reconnectAttempts = 0;
            await this.sessionManager.setStatus('disconnected');
            if (!isBadMac) {
                this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
            }
            return;
        }

        if (statusCode === DisconnectReason.connectionReplaced) {
            fileLog(t('service.whatsapp.connectionReplaced'));
            this.cleanupSocket();
            this.isReconnecting = false;
            this.reconnectAttempts = 0;
            await this.sessionManager.setStatus('disconnected');
            this.onStatusUpdate?.(t('service.whatsapp.conflict'));
            return;
        }

        if (shouldReconnect && !this.isReconnecting) {
            await this.saveCreds?.();
            this.cleanupSocket();
            if (statusCode !== undefined) {
                fileLog(`[WhatsApp-Pi] Transient disconnect [${statusCode}] — retrying with backoff`);
            }
            this.scheduleReconnect(options);
        } else if (!shouldReconnect) {
            this.reconnectAttempts = 0;
            await this.sessionManager.setStatus('logged-out');
            this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
        }
    }

    private extractText(message: IncomingMessageContent | undefined): string {
        const direct = message?.conversation || message?.extendedTextMessage?.text;
        if (direct) return direct;
        // Non-text kinds (location, media...) still deserve a useful preview in
        // the recents store: the resolver renders them with their details
        // (e.g. location coordinates + maps link).
        const resolution = extractIncomingText(message as any);
        if (resolution?.kind === 'unsupported') {
            // Never swallow the payload: an unreadable message must stay
            // diagnosable from the log (type name + raw content).
            const raw = JSON.stringify(message ?? null).slice(0, 1500);
            fileLog(`[DEBUG] Unsupported message content: type=${resolution.typeName} keys=${resolution.keys.join(',') || '-'} raw=${raw}`);
        }
        return resolution?.text ?? '';
    }

    private isPiGeneratedMessage(text: string): boolean {
        const signature = this.sessionManager.getAgentSignature();
        if (!signature) return false;
        return text.endsWith(signature);
    }

    private getIncomingTimestamp(timestamp: number | string | undefined): number {
        if (typeof timestamp === 'number') {
            return timestamp;
        }

        if (typeof timestamp === 'string') {
            const parsed = Number(timestamp);
            return Number.isFinite(parsed) ? parsed : Date.now();
        }

        return Date.now();
    }

    private async recordIncomingMessage(message: IncomingMessageLike, remoteJid: string, text: string) {
        // A reaction carries the emoji and the id of the message it points to.
        // Both are kept apart from the text: the preview strips pictographs, so
        // the emoji would otherwise be lost, and the target was never stored.
        const reaction = message.message?.reactionMessage;
        void Promise.resolve(this.onIncomingMessageRecorded?.({
            id: message.key.id ?? remoteJid,
            remoteJid,
            pushName: message.pushName || undefined,
            text,
            timestamp: this.getIncomingTimestamp(message.messageTimestamp),
            fromMe: message.key.fromMe === true,
            reactionEmoji: reaction ? reaction.text : undefined,
            reactionTargetId: reaction?.key?.id,
            reactionTargetSender: reaction?.key?.remoteJid
        })).catch(error => {
            if (this.verboseMode) {
                fileLog(t('service.whatsapp.failedRecordRecentMessage') + ' ' + error);
            }
        });
    }

    /**
     * True when this delivery is a repeat of one already handled.
     *
     * The signature deliberately excludes the message ID *and* the media
     * descriptors. WhatsApp delivers one photo twice: once as a downscaled
     * copy and once at full resolution (e.g. 1600x624 / 80 KB and
     * 4000x1560 / 356 KB for the same shot), under two different IDs but with
     * an identical timestamp and caption. Including either field would let the
     * duplicate straight through, which is exactly what started two turns per
     * photo. Chat + direction + author + timestamp + text is the coordinate
     * set that stays identical across both deliveries.
     */
    private deliverySignature(
        message: IncomingMessageLike,
        remoteJid: string,
        text: string,
    ): string {
        // Prune on every call so the map stays bounded on a long-lived socket.
        const now = Date.now();
        for (const [key, at] of this.recentDeliveries) {
            if (now - at.seenAt > WhatsAppService.DELIVERY_DEDUPE_TTL_MS) {
                this.recentDeliveries.delete(key);
            }
        }

        // The two deliveries of one own media message can differ in the
        // participant/LID field and are stamped a second or two apart, so
        // neither is part of the key; timestamps are compared with a tolerance.
        const author = message.key.fromMe
            ? ''
            : message.key.participant ?? message.key.remoteJid ?? '';
        return [
            remoteJid,
            String(message.key.fromMe),
            author,
            text,
        ].join('|');
    }

    /** Message timestamp in seconds, or NaN when the payload carries none. */
    private deliveryTimestamp(message: IncomingMessageLike): number {
        const numeric = Number(message.messageTimestamp);
        return Number.isFinite(numeric) ? numeric : Number.NaN;
    }

    /**
     * Check only — never marks the signature.
     *
     * Marking has to wait until the message is actually dispatched: a delivery
     * that is rejected by the allow list must not poison the cache, otherwise
     * a legitimate re-send of the same text would be dropped later.
     */
    private isDuplicateDelivery(
        message: IncomingMessageLike,
        remoteJid: string,
        text: string,
    ): boolean {
        const previous = this.recentDeliveries.get(
            this.deliverySignature(message, remoteJid, text),
        );
        if (!previous) return false;
        const timestamp = this.deliveryTimestamp(message);
        if (!Number.isFinite(timestamp) || !Number.isFinite(previous.timestamp)) return true;
        return Math.abs(timestamp - previous.timestamp) <= WhatsAppService.DELIVERY_TIMESTAMP_TOLERANCE_S;
    }

    private rememberDelivery(
        message: IncomingMessageLike,
        remoteJid: string,
        text: string,
    ): void {
        this.recentDeliveries.set(
            this.deliverySignature(message, remoteJid, text),
            { timestamp: this.deliveryTimestamp(message), seenAt: Date.now() },
        );
    }

    public async handleIncomingMessages(payload: MessagesUpsertEvent) {
        fileLog(`[DEBUG] handleIncomingMessages called, status=${this.sessionManager.getStatus()}`);
        if (this.sessionManager.getStatus() !== 'connected') return;

        const message = payload.messages?.[0];
        if (!message || !message.key.remoteJid) {
            fileLog(`[DEBUG] No message or remoteJid`);
            return;
        }

        const remoteJid = message.key.remoteJid;
        fileLog(`[DEBUG] Message from remoteJid=${remoteJid}, fromMe=${message.key.fromMe}`);

        // Skip messages sent by the operator to OTHER contacts.
        // Allow fromMe when remoteJid is in allowList or updateList (linked devices / LID).
        if (message.key.fromMe) {
            const isGroup = remoteJid.endsWith('@g.us');
            const isAllowed = isGroup
                ? this.sessionManager.isConversationAllowed(remoteJid)
                : this.sessionManager.isConversationAllowed(
                      this.normalizeContactNumber(remoteJid.split('@')[0])
                  );
            const isUpdateTarget = await this.sessionManager.isAllowedUpdateTarget(remoteJid);
            fileLog(`[DEBUG] fromMe: remoteJid=${remoteJid}, isGroup=${isGroup}, isAllowed=${isAllowed}, isUpdateTarget=${isUpdateTarget}`);
            if (!isAllowed && !isUpdateTarget) return;
        }

        // Echo of a message sent by THIS extension: it was already recorded as
        // outgoing when sent. Re-ingesting it as incoming duplicated every
        // outgoing message in the recents list and made it look like the
        // contact was replying to himself.
        if (message.key.fromMe && this.wasSentByExtension(remoteJid, message.key.id)) {
            fileLog(`[DEBUG] Skipped: echo of an extension-sent message`);
            return;
        }

        const text = this.extractText(message.message);

        // Baileys re-delivers the same message under a different ID (live
        // 'notify' copy plus a replayed 'append' copy). Both used to reach
        // onMessage, so one photo produced two assistant turns.
        if (this.isDuplicateDelivery(message, remoteJid, text)) {
            fileLog(`[DEBUG] Skipped: duplicate delivery (type=${payload.type ?? 'unknown'}, id=${message.key.id ?? '?'})`);
            return;
        }

        if (this.isPiGeneratedMessage(text)) {
            fileLog(`[DEBUG] Skipped: isPiGeneratedMessage`);
            return;
        }
        const isGroup = remoteJid.endsWith('@g.us');

        if (this.boundGroupJid) {
            // Group-only mode narrows the source before allow-list checks run.
            if (remoteJid !== this.boundGroupJid) return;
        }

        // Eagerly cache group metadata on incoming messages so it's
        // available for sender-key encryption when we reply
        if (isGroup) {
            void this.prepareGroupSession(remoteJid);
        }

        const senderJid = isGroup
            ? remoteJid
            : this.normalizeContactNumber(remoteJid.split('@')[0]);
        fileLog(`[DEBUG] senderJid=${senderJid}, isGroup=${isGroup}`);
        void this.recordIncomingMessage(message, remoteJid, text);

        const pushName = message.pushName || undefined;

        if (this.boundGroupJid) {
            if (!this.sessionManager.isConversationAllowed(this.boundGroupJid)) {
                fileLog(`[DEBUG] Group not allowed: ${this.boundGroupJid}`);
                await this.sessionManager.trackIgnoredNumber(this.boundGroupJid, pushName);
                return;
            }

            this.lastRemoteJid = remoteJid;
            fileLog(`[DEBUG] Calling onMessage (group mode)`);
            this.rememberDelivery(message, remoteJid, text);
            this.onMessage?.(payload);
            return;
        }

        if (!this.sessionManager.isConversationAllowed(senderJid)) {
            fileLog(`[DEBUG] NOT allowed: ${senderJid}`);
            await this.sessionManager.trackIgnoredNumber(senderJid, pushName);
            return;
        }

        fileLog(`[DEBUG] Calling onMessage (direct mode), senderJid=${senderJid}`);
        this.lastRemoteJid = remoteJid;
        this.rememberDelivery(message, remoteJid, text);
        this.onMessage?.(payload);
    }

    setQRCodeCallback(callback: (qr: string) => void) {
        this.onQRCode = callback;
    }

    setMessageCallback(callback: (m: MessagesUpsertEvent) => void) {
        this.onMessage = callback;
    }

    setStatusCallback(callback: (status: string) => void) {
        this.onStatusUpdate = callback;
    }

    public getLastRemoteJid(): string | null {
        return this.lastRemoteJid;
    }

    private getActiveSocket(): WhatsAppSocketLike | null {
        if (!this.socket || this.getStatus() !== 'connected') {
            return null;
        }

        return this.socket;
    }

    /**
     * Pre-loads group metadata into the cache for Baileys' cachedGroupMetadata.
     * This ensures Baileys can resolve group participants for Signal
     * sender-key encryption, preventing "No sessions" errors.
     */
    public async prepareGroupSession(jid: string, forceRefresh = false): Promise<void> {
        if (!jid.endsWith('@g.us')) return;
        const now = Date.now();
        const cached = this.groupMetadataCache.get(jid);
        // Refresh if not cached, stale (>5 min), or forced
        if (cached && !forceRefresh && (now - cached.timestamp) < 5 * 60 * 1000) {
            fileLog(`Group metadata cache HIT for ${jid} (${cached.data.participants?.length ?? 0} participants, age ${Math.round((now - cached.timestamp) / 1000)}s)`);
            return;
        }
        const socket = this.getActiveSocket();
        if (!socket) return;
        try {
            fileLog(`Fetching group metadata for ${jid}...`);
            const metadata = await socket.groupMetadata(jid);
            this.groupMetadataCache.set(jid, { data: metadata, timestamp: now });
            const participantJids = metadata.participants?.map((p: any) => p.id || p.jid).filter(Boolean) ?? [];
            fileLog(`Cached group metadata for ${jid} (${participantJids.length} participants: ${participantJids.join(', ')})`)
        } catch (error) {
            fileLog(`FAILED to fetch group metadata for ${jid}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    async sendMessage(jid: string, text: string) {
        const recipientJid = this.resolveOutboundRecipientJid(jid);
        const isGroup = SessionManager.isGroupJid(recipientJid);
        fileLog(`[sendMessage] jid=${jid} → recipientJid=${recipientJid}, isGroup=${isGroup}, status=${this.getStatus()}`);

        await this.sendPresence(recipientJid, 'composing');

        const result = await this.messageSender.send({
            recipientJid,
            text: text,
            options: {
                useCachedGroupMetadata: false
            }
        });

        fileLog(`[sendMessage] Result: success=${result.success}, error=${result.error}, attempts=${result.attempts}`);
        await this.sendPresence(recipientJid, 'paused');

        if (result.success) {
            this.rememberExtensionSent(recipientJid, result.messageId);
        } else {
            fileLog(t('service.whatsapp.failedSendMessage', { jid: recipientJid, error: result.error ?? t('message.sender.unknownError') }));
        }

        return result;
    }

    async sendMenuMessage(jid: string, text: string) {
        const normalizedJid = this.resolveOutboundRecipientJid(jid);
        const socket = this.getActiveSocket();

        if (!socket) {
            return {
                success: false,
                error: t('service.whatsapp.notConnected'),
                attempts: 0
            };
        }

const messageOptions: any = { text };

        try {
            await this.sendPresence(normalizedJid, 'composing');
            const response = await socket.sendMessage(normalizedJid, messageOptions);
            await this.sendPresence(normalizedJid, 'paused');
            this.recordSentMessage(normalizedJid, response?.key?.id, messageOptions);

            return {
                success: true,
                messageId: response?.key?.id,
                attempts: 1
            };
        } catch (error: unknown) {
            await this.sendPresence(normalizedJid, 'paused');
            fileLog(t('service.whatsapp.failedSendMenuMessage', { jid: normalizedJid }) + ' ' + error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
                attempts: 1
            };
        }
    }

    async sendPresence(jid: string, presence: 'composing' | 'recording' | 'paused') {
        const socket = this.getActiveSocket();
        if (!socket) return;
        try {
            await socket.sendPresenceUpdate(presence, jid);
        } catch (error) {
            if (this.verboseMode) {
                fileLog(t('service.whatsapp.failedPresenceUpdate', { jid }) + ' ' + error);
            }
        }
    }

    async markRead(jid: string, messageId: string, fromMe: boolean = false) {
        const socket = this.getActiveSocket();
        if (!socket) return;
        try {
            await socket.readMessages([{ remoteJid: jid, id: messageId, fromMe }]);
        } catch (error) {
            if (this.verboseMode) {
                fileLog(t('service.whatsapp.failedMarkRead') + ' ' + error);
            }
        }
    }

    async logout() {
        this.intentionalStop = true;
        // Try to logout via socket, but don't fail if socket is already closed
        try {
            await this.socket?.logout();
        } catch (error) {
            fileLog(`[WhatsApp-Pi] logout socket call failed (likely already disconnected): ${error}`);
        }
        // Always delete auth state so user can re-pair with QR
        try {
            await this.sessionManager.deleteAuthState();
        } catch (error) {
            fileLog(`[WhatsApp-Pi] deleteAuthState failed: ${error}`);
        }
    }

    async stop() {
        this.removeConnectionLockIfOurs();
        this.intentionalStop = true;
        try {
            await this.saveCreds?.();
        } catch (error) {
            // Losing creds on shutdown forces a re-pair later: always visible.
            fileLog(t('service.whatsapp.failedPersistAuthState') + ' ' + error);
        }

        this.cleanupSocket();
        this.clearHandshakeTimeout();
        this.isReconnecting = false;
        // A spectator session (started while another pi holds the WhatsApp
        // connection) never owned the socket: its shutdown must not write
        // 'disconnected' over the owner's live 'connected' status.
        if (this.everConnected) {
            await this.sessionManager.setStatus('disconnected');
        }
        this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
    }

    /**
     * Send a media message (image, video, document) to a JID.
     */
    public async sendMediaMessage(
        recipientJid: string,
        mediaPath: string,
        type: 'image' | 'video' | 'document',
        caption?: string
    ): Promise<MessageResult> {
        const result = await this.messageSender.sendMedia(recipientJid, mediaPath, type, caption);
        if (result.success) {
            this.rememberExtensionSent(recipientJid, result.messageId);
        }
        return result;
    }

    /**
     * Add participants to a WhatsApp group.
     */
    public async addGroupParticipants(
        groupJid: string,
        participantJids: string[]
    ): Promise<{ success: boolean; error?: string }> {
        return this.messageSender.addGroupParticipants(groupJid, participantJids);
    }

    /**
     * Remove participants from a WhatsApp group.
     */
    public async removeGroupParticipants(
        groupJid: string,
        participantJids: string[]
    ): Promise<{ success: boolean; error?: string }> {
        return this.messageSender.removeGroupParticipants(groupJid, participantJids);
    }
}
