import { describe, expect, it } from 'vitest';
import { getTypeName, unwrapInnerContent } from '../../src/services/incoming-message.helpers.ts';

describe('unwrapInnerContent — pathological payloads', () => {
    it('stops on a wrapper chain that points back at its root', () => {
        const cyclic: any = {};
        cyclic.documentWithCaptionMessage = { message: cyclic, caption: 'cap' };

        const { content, wrapperCaption } = unwrapInnerContent(cyclic);

        // The caption of the outer wrapper is kept, the cycle is not followed.
        expect(wrapperCaption).toBe('cap');
        expect(content).toBe(cyclic);
    });

    it('does not follow a message that points to itself', () => {
        const self: any = {};
        self.message = self;

        const { content } = unwrapInnerContent(self);

        expect(content).toBe(self);
    });

    it('peels a bare message wrapper', () => {
        const { content } = unwrapInnerContent({ message: { conversation: 'x' } });

        expect(content).toEqual({ conversation: 'x' });
    });
});

describe('getTypeName — key selection', () => {
    it('names a payload carrying only a message wrapper', () => {
        expect(getTypeName({ message: { conversation: 'x' } })).toBe('message');
    });

    it('reports empty payloads without inventing a type', () => {
        expect(getTypeName({})).toBe('empty');
        expect(getTypeName(null)).toBe('empty');
    });
});