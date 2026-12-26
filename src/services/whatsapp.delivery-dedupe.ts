import type { IncomingMessageLike } from './whatsapp.service.types.js';

/**
 * Delivery dedupe for WhatsApp's dual delivery of one message.
 *
 * Baileys can deliver one message several times under different IDs (live
 * 'notify' plus a replayed 'append' copy, or a downscaled copy plus the full
 * resolution one for media). Dedupe on the ID was blind to that, so the same
 * photo triggered duplicate assistant turns.
 */
export class DeliveryDedupe {
    private recentDeliveries: Map<string, { timestamp: number; seenAt: number }> = new Map();
    private static readonly DELIVERY_DEDUPE_TTL_MS = 120_000;
    /** The two copies of one media message can be stamped a second or two apart. */
    private static readonly DELIVERY_TIMESTAMP_TOLERANCE_S = 10;

    /**
     * The signature deliberately excludes the message ID *and* the media
     * descriptors. WhatsApp delivers one photo twice: once as a downscaled
     * copy and once at full resolution, under two different IDs but with an
     * identical timestamp and caption. The two deliveries of one own media
     * message can also differ in the participant/LID field and be stamped a
     * second or two apart, so neither is part of the key; timestamps are
     * compared with a tolerance.
     */
    private deliverySignature(
        message: IncomingMessageLike,
        remoteJid: string,
        text: string,
    ): string {
        // Prune on every call so the map stays bounded on a long-lived socket.
        const now = Date.now();
        for (const [key, at] of this.recentDeliveries) {
            if (now - at.seenAt > DeliveryDedupe.DELIVERY_DEDUPE_TTL_MS) {
                this.recentDeliveries.delete(key);
            }
        }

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
    isDuplicate(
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
        return Math.abs(timestamp - previous.timestamp) <= DeliveryDedupe.DELIVERY_TIMESTAMP_TOLERANCE_S;
    }

    remember(
        message: IncomingMessageLike,
        remoteJid: string,
        text: string,
    ): void {
        this.recentDeliveries.set(
            this.deliverySignature(message, remoteJid, text),
            { timestamp: this.deliveryTimestamp(message), seenAt: Date.now() },
        );
    }
}
