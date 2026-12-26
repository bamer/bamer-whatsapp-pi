import { beforeEach, describe, expect, it } from 'vitest';
import { resetI18n, t } from '../../../src/i18n.ts';
import { manageRecentConversation } from '../../../src/ui/menu/recents.menu.ts';
import { makeCtx, makeEnv } from './menu-test-utils.ts';

const ADD_UPDATE = () => t('menu.recents.contact.addToUpdateList');
const HISTORY = () => t('menu.recents.contact.history');
const BACK_DETAIL = () => t('menu.recents.contact.back');

const makeConv = (overrides: Record<string, any> = {}) => ({
    senderNumber: '33684136128@s.whatsapp.net',
    senderName: 'Ben',
    lastMessagePreview: 'salut',
    lastMessageTime: 1_800_000_000,
    lastMessageDirection: 'incoming',
    messageCount: 2,
    isAllowed: false,
    ...overrides
});

const history = (count: number) => Array.from({ length: count }, (_, i) => ({
    messageId: `m${i}`,
    senderNumber: '33684136128@s.whatsapp.net',
    senderName: 'Ben',
    text: `message ${i}`,
    direction: 'incoming',
    timestamp: 1_800_000_000 + i
}));

describe('recents.menu — update list and history pagination', () => {
    let env: ReturnType<typeof makeEnv>;

    beforeEach(() => {
        resetI18n();
        env = makeEnv();
        (env.sessionManager.isAllowedUpdateTarget as any).mockResolvedValue(false);
    });

    it('offers the update-list action when the DM is not listed', async () => {
        // A synchronous false makes isInUpdateList falsy (the menu option then appears).
        (env.sessionManager.isAllowedUpdateTarget as any).mockReturnValue(false);
        let offered: string[] = [];
        const ctx = makeCtx({
            selects: [(_title, options) => { offered = options; return BACK_DETAIL(); }]
        });

        await manageRecentConversation(ctx as any, env, makeConv());

        expect(offered).toContain(ADD_UPDATE());
    });

    it('adds the sender to the update list when it is not there yet', async () => {
        const ctx = makeCtx({ selects: [ADD_UPDATE(), BACK_DETAIL()] });

        await manageRecentConversation(ctx as any, env, makeConv());

        expect(env.sessionManager.addUpdateNumber).toHaveBeenCalledWith(
            '33684136128@s.whatsapp.net',
            'Ben'
        );
        expect(ctx.ui.notify).toHaveBeenCalledWith(
            t('menu.recents.addedToUpdateList', { number: '33684136128@s.whatsapp.net' }),
            'info'
        );
    });

    it('pages forward and backward through a long history', async () => {
        (env.recentsService.getConversationHistory as any).mockResolvedValue(history(12));
        const ctx = makeCtx({ selects: [HISTORY(), 'Next', 'Previous', 'Back'] });

        await manageRecentConversation(ctx as any, env, makeConv());

        expect(env.recentsService.getConversationHistory).toHaveBeenCalledWith('33684136128@s.whatsapp.net');
    });

    it('stops on a history choice that resolves to no message', async () => {
        (env.recentsService.getConversationHistory as any).mockResolvedValue(history(3));
        const ctx = makeCtx({ selects: [HISTORY(), 'not a message'] });

        await manageRecentConversation(ctx as any, env, makeConv());

        expect(env.recentsService.getConversationHistory).toHaveBeenCalled();
    });
});
