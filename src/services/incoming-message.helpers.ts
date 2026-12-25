import { t } from '../i18n.js';
import { extractMessageContent } from 'baileys';
import type { IncomingLocation } from './incoming-message.resolver.js';

export const protocolTypes: Record<number, keyof typeof protocolLabels> = {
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

export const protocolLabels = {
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
export const contentWrapperKeys = [
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'groupMentionedMessage',
    'botFeedbackMessage',
    'businessMessage'
] as const;

export const unwrapMessageContent = (content: any): any => extractMessageContent(content) ?? content;

/**
 * Peel every wrapper layer off a message so the real content is reached.
 * Also returns the caption carried by the outer wrapper (a document sent with
 * a caption keeps its caption in `documentWithCaptionMessage.caption`).
 */
export const unwrapInnerContent = (content: any): { content: any; wrapperCaption?: string } => {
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
export const getWrapperCaption = (payload: any): string | undefined => {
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
export const getTypeName = (payload: any): string => {
    if (!payload || typeof payload !== 'object') return 'empty';
    const keys = Object.keys(payload);
    if (keys.length === 0) return 'empty';
    return keys.find((key) => key !== 'message' && key.endsWith('Message'))
        ?? keys.find((key) => key !== 'message')
        ?? keys[0];
};

export const getContentKeys = (payload: any): string[] => {
    if (!payload || typeof payload !== 'object') return [];
    return Object.keys(payload);
};

export const formatProtocolMessage = (protocolMessage: any): string => {
    const typeLabelKey = protocolTypes[Number(protocolMessage?.type)];
    const typeLabel = typeLabelKey ? protocolLabels[typeLabelKey] : t('incoming.protocol.systemUpdate');
    const editedText = protocolMessage?.editedMessage?.conversation
        || protocolMessage?.editedMessage?.extendedTextMessage?.text;

    if (editedText) {
        return `[${typeLabel}: ${editedText}]`;
    }

    return `[${typeLabel}]`;
};

export const formatLocationText = (label: string, loc: IncomingLocation): string => {
    const coords = `${loc.latitude.toFixed(5)},${loc.longitude.toFixed(5)}`;
    const place = loc.name || loc.address || '';
    const prefix = place ? `${label}: ${place}` : label;
    return `${prefix} — ${loc.mapsUrl} (${coords})${loc.isLive ? ' [live]' : ''}`;
};

export const resolveLocation = (message: any, isLive: boolean) => {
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

