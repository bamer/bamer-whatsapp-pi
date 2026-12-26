import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerRecentsTools } from '../../src/extension/tools-recents.ts';
import { createToolRegistry, parseContent } from './helpers/tool-registry.ts';

const conversation = (sender: string, direction: string, time: number) => ({
    senderNumber: sender,
    lastMessageDirection: direction,
    lastMessageTime: time,
    isAllowed: true
});

const createDeps = (overrides: Record<string, any> = {}) => ({
    recentsService: {
        getRecentConversations: vi.fn().mockResolvedValue([
            conversation('+111@s.whatsapp.net', 'incoming', 200),
            conversation('+222@s.whatsapp.net', 'outgoing', 300)
        ]),
        getConversationHistory: vi.fn().mockResolvedValue([
            { messageId: 'm1', text: 'one' },
            { messageId: 'm2', text: 'two' },
            { messageId: 'm3', text: 'three' }
        ]),
        ...overrides
    }
});

const loadTools = async (deps: Record<string, any> = {}) => {
    const registry = createToolRegistry();
    registerRecentsTools({ ...createDeps(deps), pi: registry.pi } as any);
    return registry.tools;
};

describe('get_wa_conversation_history tool', () => {
    beforeEach(() => vi.clearAllMocks());

    it('errors when no sender is given', async () => {
        const tools = await loadTools();

        const result = await tools.get('get_wa_conversation_history').execute('tc', { senderNumber: '  ' });

        expect(result.isError).toBe(true);
        expect(parseContent(result).success).toBe(false);
    });

    it('returns the most recent messages, honouring the limit', async () => {
        const tools = await loadTools();

        const result = await tools.get('get_wa_conversation_history').execute('tc', {
            senderNumber: '+111@s.whatsapp.net',
            limit: 2
        });

        expect(parseContent(result)).toEqual({ success: true, count: 2, messages: [
            { messageId: 'm2', text: 'two' },
            { messageId: 'm3', text: 'three' }
        ] });
    });

    it('defaults to the last 20 messages', async () => {
        const tools = await loadTools();

        const result = await tools.get('get_wa_conversation_history').execute('tc', { senderNumber: '111' });

        expect(parseContent(result).count).toBe(3);
    });

    it('reports a store failure', async () => {
        const tools = await loadTools({
            getConversationHistory: vi.fn().mockRejectedValue(new Error('disk on fire'))
        });

        const result = await tools.get('get_wa_conversation_history').execute('tc', { senderNumber: '111' });

        expect(parseContent(result)).toEqual({ success: false, error: 'disk on fire' });
    });

    it('stringifies a non-Error history failure', async () => {
        const tools = await loadTools({
            getConversationHistory: vi.fn().mockRejectedValue('disk on fire')
        });

        const result = await tools.get('get_wa_conversation_history').execute('tc', { senderNumber: '111' });

        expect(parseContent(result)).toEqual({ success: false, error: 'disk on fire' });
    });
});

describe('check_wa_new_messages tool', () => {
    beforeEach(() => vi.clearAllMocks());

    it('lists only incoming conversations newer than the timestamp', async () => {
        const tools = await loadTools();

        const result = await tools.get('check_wa_new_messages').execute('tc', { sinceTimestamp: 250 });

        const parsed = parseContent(result);
        expect(parsed.success).toBe(true);
        expect(parsed.count).toBe(0);
    });

    it('returns every incoming conversation without a timestamp', async () => {
        const tools = await loadTools();

        const result = await tools.get('check_wa_new_messages').execute('tc', {});

        const parsed = parseContent(result);
        expect(parsed.count).toBe(1);
        expect(parsed.conversations[0].senderNumber).toBe('+111@s.whatsapp.net');
    });

    it('reports a store failure as a non-Error string', async () => {
        const tools = await loadTools({
            getRecentConversations: vi.fn().mockRejectedValue('boom')
        });

        const result = await tools.get('check_wa_new_messages').execute('tc', {});

        expect(parseContent(result)).toEqual({ success: false, error: 'boom' });
    });

    it('reports a store failure as an Error message', async () => {
        const tools = await loadTools({
            getRecentConversations: vi.fn().mockRejectedValue(new Error('boom'))
        });

        const result = await tools.get('check_wa_new_messages').execute('tc', {});

        expect(parseContent(result)).toEqual({ success: false, error: 'boom' });
    });
});

describe('list_wa_conversations tool', () => {
    it('reports a store failure', async () => {
        const tools = await loadTools({
            getRecentConversations: vi.fn().mockRejectedValue(new Error('nope'))
        });

        const result = await tools.get('list_wa_conversations').execute('tc', {});

        expect(parseContent(result)).toEqual({ success: false, error: 'nope' });
    });

    it('stringifies a non-Error store failure', async () => {
        const tools = await loadTools({
            getRecentConversations: vi.fn().mockRejectedValue('nope')
        });

        const result = await tools.get('list_wa_conversations').execute('tc', {});

        expect(parseContent(result)).toEqual({ success: false, error: 'nope' });
    });
});
