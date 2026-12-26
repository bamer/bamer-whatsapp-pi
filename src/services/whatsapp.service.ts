import { MessageResult } from '../models/whatsapp.types.js';
import { t } from '../i18n.js';
import { MessageSender } from './message.sender.js';
import { SessionManager } from './session.manager.js';
import { fileLog } from './whatsapp.service.types.js';
import { WhatsAppServiceIncoming } from './whatsapp.service.incoming.js';

export class WhatsAppService extends WhatsAppServiceIncoming {
    constructor(sessionManager: SessionManager) {
        super(sessionManager);
        this.messageSender = new MessageSender(this);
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

export type { WhatsAppStartOptions } from './whatsapp.service.types.js';
