import { t } from '../i18n.js';
import { extractIncomingText } from './incoming-message.resolver.js';
import type { IncomingMessageContent, IncomingMessageLike, MessagesUpsertEvent } from './whatsapp.service.types.js';
import { fileLog } from './whatsapp.service.types.js';
import { WhatsAppServiceGroups } from './whatsapp.service.groups.js';

export class WhatsAppServiceIncoming extends WhatsAppServiceGroups {
    protected extractText(message: IncomingMessageContent | undefined): string {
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

    protected isPiGeneratedMessage(text: string): boolean {
        const signature = this.sessionManager.getAgentSignature();
        if (!signature) return false;
        return text.endsWith(signature);
    }

    protected getIncomingTimestamp(timestamp: number | string | undefined): number {
        if (typeof timestamp === 'number') {
            return timestamp;
        }

        if (typeof timestamp === 'string') {
            const parsed = Number(timestamp);
            return Number.isFinite(parsed) ? parsed : Date.now();
        }

        return Date.now();
    }

    protected async recordIncomingMessage(message: IncomingMessageLike, remoteJid: string, text: string) {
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
        if (this.dedupe.isDuplicate(message, remoteJid, text)) {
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
            this.dedupe.remember(message, remoteJid, text);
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
        this.dedupe.remember(message, remoteJid, text);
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
}
