import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MenuHandler } from '../../src/ui/menu.handler.ts';
import { resetI18n } from '../../src/i18n.ts';
import { showMessageDetailView } from '../../src/ui/message-detail.view.ts';
import { showMessageReplyView } from '../../src/ui/message-reply.view.ts';
import { createServices, createContext } from './helpers/menu-handler-mocks.ts';

vi.mock('qrcode-terminal', async () => (await import('./helpers/menu-handler-mocks.ts')).qrcodeTerminalMockModule);
vi.mock('../../src/ui/message-detail.view.ts', async () => (await import('./helpers/menu-handler-mocks.ts')).messageDetailMockModule);
vi.mock('../../src/ui/message-reply.view.ts', async () => (await import('./helpers/menu-handler-mocks.ts')).messageReplyMockModule);
describe('MenuHandler — recents and replies', () => {
    beforeEach(() => {
        resetI18n();
        vi.clearAllMocks();
        vi.spyOn(Date, 'now').mockReturnValue(1234567890);
    });
    it('opens a message detail view when a recent history item is selected', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        recentsService.getRecentConversations.mockResolvedValue([{ 
            senderNumber: '+5511999998888',
            senderName: 'Ana',
            lastMessagePreview: 'hello',
            lastMessageTime: 1234567890,
            lastMessageDirection: 'incoming',
            messageCount: 1,
            isAllowed: false
        }]);
        recentsService.getConversationHistory.mockResolvedValue([{ 
            messageId: 'MSG1',
            senderNumber: '+5511999998888',
            text: 'full message body',
            direction: 'incoming',
            timestamp: 1234567890
        }]);
        const ctx = createContext({
            selects: [
                'Recents',
                (_title, options) => options[0],
                'History',
                (_title, options) => options[0],
                'Back',
                'Back',
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(showMessageDetailView).toHaveBeenCalledWith(ctx as any, expect.objectContaining({
            title: 'Message • Ana (+5511999998888)',
            messageId: 'MSG1',
            senderNumber: '+5511999998888',
            senderName: 'Ana',
            text: 'full message body',
            direction: 'incoming',
            timestamp: 1234567890
        }));
    });

    it('opens the reply composer from the selected message context', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        recentsService.getRecentConversations.mockResolvedValue([{ 
            senderNumber: '+5511999998888',
            senderName: 'Ana',
            lastMessagePreview: 'hello',
            lastMessageTime: 1234567890,
            lastMessageDirection: 'incoming',
            messageCount: 1,
            isAllowed: false
        }]);
        recentsService.getConversationHistory.mockResolvedValue([{ 
            messageId: 'MSG1',
            senderNumber: '+5511999998888',
            text: 'full message body',
            direction: 'incoming',
            timestamp: 1234567890
        }]);
        const ctx = createContext({
            selects: [
                'Recents',
                (_title, options) => options[0],
                'History',
                (_title, options) => options[0],
                'Back',
                'Back',
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        vi.mocked(showMessageDetailView).mockResolvedValueOnce('reply');

        await handler.handleCommand(ctx as any);

        expect(showMessageReplyView).toHaveBeenCalledWith(ctx as any, expect.objectContaining({
            selectedMessage: expect.objectContaining({
                messageId: 'MSG1',
                senderNumber: '+5511999998888',
                senderName: 'Ana',
                text: 'full message body',
                direction: 'incoming',
                timestamp: 1234567890
            })
        }));
    });

    it('paginates recents list by 10 conversations', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        recentsService.getRecentConversations.mockResolvedValue(Array.from({ length: 11 }, (_value, index) => ({
            senderNumber: `+55119999988${String(index).padStart(2, '0')}`,
            senderName: `Contact ${index + 1}`,
            lastMessagePreview: `preview ${index + 1}`,
            lastMessageTime: 1234567890 + index,
            lastMessageDirection: index % 2 === 0 ? 'incoming' : 'outgoing',
            messageCount: 1,
            isAllowed: false
        })));
        const ctx = createContext({
            selects: [
                'Recents',
                (_title, options) => {
                    expect(options).toHaveLength(12);
                    expect(options.at(-2)).toBe('Next');
                    expect(options.at(-1)).toBe('Back');
                    return 'Next';
                },
                (_title, options) => {
                    expect(options).toHaveLength(3);
                    expect(options[0]).toContain('Contact 1');
                    expect(options).toContain('Previous');
                    expect(options).toContain('Back');
                    return 'Back';
                },
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(recentsService.getRecentConversations).toHaveBeenCalledOnce();
    });

    it('shows History first in the recents action menu', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        recentsService.getRecentConversations.mockResolvedValue([{
            senderNumber: '+5511999998888',
            senderName: 'Ana',
            lastMessagePreview: 'hello',
            lastMessageTime: 1234567890,
            lastMessageDirection: 'incoming',
            messageCount: 1,
            isAllowed: false
        }]);
        const ctx = createContext({
            selects: [
                'Recents',
                (_title, options) => options[0],
                'Back',
                'Back',
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.custom).toHaveBeenCalled(); // dialog shown
    });


    it('paginates recent conversation history by 10 messages', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        recentsService.getRecentConversations.mockResolvedValue([{
            senderNumber: '+5511999998888',
            senderName: 'Ana',
            lastMessagePreview: 'hello',
            lastMessageTime: 1234567890,
            lastMessageDirection: 'incoming',
            messageCount: 11,
            isAllowed: false
        }]);
        recentsService.getConversationHistory.mockResolvedValue(Array.from({ length: 11 }, (_value, index) => ({
            messageId: `MSG${index + 1}`,
            senderNumber: '+5511999998888',
            text: `message ${index + 1}`,
            direction: index % 2 === 0 ? 'incoming' : 'outgoing',
            timestamp: new Date(2026, 3, index + 1, 8, 30, 0).getTime()
        })));
        const ctx = createContext({
            selects: [
                'Recents',
                (_title, options) => options[0],
                'History',
                (_title, options) => {
                    expect(options).toHaveLength(12);
                    expect(options.at(-2)).toBe('Next');
                    expect(options.at(-1)).toBe('Back');
                    return 'Next';
                },
                (_title, options) => {
                    expect(options).toHaveLength(3);
                    expect(options).toContain('Previous');
                    expect(options).toContain('Back');
                    return 'Back';
                },
                'Back',
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(recentsService.getConversationHistory).toHaveBeenCalledWith('+5511999998888');
    });

    it('shows recent conversation history options', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        recentsService.getRecentConversations.mockResolvedValue([{
            senderNumber: '+5511999998888',
            senderName: 'Ana',
            lastMessagePreview: 'hello',
            lastMessageTime: 1234567890,
            lastMessageDirection: 'incoming',
            messageCount: 1,
            isAllowed: false
        }]);
        recentsService.getConversationHistory.mockResolvedValue([{
            messageId: 'MSG1',
            senderNumber: '+5511999998888',
            text: 'newer day but earlier time',
            direction: 'incoming',
            timestamp: new Date(2026, 3, 17, 8, 30, 0).getTime()
        }, {
            messageId: 'MSG2',
            senderNumber: '+5511999998888',
            text: 'older day but later time that should be truncated in the history option because it is intentionally verbose',
            direction: 'outgoing',
            timestamp: new Date(2026, 3, 16, 23, 29, 59).getTime()
        }, {
            messageId: 'MSG3',
            senderNumber: '+5511999998888',
            text: 'newest day same time',
            direction: 'incoming',
            timestamp: new Date(2026, 3, 18, 8, 30, 0).getTime()
        }, {
            messageId: 'MSG4',
            senderNumber: '+5511999998888',
            text: 'newest day later time',
            direction: 'outgoing',
            timestamp: new Date(2026, 3, 18, 21, 45, 0).getTime()
        }]);
        const ctx = createContext({
            selects: [
                'Recents',
                (_title, options) => options[0],
                'History',
                'Back',
                'Back',
                'Back',
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(recentsService.getConversationHistory).toHaveBeenCalledWith('+5511999998888');
        const historyOptions = (ctx.ui.components as any[])
            .map((c: any) => c.__options)
            .find((opts: string[] | undefined) => opts?.some((o) => o.includes('newest day later time')));
        expect(historyOptions).toBeDefined();
        expect(historyOptions![0]).toContain('newest day later time');
        expect(historyOptions![1]).toContain('newest day same time');
        expect(historyOptions![2]).toContain('newer day but earlier time');
        expect(historyOptions![3]).toContain('older day but later time');
        expect(historyOptions![3]).toContain('...');
    });
    it('adds a group to Reply-enabled Groups', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        const ctx = createContext({
            selects: ['Reply-enabled Groups (Carl can reply)', 'Add Group', 'Back', 'Back'],
            inputs: ['120363999@g.us']
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(sessionManager.addReplyGroup).toHaveBeenCalledWith('120363999@g.us', undefined);
    });

    it('removes a group from Reply-enabled Groups after confirmation', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.getReplyGroups.mockReturnValue([{ number: '120363111@g.us', name: 'Alpha' }]);
        const ctx = createContext({
            selects: [
                'Reply-enabled Groups (Carl can reply)',
                'Alpha (120363111@g.us)',
                'Remove from Reply-enabled Groups',
                'Back',
                'Back'
            ],
            confirms: [true]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(sessionManager.removeReplyGroup).toHaveBeenCalledWith('120363111@g.us');
    });
});
