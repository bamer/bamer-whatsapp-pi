import { beforeEach, describe, expect, it } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { extractIncomingText } from '../../src/services/incoming-message.resolver.ts';

describe('extractIncomingText', () => {
    beforeEach(() => {
        resetI18n();
    });

    it('extracts plain conversation text', () => {
        expect(extractIncomingText({ conversation: 'hello' })).toEqual({
            kind: 'text',
            text: 'hello'
        });
    });

    it('extracts extended text messages', () => {
        expect(extractIncomingText({ extendedTextMessage: { text: 'extended hello' } })).toEqual({
            kind: 'text',
            text: 'extended hello'
        });
    });

    it('resolves image messages with captions', () => {
        const imageMessage = { caption: 'look', mimetype: 'image/jpeg' };

        expect(extractIncomingText({ imageMessage })).toEqual({
            kind: 'image',
            text: 'look',
            imageMessage
        });
    });

    it('unwraps ephemeral message content', () => {
        expect(extractIncomingText({
            ephemeralMessage: {
                message: {
                    conversation: 'hidden'
                }
            }
        })).toEqual({
            kind: 'text',
            text: 'hidden'
        });
    });

    it('formats protocol messages as system messages', () => {
        expect(extractIncomingText({ protocolMessage: { type: 0 } })).toEqual({
            kind: 'system',
            text: '[Message Deleted]'
        });
    });

    it('extracts reaction messages with emoji', () => {
        const reactionMessage = { text: '👍', key: { remoteJid: '123@s.whatsapp.net', id: 'msg123', fromMe: false } };
        expect(extractIncomingText({ reactionMessage })).toEqual({
            kind: 'reaction',
            text: '👍 Reacted to message',
            reactionMessage
        });
    });

    it('handles removed reactions', () => {
        const reactionMessage = { text: '', key: { remoteJid: '123@s.whatsapp.net', id: 'msg123', fromMe: false } };
        expect(extractIncomingText({ reactionMessage })).toEqual({
            kind: 'reaction',
            text: 'Removed reaction',
            reactionMessage
        });
    });

    it('resolves video messages with and without captions', () => {
        const videoMessage = { caption: 'clip', mimetype: 'video/mp4' };
        expect(extractIncomingText({ videoMessage }).kind).toBe('video');
        expect(extractIncomingText({ videoMessage: { mimetype: 'video/webm' } }).text)
            .toContain('Video');
    });

    it('resolves audio messages', () => {
        const audioMessage = { seconds: 3 };
        const result = extractIncomingText({ audioMessage });
        expect(result.kind).toBe('audio');
        if (result.kind === 'audio') expect(result.audioMessage).toBe(audioMessage);
    });

    it('resolves document messages with fallback text', () => {
        const documentMessage = { fileName: 'a.pdf' };
        expect(extractIncomingText({ documentMessage: { caption: 'doc', ...documentMessage } }).kind).toBe('document');
        expect(extractIncomingText({ documentMessage }).text).toContain('[Document');
    });

    it('resolves contact and location messages', () => {
        expect(extractIncomingText({ contactMessage: { displayName: 'X' } }).kind).toBe('contact');
        expect(extractIncomingText({ contactsArrayMessage: { contacts: [] } }).kind).toBe('contact');
        expect(extractIncomingText({ locationMessage: { degreesLatitude: 1, degreesLongitude: 2 } }).kind).toBe('location');
    });

    it('extracts coordinates, place name and maps link from a location message', () => {
        const resolved = extractIncomingText({
            locationMessage: {
                degreesLatitude: 18.0896653,
                degreesLongitude: 102.7445857,
                name: 'Villa Mahasub',
                address: 'Xaythany'
            }
        });
        expect(resolved.kind).toBe('location');
        if (resolved.kind !== 'location') return;
        expect(resolved.location).toEqual({
            latitude: 18.0896653,
            longitude: 102.7445857,
            name: 'Villa Mahasub',
            address: 'Xaythany',
            isLive: false,
            mapsUrl: 'https://maps.google.com/?q=18.08967,102.74459'
        });
        expect(resolved.text).toContain('Villa Mahasub');
        expect(resolved.text).toContain('https://maps.google.com/?q=18.08967,102.74459');
        expect(resolved.text).toContain('(18.08967,102.74459)');
    });

    it('falls back to address, then bare coordinates, and flags live locations', () => {
        const byAddress = extractIncomingText({
            locationMessage: { degreesLatitude: -1.5, degreesLongitude: 2.5, address: 'Downtown' }
        });
        expect(byAddress.kind === 'location' && byAddress.text).toContain('Downtown');

        const bare = extractIncomingText({
            locationMessage: { degreesLatitude: 10, degreesLongitude: 20 }
        });
        expect(bare.kind === 'location' && bare.text).toContain('[Location]');

        const live = extractIncomingText({
            liveLocationMessage: { degreesLatitude: 10, degreesLongitude: 20 }
        });
        expect(live.kind === 'location' && live.text).toContain('[live]');
    });

    it('returns the bare label when a location message has no usable coordinates', () => {
        const resolved = extractIncomingText({ locationMessage: {} });
        expect(resolved.kind === 'location' || resolved.kind === 'unsupported').toBe(true);
    });

    it('resolves interactive responses (buttons, lists, template buttons)', () => {
        expect(extractIncomingText({ buttonsResponseMessage: { selectedDisplayText: 'Yes please' } })).toEqual({
            kind: 'text',
            text: 'Yes please'
        });
        expect(extractIncomingText({ listResponseMessage: { title: 'Option 2' } })).toEqual({
            kind: 'text',
            text: 'Option 2'
        });
        expect(extractIncomingText({ templateButtonReplyMessage: { selectedDisplayText: 'Go' } })).toEqual({
            kind: 'text',
            text: 'Go'
        });
    });

    it('formats protocol messages including edited message text', () => {
        // Edited message carrying the new conversation text.
        const edited = extractIncomingText({
            protocolMessage: { type: 14, editedMessage: { conversation: 'new text' } }
        });
        expect(edited.kind).toBe('system');
        expect(edited.text).toContain('new text');

        // Unknown protocol type falls back to the system-update label.
        const unknownType = extractIncomingText({ protocolMessage: { type: 99 } });
        expect(unknownType.kind).toBe('system');
    });

    it('resolves an LID encrypted reaction (encReactionMessage) to a generic label', () => {
    const result = extractIncomingText({ encReactionMessage: { key: { id: 'X' } } });
    expect(result.kind).toBe('system');
    expect(result.text).toBe('[Reaction]');
});

it('falls back to unsupported for unrecognized or empty payloads', () => {
        const result = extractIncomingText({ someFutureMessageType: {} });
        expect(result.kind).toBe('unsupported');
        expect(result.text).toContain('someFutureMessageType');

        expect(extractIncomingText(null).kind).toBe('unsupported');
        expect(extractIncomingText(undefined).kind).toBe('unsupported');
    });

    it('reports reaction removal when the emoji is empty', () => {
        const result = extractIncomingText({ reactionMessage: { text: '', key: {} } });
        expect(result.kind).toBe('reaction');
    });

    it('resolves stickers instead of falling back to unsupported', () => {
        const stickerMessage = { mimetype: 'image/webp', emoji: '🌸' };
        const result = extractIncomingText({ stickerMessage });
        expect(result.kind).toBe('sticker');
        expect(result.text).toContain('Sticker');
    });

    it('unwraps view-once containers down to the real media', () => {
        expect(extractIncomingText({
            viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg' } } }
        }).kind).toBe('image');
        expect(extractIncomingText({
            viewOnceMessageV2Extension: { message: { videoMessage: { mimetype: 'video/mp4' } } }
        }).kind).toBe('video');
    });

    it('keeps the caption of a document sent with a caption', () => {
        const result = extractIncomingText({
            documentWithCaptionMessage: {
                caption: 'the cover',
                message: { documentMessage: { fileName: 'cover.pdf' } }
            }
        });
        expect(result.kind).toBe('document');
        expect(result.text).toBe('the cover');
    });

    it('unwraps group-mentioned messages', () => {
        expect(extractIncomingText({
            groupMentionedMessage: { message: { conversation: 'hello group' } }
        })).toEqual({ kind: 'text', text: 'hello group' });
    });

    it('resolves polls with their name and option count', () => {
        const result = extractIncomingText({
            pollCreationMessage: { name: 'Dinner?', options: [{ name: 'Pizza' }, { name: 'Sushi' }] }
        });
        expect(result.kind).toBe('poll');
        expect(result.text).toContain('Dinner?');
        expect(result.text).toContain('2');

        expect(extractIncomingText({ pollUpdateMessage: { pollCreationMessage: {} } }).kind).toBe('poll');
    });

    it('distinguishes voice and video calls', () => {
        expect(extractIncomingText({ callLogMessage: { isVideo: false } }).kind).toBe('call');
        expect(extractIncomingText({ callLogMessage: { isVideo: true } }).text).toContain('Video');
    });

    it('labels the remaining system-ish message types', () => {
        expect(extractIncomingText({ keepInChatMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ pinMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ paymentNotificationMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ placeholderMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ messageStubType: 1 }).kind).toBe('system');
    });

    it('recognises Signal sender-key distribution as protocol metadata', () => {
        expect(extractIncomingText({ senderKeyDistributionMessage: {} })).toEqual({
            kind: 'system',
            text: '[Sender key distribution — group encryption key update]'
        });
    });

    it('does not let sender-key metadata hide real media in the same packet', () => {
        const result = extractIncomingText({
            senderKeyDistributionMessage: {},
            imageMessage: { caption: 'photo', mimetype: 'image/jpeg' }
        });
        expect(result.kind).toBe('image');
        expect(result.text).toBe('photo');
    });

    it('never reports an "unknown" message type', () => {
        const empty = extractIncomingText({});
        expect(empty.kind).toBe('unsupported');
        expect(empty.text).not.toContain('unknown');
        expect(empty.text).not.toContain('Unknown');
        expect(empty.text).toContain('content unavailable');

        const unknown = extractIncomingText({ someFutureMessageType: {} });
        expect(unknown.kind).toBe('unsupported');
        expect(unknown.text).toContain('someFutureMessageType');
        expect(unknown.typeName).toBe('someFutureMessageType');
        expect(unknown.keys).toEqual(['someFutureMessageType']);
    });
});
