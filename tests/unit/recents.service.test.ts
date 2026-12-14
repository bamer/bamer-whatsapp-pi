import { beforeEach, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import {
    attributeIncomingMessage,
    RecentsService
} from '../../src/services/recents.service.ts';

// Mirrors createStoragePaths() from storage-path.ts with the mocked homedir.
const STORAGE_ROOT = join('C:\\Users\\test', '.pi', 'agent', 'extensions', 'bamer-whatsapp-pi');

const fsMocks = vi.hoisted(() => ({
    mkdir: vi.fn().mockResolvedValue(undefined),
    readFile: vi.fn(),
    writeFile: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('os', () => ({
    homedir: () => 'C:\\Users\\test'
}));

vi.mock('fs/promises', () => ({
    mkdir: fsMocks.mkdir,
    readFile: fsMocks.readFile,
    writeFile: fsMocks.writeFile
}));

describe('RecentsService', () => {
    const sessionManager = {
        isConversationAllowed: vi.fn()
    };

    beforeEach(() => {
        vi.clearAllMocks();
        sessionManager.isConversationAllowed.mockImplementation((number: string) => number === '+5511999998888');
        fsMocks.readFile.mockRejectedValue(new Error('not found'));
        vi.spyOn(Date, 'now').mockReturnValue(1234567890);
    });

    it('initializes an empty store when no recents file exists', async () => {
        const service = new RecentsService(sessionManager as any);

        await service.ensureInitialized();

        expect(fsMocks.mkdir).toHaveBeenCalledWith(
            join(STORAGE_ROOT, 'recents'),
            { recursive: true }
        );
        expect(fsMocks.mkdir).toHaveBeenCalledWith(STORAGE_ROOT, { recursive: true });
        await expect(service.getRecentConversations()).resolves.toEqual([]);
    });

    it('keeps the emoji and the target of a reaction message', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'REACT1',
            senderNumber: '5511999998888@s.whatsapp.net',
            senderName: 'Ana',
            text: '🤭 Reacted to message',
            direction: 'incoming',
            timestamp: 1000,
            reactionEmoji: '🤭',
            reactionTargetId: 'MSG42',
            reactionTargetSender: '5511999998888@s.whatsapp.net'
        });

        const persisted = JSON.parse(fsMocks.writeFile.mock.calls[0][1]);
        expect(persisted.messagesBySender['+5511999998888'][0]).toEqual({
            messageId: 'REACT1',
            senderNumber: '+5511999998888',
            text: 'Reacted to message',
            direction: 'incoming',
            timestamp: 1000000,
            reactionEmoji: '🤭',
            reactionTargetId: 'MSG42',
            reactionTargetSender: '5511999998888@s.whatsapp.net'
        });

        // The preview keeps the emoji the text no longer carries.
        expect(await service.getRecentConversations()).toEqual([
            expect.objectContaining({
                senderNumber: '+5511999998888',
                lastMessagePreview: '🤭 Reacted to message'
            })
        ]);

        const history = await service.getConversationHistory('5511999998888');
        expect(history[0].reactionEmoji).toBe('🤭');
        expect(history[0].reactionTargetId).toBe('MSG42');
    });

    it('records normalized messages and conversation summaries', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'MSG1',
            senderNumber: '5511999998888@s.whatsapp.net',
            senderName: 'Ana',
            text: '  hello 👋\nthere 😊  ',
            direction: 'incoming',
            timestamp: 1000
        });

        expect(fsMocks.writeFile).toHaveBeenCalledOnce();
        const persisted = JSON.parse(fsMocks.writeFile.mock.calls[0][1]);
        expect(persisted.messagesBySender['+5511999998888'][0]).toEqual({
            messageId: 'MSG1',
            senderNumber: '+5511999998888',
            text: 'hello there',
            direction: 'incoming',
            timestamp: 1000000
        });
        expect(await service.getRecentConversations()).toEqual([
            expect.objectContaining({
                senderNumber: '+5511999998888',
                senderName: 'Ana',
                lastMessagePreview: 'hello there',
                isAllowed: true
            })
        ]);
    });

    it('deduplicates messages by id and keeps history sorted', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'MSG1',
            senderNumber: '+5511999998888',
            text: 'first',
            direction: 'incoming',
            timestamp: 3000
        });
        await service.recordMessage({
            messageId: 'MSG1',
            senderNumber: '+5511999998888',
            text: 'edited',
            direction: 'incoming',
            timestamp: 1000
        });
        await service.recordMessage({
            messageId: 'MSG2',
            senderNumber: '+5511999998888',
            text: 'second',
            direction: 'outgoing',
            timestamp: 2000
        });

        await expect(service.getConversationHistory('+5511999998888')).resolves.toEqual([
            expect.objectContaining({ messageId: 'MSG1', text: 'edited', timestamp: 1000000 }),
            expect.objectContaining({ messageId: 'MSG2', text: 'second', timestamp: 2000000 })
        ]);
    });

    it('ignores messages that become empty after stripping special characters', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'MSG1',
            senderNumber: '+5511999998888',
            text: '😀👍',
            direction: 'incoming',
            timestamp: 1000
        });

        expect(fsMocks.writeFile).not.toHaveBeenCalled();
        await expect(service.getRecentConversations()).resolves.toEqual([]);
    });

    it('keeps an outgoing media placeholder and shows it in the preview', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        // The label alone must survive the emoji strip: a media send with no
        // caption is still a real message and must not be dropped.
        await service.recordMessage({
            messageId: 'MEDIA1',
            senderNumber: '5511999998888@s.whatsapp.net',
            text: '[Image]',
            direction: 'outgoing',
            timestamp: 1000
        });

        const persisted = JSON.parse(fsMocks.writeFile.mock.calls[0][1]);
        expect(persisted.messagesBySender['+5511999998888'][0]).toEqual({
            messageId: 'MEDIA1',
            senderNumber: '+5511999998888',
            text: '[Image]',
            direction: 'outgoing',
            timestamp: 1000000
        });

        await expect(service.getRecentConversations()).resolves.toEqual([
            expect.objectContaining({
                senderNumber: '+5511999998888',
                lastMessagePreview: '[Image]',
                lastMessageDirection: 'outgoing'
            })
        ]);
    });

    it('strips emoji components without dropping adjacent text', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'MSG1',
            senderNumber: '+5511999998888',
            text: '\u2708\uFE0F Boarding \u{1F1E7}\u{1F1F7} now',
            direction: 'incoming',
            timestamp: 1000
        });

        const persisted = JSON.parse(fsMocks.writeFile.mock.calls[0][1]);
        expect(persisted.messagesBySender['+5511999998888'][0].text).toBe('Boarding now');
        await expect(service.getRecentConversations()).resolves.toEqual([
            expect.objectContaining({ lastMessagePreview: 'Boarding now' })
        ]);
    });

    it('orders conversations by their latest message time', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'MSG1',
            senderNumber: '+5511000000001',
            senderName: 'First',
            text: 'older',
            direction: 'incoming',
            timestamp: 1000
        });
        await service.recordMessage({
            messageId: 'MSG2',
            senderNumber: '+5511000000002',
            senderName: 'Second',
            text: 'newer',
            direction: 'incoming',
            timestamp: 2000
        });

        await expect(service.getRecentConversations()).resolves.toEqual([
            expect.objectContaining({ senderNumber: '+5511000000002', lastMessagePreview: 'newer' }),
            expect.objectContaining({ senderNumber: '+5511000000001', lastMessagePreview: 'older' })
        ]);
    });

    it('loads and normalizes existing recents from disk', async () => {
        fsMocks.readFile.mockResolvedValue(JSON.stringify({
            conversations: [{ senderNumber: '+5511999998888', senderName: 'Ana' }],
            messagesBySender: {
                '+5511999998888': [
                    { messageId: 'bad', senderNumber: '+5511999998888', text: '   ', direction: 'incoming', timestamp: 1 },
                    { messageId: 'MSG1', senderNumber: '+5511999998888', text: 'loaded', direction: 'incoming', timestamp: 1000 }
                ]
            },
            updatedAt: 1
        }));
        const service = new RecentsService(sessionManager as any);

        await service.ensureInitialized();

        await expect(service.getRecentConversations()).resolves.toEqual([
            expect.objectContaining({
                senderNumber: '+5511999998888',
                senderName: 'Ana',
                lastMessagePreview: 'loaded',
                messageCount: 1
            })
        ]);
    });
});

describe('RecentsService — edge branches', () => {
    const sessionManager = { isConversationAllowed: vi.fn() };

    beforeEach(() => {
        vi.clearAllMocks();
        sessionManager.isConversationAllowed.mockReturnValue(false);
        fsMocks.readFile.mockRejectedValue(new Error('not found'));
        vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    });

    it('normalizes bare digits and @s.whatsapp.net numbers, keeps groups as-is', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'A', senderNumber: '33684136128', text: 'bare digits', timestamp: 1_700_000_000_000
        });
        await service.recordMessage({
            messageId: 'B', senderNumber: '33684136128@s.whatsapp.net', text: 'with domain', timestamp: 1_700_000_001_000
        });
        await service.recordMessage({
            messageId: 'C', senderNumber: '120363409409770410@g.us', text: 'group', timestamp: 1_700_000_002_000
        });

        const conversations = await service.getRecentConversations();
        const numbers = conversations.map((c) => c.senderNumber);
        expect(numbers).toContain('+33684136128');
        expect(numbers).toContain('120363409409770410@g.us');
        // Both DM variants merged under one normalized number.
        expect(numbers.filter((n) => n === '+33684136128').length).toBe(1);
    });

    it('truncates previews longer than 80 characters', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'LONG', senderNumber: '+33684136128',
            text: 'x'.repeat(120), timestamp: 1_700_000_000_000
        });

        const [conv] = await service.getRecentConversations();
        expect(conv.lastMessagePreview).toBe('x'.repeat(77) + '...');
    });

    it('upgrades second-precision timestamps to milliseconds', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'SEC', senderNumber: '+33684136128',
            text: 'seconds precision', timestamp: 1_700_000_000 // seconds
        });

        const [conv] = await service.getRecentConversations();
        expect(conv.lastMessageTime).toBe(1_700_000_000_000);
    });

    it('breaks recency ties by sender number order', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        await service.recordMessage({
            messageId: 'Z', senderNumber: '+9900000001', text: 'zeta', timestamp: 1_700_000_000_000
        });
        await service.recordMessage({
            messageId: 'A', senderNumber: '+1100000001', text: 'alpha', timestamp: 1_700_000_000_000
        });

        const conversations = await service.getRecentConversations();
        expect(conversations.map((c) => c.senderNumber)).toEqual(['+1100000001', '+9900000001']);
    });

    it('reports whether recent conversations exist', async () => {
        const service = new RecentsService(sessionManager as any);
        await service.ensureInitialized();

        expect(await service.hasRecentConversations()).toBe(false);

        await service.recordMessage({
            messageId: 'X', senderNumber: '+33684136128', text: 'hello', timestamp: 1_700_000_000_000
        });
        expect(await service.hasRecentConversations()).toBe(true);
    });

    describe('attributeIncomingMessage', () => {
        it('marks own-account messages (phone or extension) as outgoing', () => {
            expect(attributeIncomingMessage({ fromMe: true, isGroup: false, pushName: 'Ben' })).toEqual({
                direction: 'outgoing',
                senderName: undefined
            });
        });

        it('keeps incoming messages attributed to their sender', () => {
            expect(attributeIncomingMessage({ isGroup: false, pushName: 'Christophe' })).toEqual({
                direction: 'incoming',
                senderName: 'Christophe'
            });
        });

        it('names groups after their subject, never after the participant', () => {
            expect(attributeIncomingMessage({ isGroup: true, pushName: 'Ben', groupSubject: 'My Py group' })).toEqual({
                direction: 'incoming',
                senderName: 'My Py group'
            });
        });
    });
});
