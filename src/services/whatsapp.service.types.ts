import { logWith } from './log-sink.js';
export function fileLog(msg: string) {
    logWith('[WhatsApp-Pi] ', msg);
}

export interface WhatsAppStartOptions {
    allowPairingOnAuthFailure?: boolean;
}

export interface DisconnectPayload {
    error?: unknown;
}

export interface ConnectionUpdateEvent {
    connection?: 'close' | 'open' | string;
    lastDisconnect?: DisconnectPayload;
    qr?: string;
}

export interface IncomingMessageKey {
    id?: string;
    remoteJid?: string;
    fromMe?: boolean;
    participant?: string;
}

export interface IncomingMessageContextInfo {
    mentionedJid?: string[];
}

export interface IncomingMessageWithContext {
    contextInfo?: IncomingMessageContextInfo;
}

export interface IncomingMessageContent {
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

export interface IncomingMessageLike {
    key: IncomingMessageKey;
    message?: IncomingMessageContent;
    pushName?: string;
    messageTimestamp?: number | string;
}

export interface MessagesUpsertEvent {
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
export interface BaileysContact {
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
export interface BaileysGroupMetadata {
    id: string;
    subject?: string;
    participants?: Array<{ id: string; phoneNumber?: string }>;
}

export interface WhatsAppSocketLike {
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

export interface LastDisconnectLike {
    error?: unknown;
}

export interface BoomLikeError {
    output?: {
        statusCode?: number;
    };
    message?: string;
}
