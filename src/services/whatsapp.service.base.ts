import { IncomingMessage, SessionStatus } from '../models/whatsapp.types.js';
import { WhatsAppPiLogger } from './bamer-whatsapp-pi.logger.js';
import { ContactsService } from './contacts.service.js';
import type { MessageSender } from './message.sender.js';
import { SessionManager } from './session.manager.js';
import { createStoragePaths } from './storage-path.js';
import { DeliveryDedupe } from './whatsapp.delivery-dedupe.js';
import type {
    BaileysGroupMetadata,
    MessagesUpsertEvent,
    WhatsAppSocketLike,
    WhatsAppStartOptions
} from './whatsapp.service.types.js';
import { fileLog } from './whatsapp.service.types.js';

export abstract class WhatsAppServiceBase {
    protected logger?: WhatsAppPiLogger;
    protected static readonly INITIAL_RECONNECT_DELAY_MS = 5_000;
    protected static readonly MAX_RECONNECT_DELAY_MS = 120_000;
    /** How long a socket may stay 'connecting' before we declare it dead. */
    protected static readonly HANDSHAKE_TIMEOUT_MS = 20_000;
    /** How often a live connection is checked for a silently dead transport. */
    protected static readonly WATCHDOG_INTERVAL_MS = 30_000;

    protected socket?: WhatsAppSocketLike;
    protected sessionManager: SessionManager;
    protected messageSender!: MessageSender;
    protected isReconnecting = false;
    /** Options of the current start() call, needed when re-binding adopted listeners. */
    protected startOptions: WhatsAppStartOptions = {};
    protected reconnectAttempts = 0;
    protected verboseMode = false;
    protected onIncomingMessageRecorded?: (message: IncomingMessage) => void | Promise<void>;
    protected saveCreds?: () => Promise<void>;
    protected restoreBaileysConsoleFilter?: () => void;
    protected reconnectTimeout?: ReturnType<typeof setTimeout>;
    /** Guard for a socket that never reaches 'open' after start(). */
    protected handshakeTimeout?: ReturnType<typeof setTimeout>;
    /** Timestamp of the current start() attempt, for diagnostics. */
    protected lastStartAt?: number;
    /** Periodic transport liveness check while the service believes it is connected. */
    protected watchdogInterval?: ReturnType<typeof setInterval>;
    /** Consecutive watchdog failures, for diagnostics. */
    protected watchdogStrikes = 0;
    protected intentionalStop = false;
    protected onQRCode?: (qr: string) => void;
    protected onMessage?: (m: MessagesUpsertEvent) => void;
    protected onStatusUpdate?: (status: string) => void;
    protected lastRemoteJid: string | null = null;
    protected qrWasShown = false;
    /** True once THIS session reached connection 'open' at least once —
     *  i.e. this session has owned the WhatsApp connection. Spectator
     *  sessions stay false and never write the shared status on shutdown. */
    protected everConnected = false;
    protected boundGroupJid: string | null = null;
    protected groupMetadataCache: Map<string, { data: { id: string; subject: string; participants: Array<{ id: string }> }; timestamp: number }> = new Map();
    /** Real WhatsApp group names (subject) learned from groupMetadata / group events. */
    protected groupSubjects: Map<string, string> = new Map();
    /** Outgoing message content store used by Baileys' getMessage callback (retry/resend). */
    protected recentSentMessages: Map<string, unknown> = new Map();
    // Message IDs sent by THIS extension (tools/cron) — used to skip the
    // outgoing echo in the message handler so it never triggers a turn.
    protected extensionSentIds: Set<string> = new Set();
    /** Retry-counter cache for failed message decryption (Baileys CacheStore contract). */
    protected msgRetryCounterCache: Map<string, unknown> = new Map();
    /** Placeholder-resend cache for undecryptable messages (Baileys CacheStore contract). */
    protected placeholderResendCache: Map<string, unknown> = new Map();
    /**
     * Delivery signatures already handled, with their timestamp.
     *
     * Baileys can deliver one message several times under different IDs (live
     * 'notify' plus a replayed 'append' copy). Dedupe on the ID was blind to
     * that, so the same photo triggered duplicate assistant turns.
     */
    protected recentDeliveries: Map<string, { timestamp: number; seenAt: number }> = new Map();
    protected static readonly DELIVERY_DEDUPE_TTL_MS = 120_000;
    /** The two copies of one media message can be stamped a second or two apart. */
    protected static readonly DELIVERY_TIMESTAMP_TOLERANCE_S = 10;
    protected contactsService: ContactsService;
    protected dedupe = new DeliveryDedupe();

    constructor(sessionManager: SessionManager) {
        this.sessionManager = sessionManager;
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

    protected normalizeContactNumber(value: string): string {
        if (value.startsWith('+')) {
            return value;
        }

        if (/^\d+$/.test(value)) {
            return `+${value}`;
        }

        return value;
    }

    protected normalizeRecipientJid(jid: string): string {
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

    protected normalizeJidForComparison(jid: string): string {
        const [localPart, domain = ''] = jid.split('@');
        const normalizedLocal = localPart.split(':')[0];
        return domain ? `${normalizedLocal}@${domain}` : normalizedLocal;
    }

    /**
     * Log an error that the code deliberately swallows.
     *
     * These catches keep the service resilient, but when one of them fires the
     * log used to stay silent — which is exactly how a socket died unnoticed
     * for hours. Never silent again: prefix makes them greppable.
     */
    protected logSwallowed(scope: string, error: unknown): void {
        const detail = error instanceof Error
            ? `${error.name}: ${error.message}`
            : String(error);
        fileLog(`[WhatsApp-Pi] [swallowed:${scope}] ${detail}`);
    }

    protected getActiveSocket(): WhatsAppSocketLike | null {
        if (!this.socket || this.getStatus() !== 'connected') {
            return null;
        }

        return this.socket;
    }

    // --- Cross-layer hooks: every one is implemented by a subclass in the
    // chain (events/groups/incoming), so they are declared abstract here. ---

    protected abstract registerSocketListeners(
        socket: WhatsAppSocketLike,
        options: WhatsAppStartOptions,
        saveCreds: () => Promise<void>
    ): Promise<void>;

    protected abstract refreshGroupSubjects(): Promise<void>;

    protected abstract applyGroupMetadata(metadata: BaileysGroupMetadata): void;

    protected abstract handleGroupUpdates(updates: Partial<BaileysGroupMetadata>[]): Promise<void>;

    protected abstract refreshGroupMetadata(jid: string): Promise<string | undefined>;

    public abstract handleIncomingMessages(payload: MessagesUpsertEvent): Promise<void>;
}
