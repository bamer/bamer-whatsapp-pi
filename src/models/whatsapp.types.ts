export type SessionStatus = 'logged-out' | 'pairing' | 'connected' | 'disconnected';

export interface WhatsAppSession {
    id: string;
    status: SessionStatus;
    credentialsPath: string;
}

export interface AllowList {
    numbers: string[];
}

export interface IncomingMessage {
    id: string;
    remoteJid: string;
    pushName?: string;
    text?: string;
    timestamp: number;
    /** True when the message was sent by our own account (phone or extension). */
    fromMe?: boolean;
    /** Emoji of a reaction message (kept apart: the preview strips pictographs). */
    reactionEmoji?: string;
    /** Id of the message the reaction points to. */
    reactionTargetId?: string;
    /** Chat (remoteJid) of the message the reaction points to. */
    reactionTargetSender?: string;
}

export interface MessageRequest {
    recipientJid: string;
    text: string;
    options?: {
        maxRetries?: number;
        priority?: 'high' | 'normal';
        useCachedGroupMetadata?: boolean;
    };
}

export interface MessageResult {
    success: boolean;
    messageId?: string;
    error?: string;
    attempts: number;
}

export class WhatsAppError extends Error {
    constructor(public code: string, message: string) {
        super(message);
        this.name = 'WhatsAppError';
    }
}

export function validatePhoneNumber(number: string): boolean {
    return /^\+[1-9]\d{1,14}$/.test(number);
}

export interface DocumentMetadata {
    filename: string;
    mimetype: string;
    size: number;
    savedPath: string;
    timestamp: number;
}

export type MessageDirection = 'incoming' | 'outgoing';

export interface RecentConversationMessage {
    messageId: string;
    senderNumber: string;
    text: string;
    direction: MessageDirection;
    timestamp: number;
    /** Emoji of a reaction message, kept apart from `text` (the preview strips pictographs). */
    reactionEmoji?: string;
    /** Id of the message the reaction points to. */
    reactionTargetId?: string;
    /** Chat (remoteJid) of the message the reaction points to. */
    reactionTargetSender?: string;
}

export interface RecentConversationSummary {
    senderNumber: string;
    senderName?: string;
    lastMessagePreview: string;
    lastMessageTime: number;
    lastMessageDirection: MessageDirection;
    messageCount: number;
    isAllowed: boolean;
}

export interface SelectedMessageContext {
    messageId: string;
    senderNumber: string;
    senderName?: string;
    text: string;
    direction: MessageDirection;
    timestamp: number;
}

export interface ReplyDraft {
    text: string;
    targetMessageId: string;
    targetConversation: string;
}

export interface ReplySendResult {
    success: boolean;
    messageId?: string;
    error?: string;
    attempts: number;
}

export interface RecentsStore {
    conversations: RecentConversationSummary[];
    messagesBySender: Record<string, RecentConversationMessage[]>;
    updatedAt: number;
}
