import { t } from '../i18n.js';
import { extractMessageContent } from 'baileys';
import {
    contentWrapperKeys,
    formatProtocolMessage,
    formatLocationText,
    getContentKeys,
    getTypeName,
    getWrapperCaption,
    resolveLocation,
    unwrapInnerContent,
    unwrapMessageContent
} from './incoming-message.helpers.js';

export interface IncomingLocation {
    latitude: number;
    longitude: number;
    name?: string;
    address?: string;
    isLive: boolean;
    /** Google Maps link with the coordinates. */
    mapsUrl: string;
}

export type IncomingResolution =
    | { kind: 'text'; text: string }
    | { kind: 'audio'; text: string; audioMessage: any }
    | { kind: 'image'; text: string; imageMessage: any }
    | { kind: 'video'; text: string; videoMessage: any }
    | { kind: 'document'; text: string; documentMessage: any }
    | { kind: 'sticker'; text: string; stickerMessage: any }
    | { kind: 'contact'; text: string }
    | { kind: 'poll'; text: string }
    | { kind: 'call'; text: string }
    | { kind: 'location'; text: string; location: IncomingLocation }
    | { kind: 'system'; text: string }
    | { kind: 'reaction'; text: string; reactionMessage: any }
    | { kind: 'unsupported'; text: string; typeName: string; keys: string[] };

export const extractIncomingText = (message: any): IncomingResolution => {
    const content = unwrapMessageContent(message);
    const { content: resolved, wrapperCaption } = unwrapInnerContent(content);
    const caption = wrapperCaption ?? getWrapperCaption(message) ?? getWrapperCaption(content);
    const typeName = getTypeName(resolved);
    const protocolMessage = resolved?.protocolMessage
        || (typeName === 'protocolMessage' ? resolved : undefined)
        || content?.protocolMessage;

    if (protocolMessage) {
        return { kind: 'system', text: formatProtocolMessage(protocolMessage) };
    }

    if (resolved?.conversation) {
        return { kind: 'text', text: resolved.conversation };
    }

    if (resolved?.extendedTextMessage?.text) {
        return { kind: 'text', text: resolved.extendedTextMessage.text };
    }

    const editedText = resolved?.editedMessage?.conversation
        || resolved?.editedMessage?.extendedTextMessage?.text;
    if (editedText) {
        return { kind: 'text', text: editedText };
    }

    if (resolved?.imageMessage) {
        return {
            kind: 'image',
            text: resolved.imageMessage.caption || t('incoming.media.image'),
            imageMessage: resolved.imageMessage
        };
    }

    if (resolved?.videoMessage) {
        return {
            kind: 'video',
            text: resolved.videoMessage.caption || t('incoming.media.video'),
            videoMessage: resolved.videoMessage
        };
    }

    if (resolved?.stickerMessage) {
        return {
            kind: 'sticker',
            text: t('incoming.media.sticker'),
            stickerMessage: resolved.stickerMessage
        };
    }

    if (resolved?.audioMessage) {
        return {
            kind: 'audio',
            text: t('incoming.media.audio'),
            audioMessage: resolved.audioMessage
        };
    }

    if (resolved?.documentMessage) {
        return {
            kind: 'document',
            text: resolved.documentMessage.caption || caption || t('incoming.media.document'),
            documentMessage: resolved.documentMessage
        };
    }

    if (resolved?.documentWithCaptionMessage) {
        const wrapper = resolved.documentWithCaptionMessage;
        return {
            kind: 'document',
            text: wrapper.caption || t('incoming.media.document'),
            documentMessage: wrapper.message ?? wrapper
        };
    }

    if (resolved?.contactMessage || resolved?.contactsArrayMessage) {
        return { kind: 'contact', text: t('incoming.media.contact') };
    }

    const location = resolveLocation(resolved?.locationMessage, false)
        ?? resolveLocation(resolved?.liveLocationMessage, true);
    if (location) {
        return { kind: 'location', text: location.text, location: location.loc };
    }

    if (resolved?.buttonsResponseMessage?.selectedDisplayText) {
        return { kind: 'text', text: resolved.buttonsResponseMessage.selectedDisplayText };
    }

    if (resolved?.listResponseMessage?.title) {
        return { kind: 'text', text: resolved.listResponseMessage.title };
    }

    if (resolved?.templateButtonReplyMessage?.selectedDisplayText) {
        return { kind: 'text', text: resolved.templateButtonReplyMessage.selectedDisplayText };
    }

    if (resolved?.interactiveResponseMessage) {
        const interactive = resolved.interactiveResponseMessage;
        const text = interactive?.body?.text
            || interactive?.nativeFlowResponseMessage?.paramsJson
            || interactive?.selectedDisplayText;
        return {
            kind: 'text',
            text: typeof text === 'string' && text.trim() ? text : t('incoming.media.interactive')
        };
    }

    // LID-mode encrypted reaction from another participant: WhatsApp does
    // not expose the emoji to linked devices, so display a generic label
    // instead of falling through to "Unsupported Message Type".
    if (resolved?.encReactionMessage || typeName === 'encReactionMessage') {
        return { kind: 'system', text: t('incoming.media.encReaction') };
    }

    if (resolved?.reactionMessage) {
        const emoji = resolved.reactionMessage.text;
        if (emoji) {
            return {
                kind: 'reaction',
                text: t('incoming.media.reaction', { emoji }),
                reactionMessage: resolved.reactionMessage
            };
        }
        return {
            kind: 'reaction',
            text: t('incoming.media.reactionRemoved'),
            reactionMessage: resolved.reactionMessage
        };
    }

    const poll = resolved?.pollCreationMessage
        || resolved?.pollCreationMessageV2
        || resolved?.pollCreationMessageV3;
    if (poll) {
        const name = poll.name || poll.options?.[0]?.name || '';
        const options = Array.isArray(poll.options) ? poll.options.length : 0;
        return { kind: 'poll', text: t('incoming.media.poll', { name, options }) };
    }

    if (resolved?.pollUpdateMessage) {
        return { kind: 'poll', text: t('incoming.media.pollUpdate') };
    }

    if (resolved?.callLogMessage) {
        const isVideo = Boolean(resolved.callLogMessage.isVideo);
        return {
            kind: 'call',
            text: isVideo ? t('incoming.media.videoCall') : t('incoming.media.voiceCall')
        };
    }

    if (resolved?.keepInChatMessage) {
        return { kind: 'system', text: t('incoming.media.keptInChat') };
    }

    if (resolved?.pinMessage) {
        return { kind: 'system', text: t('incoming.media.pinned') };
    }

    if (resolved?.paymentNotificationMessage) {
        return { kind: 'system', text: t('incoming.media.paymentNotification') };
    }

    if (resolved?.paymentInviteMessage) {
        return { kind: 'system', text: t('incoming.media.paymentInvite') };
    }

    if (resolved?.eventMessage) {
        return { kind: 'system', text: t('incoming.media.event') };
    }

    if (resolved?.newsletterMessage) {
        return { kind: 'system', text: t('incoming.media.newsletter') };
    }

    if (resolved?.placeholderMessage) {
        return { kind: 'system', text: t('incoming.media.placeholder') };
    }

    if (resolved?.messageStubType !== undefined) {
        return { kind: 'system', text: t('incoming.media.stub') };
    }

    if (resolved?.buttonsMessage || resolved?.templateMessage || resolved?.carouselMessage) {
        return { kind: 'system', text: t('incoming.media.interactive') };
    }

    if (resolved?.interactiveMessage) {
        return { kind: 'system', text: t('incoming.media.interactive') };
    }

    if (resolved?.smbServerNotificationMessage || resolved?.serverErrorMessage) {
        return { kind: 'system', text: t('incoming.media.stub') };
    }

    // Signal group-key distribution is protocol metadata, not an unsupported chat message.
    // Keep it after all real content handlers: a packet may carry both a key and media.
    if (resolved?.senderKeyDistributionMessage) {
        return { kind: 'system', text: t('incoming.protocol.senderKeyDistribution') };
    }

    const keys = getContentKeys(resolved);
    if (keys.length === 0) {
        return {
            kind: 'unsupported',
            text: t('incoming.media.emptyContent'),
            typeName: 'empty',
            keys
        };
    }

    return {
        kind: 'unsupported',
        text: t('incoming.media.unsupported', { typeName }),
        typeName,
        keys
    };
};
