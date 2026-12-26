import { beforeEach, describe, expect, it } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { extractIncomingText } from '../../src/services/incoming-message.resolver.ts';

describe('extractIncomingText — remaining content kinds', () => {
    beforeEach(() => {
        resetI18n();
    });

    it('reads an edited conversation message', () => {
        expect(extractIncomingText({ editedMessage: { conversation: 'edited hello' } }))
            .toEqual({ kind: 'text', text: 'edited hello' });
    });

    it('reads an edited extended text message', () => {
        expect(extractIncomingText({ editedMessage: { extendedTextMessage: { text: 'edited ext' } } }))
            .toEqual({ kind: 'text', text: 'edited ext' });
    });

    it('reads a document sent with a caption wrapper', () => {
        const resolved = extractIncomingText({
            documentWithCaptionMessage: { caption: 'the invoice', message: { documentMessage: { fileName: 'a.pdf' } } }
        });

        expect(resolved.kind).toBe('document');
        expect((resolved as any).text).toBe('the invoice');
    });

    it('falls back to the document label when the wrapper has no caption', () => {
        const resolved = extractIncomingText({ documentWithCaptionMessage: {} });

        expect(resolved.kind).toBe('document');
        expect((resolved as any).text).toBeTruthy();
    });

    it('reads the body text of an interactive response', () => {
        expect(extractIncomingText({
            interactiveResponseMessage: { body: { text: 'Yes' } }
        })).toEqual({ kind: 'text', text: 'Yes' });
    });

    it('falls back to the native flow params then the selected display text', () => {
        expect(extractIncomingText({
            interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{"n":1}' } }
        })).toEqual({ kind: 'text', text: '{"n":1}' });

        expect(extractIncomingText({
            interactiveResponseMessage: { selectedDisplayText: 'Choice A' }
        })).toEqual({ kind: 'text', text: 'Choice A' });
    });

    it('labels an empty interactive response', () => {
        const resolved = extractIncomingText({ interactiveResponseMessage: { body: { text: '   ' } } });

        expect(resolved.kind).toBe('text');
        expect((resolved as any).text).toBeTruthy();
    });

    it('labels the protocol-style notifications', () => {
        expect(extractIncomingText({ paymentInviteMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ eventMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ newsletterMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ placeholderMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ messageStubType: 1 }).kind).toBe('system');
        expect(extractIncomingText({ smbServerNotificationMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ serverErrorMessage: {} }).kind).toBe('system');
    });

    it('labels the interactive containers', () => {
        expect(extractIncomingText({ templateMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ carouselMessage: {} }).kind).toBe('system');
        expect(extractIncomingText({ interactiveMessage: {} }).kind).toBe('system');
    });

    it('reports an unreadable payload with its type name', () => {
        const resolved = extractIncomingText({ somethingWeirdMessage: { a: 1 } });

        expect(resolved.kind).toBe('unsupported');
        expect((resolved as any).typeName).toBe('somethingWeirdMessage');
        expect((resolved as any).keys).toContain('somethingWeirdMessage');
    });

    it('reports an empty payload as empty', () => {
        const resolved = extractIncomingText({});

        expect(resolved.kind).toBe('unsupported');
        expect((resolved as any).typeName).toBe('empty');
        expect((resolved as any).keys).toEqual([]);
    });

    it('treats a null protocolMessage field as a system update', () => {
        const resolved = extractIncomingText({ protocolMessage: null });

        expect(resolved.kind).toBe('system');
    });

    it('reads a poll name from its first option', () => {
        const resolved = extractIncomingText({
            pollCreationMessage: { options: [{ name: 'Yes' }, { name: 'No' }] }
        });

        expect(resolved.kind).toBe('poll');
        expect((resolved as any).text).toContain('Yes');
        expect((resolved as any).text).toContain('2');
    });

    it('labels a poll without a name or options', () => {
        const resolved = extractIncomingText({ pollCreationMessage: {} });

        expect(resolved.kind).toBe('poll');
        expect((resolved as any).text).toContain('0');
    });

    it('counts a poll without an options array as zero', () => {
        const resolved = extractIncomingText({
            pollCreationMessage: { name: 'Lunch?' }
        });

        expect(resolved.kind).toBe('poll');
        expect((resolved as any).text).toContain('Lunch?');
        expect((resolved as any).text).toContain('0');
    });
});
