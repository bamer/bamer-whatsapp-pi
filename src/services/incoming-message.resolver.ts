import { t } from '../i18n.js';
import { extractMessageContent } from 'baileys';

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

const protocolTypes: Record<number, keyof typeof protocolLabels> = {
    0: 'messageDeleted',
    3: 'disappearingMessagesUpdated',
    4: 'disappearingMessageSyncResponse',
    5: 'historySyncNotification',
    6: 'appStateSyncKeyShare',
    7: 'appStateSyncKeyRequest',
    8: 'messageBackfillRequest',
    9: 'securityNotificationSync',
    10: 'fatalAppStateSyncNotification',
    11: 'phoneNumberShared',
    14: 'messageEdited',
    16: 'peerDataRequest',
    17: 'peerDataResponse',
    18: 'welcomeMessageRequest',
    19: 'botFeedback',
    20: 'mediaNotification'
};

const protocolLabels = {
    messageDeleted: t('incoming.protocol.messageDeleted'),
    disappearingMessagesUpdated: t('incoming.protocol.disappearingMessagesUpdated'),
    disappearingMessageSyncResponse: t('incoming.protocol.disappearingMessageSyncResponse'),
    historySyncNotification: t('incoming.protocol.historySyncNotification'),
    appStateSyncKeyShare: t('incoming.protocol.appStateSyncKeyShare'),
    appStateSyncKeyRequest: t('incoming.protocol.appStateSyncKeyRequest'),
    messageBackfillRequest: t('incoming.protocol.messageBackfillRequest'),
    securityNotificationSync: t('incoming.protocol.securityNotificationSync'),
    fatalAppStateSyncNotification: t('incoming.protocol.fatalAppStateSyncNotification'),
    phoneNumberShared: t('incoming.protocol.phoneNumberShared'),
    messageEdited: t('incoming.protocol.messageEdited'),
    peerDataRequest: t('incoming.protocol.peerDataRequest'),
    peerDataResponse: t('incoming.protocol.peerDataResponse'),
    welcomeMessageRequest: t('incoming.protocol.welcomeMessageRequest'),
    botFeedback: t('incoming.protocol.botFeedback'),
    mediaNotification: t('incoming.protocol.mediaNotification')
} as const;

/**
 * Wrapper keys used by WhatsApp around the real content. Each one may carry
 * the actual message under `.message` (and sometimes a `.caption`).
 */
const contentWrapperKeys = [
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'groupMentionedMessage',
    'botFeedbackMessage',
    'businessMessage'
] as const;

const unwrapMessageContent = (content: any): any => extractMessageContent(content) ?? content;

/**
 * Peel every wrapper layer off a message so the real content is reached.
 * Also returns the caption carried by the outer wrapper (a document sent with
 * a caption keeps its caption in `documentWithCaptionMessage.caption`).
 */
const unwrapInnerContent = (content: any): { content: any; wrapperCaption?: string } => {
    let current = content;
    let wrapperCaption: string | undefined;

    for (let depth = 0; depth < 6; depth++) {
        if (!current || typeof current !== 'object') break;

        let inner: any;
        for (const key of contentWrapperKeys) {
            const wrapper = current[key];
            if (wrapper && typeof wrapper === 'object' && wrapper.message) {
                inner = wrapper.message;
                if (!wrapperCaption && typeof wrapper.caption === 'string') {
                    wrapperCaption = wrapper.caption;
                }
                break;
            }
        }

        if (!inner && current.message && current.message !== current) {
            inner = current.message;
        }

        if (!inner) break;
        const next = unwrapMessageContent(inner);
        if (!next || next === current) break;
        current = next;
    }

    return { content: current, wrapperCaption };
};

/**
 * Caption carried by an outer wrapper (e.g. a document sent with a caption).
 * Baileys unwraps those containers before we see them, so the caption has to
 * be read from the raw payload too.
 */
const getWrapperCaption = (payload: any): string | undefined => {
    if (!payload || typeof payload !== 'object') return undefined;
    for (const key of contentWrapperKeys) {
        const wrapper = payload[key];
        if (wrapper && typeof wrapper === 'object' && typeof wrapper.caption === 'string' && wrapper.caption.trim()) {
            return wrapper.caption;
        }
    }
    return undefined;
};

/**
 * Human-readable name of the content type. Never returns "unknown": an empty
 * or unreadable payload is reported as "empty" so the fallback stays useful.
 */
const getTypeName = (payload: any): string => {
    if (!payload || typeof payload !== 'object') return 'empty';
    const keys = Object.keys(payload);
    if (keys.length === 0) return 'empty';
    return keys.find((key) => key !== 'message' && key.endsWith('Message'))
        ?? keys.find((key) => key !== 'message')
        ?? keys[0];
};

const getContentKeys = (payload: any): string[] => {
    if (!payload || typeof payload !== 'object') return [];
    return Object.keys(payload);
};

const formatProtocolMessage = (protocolMessage: any): string => {
    const typeLabelKey = protocolTypes[Number(protocolMessage?.type)];
    const typeLabel = typeLabelKey ? protocolLabels[typeLabelKey] : t('incoming.protocol.systemUpdate');
    const editedText = protocolMessage?.editedMessage?.conversation
        || protocolMessage?.editedMessage?.extendedTextMessage?.text;

    if (editedText) {
        return `[${typeLabel}: ${editedText}]`;
    }

    return `[${typeLabel}]`;
};

const formatLocationText = (label: string, loc: IncomingLocation): string => {
    const coords = `${loc.latitude.toFixed(5)},${loc.longitude.toFixed(5)}`;
    const place = loc.name || loc.address || '';
    const prefix = place ? `${label}: ${place}` : label;
    return `${prefix} — ${loc.mapsUrl} (${coords})${loc.isLive ? ' [live]' : ''}`;
};

const resolveLocation = (message: any, isLive: boolean) => {
    const latitude = Number(message?.degreesLatitude);
    const longitude = Number(message?.degreesLongitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return undefined;
    const coords = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
    const loc: IncomingLocation = {
        latitude,
        longitude,
        name: message?.name || undefined,
        address: message?.address || undefined,
        isLive,
        mapsUrl: `https://maps.google.com/?q=${coords}`
    };
    return { loc, text: formatLocationText(t('incoming.media.location'), loc) };
};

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
