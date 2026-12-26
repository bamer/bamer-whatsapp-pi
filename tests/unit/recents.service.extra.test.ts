import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecentsService, attributeIncomingMessage } from '../../src/services/recents.service.ts';
import { fsMocks } from './helpers/recents-mocks.ts';

vi.mock('os', async () => (await import('./helpers/recents-mocks.ts')).osMockModule);
vi.mock('fs/promises', async () => (await import('./helpers/recents-mocks.ts')).fsPromisesMockModule);

const sessionManager = { isConversationAllowed: vi.fn() };

/** Builds a service whose store is pre-loaded from the given JSON. */
const loaded = async (store: unknown) => {
    fsMocks.readFile.mockResolvedValue(JSON.stringify(store));
    const service = new RecentsService(sessionManager as any);
    await service.ensureInitialized();
    return service;
};

describe('RecentsService — store loading and normalization edges', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        sessionManager.isConversationAllowed.mockReturnValue(true);
        fsMocks.readFile.mockRejectedValue(new Error('not found'));
    });

    it('drops malformed store fields on load', async () => {
        const service = await loaded({
            conversations: 'not-an-array',
            messagesBySender: 'not-an-object',
            updatedAt: 'yesterday'
        });

        expect(await service.getRecentConversations()).toEqual([]);
        expect(await service.getConversationHistory('+111')).toEqual([]);
    });

    it('skips non-array message lists and invalid messages', async () => {
        const service = await loaded({
            conversations: [],
            messagesBySender: {
                '+111': 'not-an-array',
                '+222': [
                    { messageId: 'A', senderNumber: '+222', text: 'ok', direction: 'outgoing', timestamp: 2_000 },
                    { messageId: 'B', senderNumber: '+222', direction: 'incoming' }, // no text/timestamp: invalid
                    { messageId: 'C', senderNumber: '+222', text: 'first', direction: 'incoming', timestamp: 1_000 }
                ],
                '+333': [] // empty list: no latest message
            },
            updatedAt: 1_700_000_000_000
        });

        const conversations = await service.getRecentConversations();
        // '+222' survives with the two valid messages, sorted by timestamp.
        expect(conversations.map((c) => c.senderNumber)).toEqual(['+222']);
        const history = await service.getConversationHistory('+222');
        expect(history.map((m) => m.messageId)).toEqual(['C', 'A']);
        // '+333' has no valid message: dropped from the conversation list.
        expect(conversations.find((c) => c.senderNumber === '+333')).toBeUndefined();
    });

    it('sorts multiple loaded messages by timestamp', async () => {
        const service = await loaded({
            conversations: [],
            messagesBySender: {
                '+111': [
                    { messageId: 'LATE', senderNumber: '+111', text: 'late', direction: 'incoming', timestamp: 5_000 },
                    { messageId: 'EARLY', senderNumber: '+111', text: 'early', direction: 'incoming', timestamp: 1_000 }
                ]
            },
            updatedAt: 1_700_000_000_000
        });

        const history = await service.getConversationHistory('+111');
        expect(history.map((m) => m.messageId)).toEqual(['EARLY', 'LATE']);
    });

    it('normalizes bare-digit sender numbers', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'BARE', senderNumber: '5511999998888', text: 'bare digits',
            timestamp: 1_700_000_000_000
        });

        const [conv] = await service.getRecentConversations();
        expect(conv.senderNumber).toBe('+5511999998888');
    });

    it('ignores messages without a sender number or text', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({ messageId: 'X', senderNumber: '', text: 'no sender', timestamp: 1 });
        await service.recordMessage({ messageId: 'Y', senderNumber: '+111', text: '   ', timestamp: 1 });

        expect(await service.hasRecentConversations()).toBe(false);
    });

    it('returns an empty history for unknown senders', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        expect(await service.getConversationHistory('+999')).toEqual([]);
    });
});

describe('attributeIncomingMessage — group fromMe', () => {
    it('marks own messages in groups as outgoing', () => {
        expect(attributeIncomingMessage({ isGroup: true, fromMe: true, groupSubject: 'Famille' }))
            .toEqual({ direction: 'outgoing', senderName: 'Famille' });
    });
});