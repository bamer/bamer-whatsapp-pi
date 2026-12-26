import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../src/i18n.ts';
import { createFooterController } from '../../src/extension/footer.ts';

const createDeps = (footerMode: 'full' | 'compact' = 'full') => ({
    sessionManager: {
        getFooterMode: vi.fn().mockReturnValue(footerMode),
        getAllowList: vi.fn().mockReturnValue([{ number: '+111' }]),
        getAllowedGroups: vi.fn().mockReturnValue([]),
        getReplyGroups: vi.fn().mockReturnValue([{ number: '222@g.us' }])
    },
    whatsappService: {
        getStatus: vi.fn().mockReturnValue('connected')
    }
});

const createCtx = () => ({ ui: { setStatus: vi.fn(), notify: vi.fn() } });

describe('footer controller — full mode', () => {
    beforeEach(() => vi.clearAllMocks());

    it('counts the allowed chats behind the connected status', () => {
        const deps = createDeps();
        const ctx = createCtx();
        createFooterController(deps.sessionManager as any, deps.whatsappService as any)
            .applyFooterStatus(ctx as any, t('service.whatsapp.connected'));

        expect(ctx.ui.setStatus).toHaveBeenCalledWith('whatsapp', `${t('service.whatsapp.connected')} to 2 chats`);
    });

    it('uses the singular for a single chat', () => {
        const deps = createDeps();
        deps.sessionManager.getAllowList.mockReturnValue([{ number: '+111' }]);
        deps.sessionManager.getReplyGroups.mockReturnValue([]);
        const ctx = createCtx();
        createFooterController(deps.sessionManager as any, deps.whatsappService as any)
            .applyFooterStatus(ctx as any, t('service.whatsapp.connected'));

        expect(ctx.ui.setStatus).toHaveBeenCalledWith('whatsapp', `${t('service.whatsapp.connected')} to 1 chat`);
    });

    it('flags a connected account with no chat', () => {
        const deps = createDeps();
        deps.sessionManager.getAllowList.mockReturnValue([]);
        deps.sessionManager.getReplyGroups.mockReturnValue([]);
        const ctx = createCtx();
        createFooterController(deps.sessionManager as any, deps.whatsappService as any)
            .applyFooterStatus(ctx as any, t('service.whatsapp.connected'));

        expect(ctx.ui.setStatus).toHaveBeenCalledWith('whatsapp', `${t('service.whatsapp.connected')} - No chats`);
    });

    it('passes any other status through untouched', () => {
        const deps = createDeps();
        const ctx = createCtx();
        createFooterController(deps.sessionManager as any, deps.whatsappService as any)
            .applyFooterStatus(ctx as any, '| WhatsApp: Disconnected');

        expect(ctx.ui.setStatus).toHaveBeenCalledWith('whatsapp', '| WhatsApp: Disconnected');
    });

    it('refreshFooterStatus is a no-op until a ctx is set', () => {
        const deps = createDeps();
        const controller = createFooterController(deps.sessionManager as any, deps.whatsappService as any);

        controller.refreshFooterStatus();
        expect(controller.getCtx()).toBeUndefined();

        const ctx = createCtx();
        controller.setCtx(ctx as any);
        controller.refreshFooterStatus();
        expect(ctx.ui.setStatus).toHaveBeenCalledWith('whatsapp', `${t('service.whatsapp.connected')} to 2 chats`);
    });

    it('refreshFooterStatus reports a disconnected service', () => {
        const deps = createDeps();
        deps.whatsappService.getStatus.mockReturnValue('disconnected');
        const ctx = createCtx();
        const controller = createFooterController(deps.sessionManager as any, deps.whatsappService as any);
        controller.setCtx(ctx as any);

        controller.refreshFooterStatus();

        expect(ctx.ui.setStatus).toHaveBeenCalledWith('whatsapp', t('service.whatsapp.disconnected'));
    });
});

describe('footer controller — compact mode', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows the lightning icon when connected and the red one otherwise', () => {
        const deps = createDeps('compact');
        const ctx = createCtx();
        const controller = createFooterController(deps.sessionManager as any, deps.whatsappService as any);

        controller.applyFooterStatus(ctx as any, t('service.whatsapp.connected'));
        controller.applyFooterStatus(ctx as any, t('service.whatsapp.disconnected'));

        expect(ctx.ui.setStatus).toHaveBeenNthCalledWith(1, 'whatsapp', '💬 ⚡');
        expect(ctx.ui.setStatus).toHaveBeenNthCalledWith(2, 'whatsapp', '💬 🔴');
    });

    it('animates a spinner while connecting and stops it on the next status', () => {
        vi.useFakeTimers();
        const deps = createDeps('compact');
        const ctx = createCtx();
        const controller = createFooterController(deps.sessionManager as any, deps.whatsappService as any);

        controller.applyFooterStatus(ctx as any, t('service.whatsapp.connecting'));
        vi.advanceTimersByTime(120);
        const duringSpinner = ctx.ui.setStatus.mock.calls.length;
        expect(duringSpinner).toBeGreaterThan(1);
        expect(ctx.ui.setStatus.mock.calls[0][1]).toMatch(/^💬 /);

        controller.applyFooterStatus(ctx as any, t('service.whatsapp.connected'));
        const afterStop = ctx.ui.setStatus.mock.calls.length;
        vi.advanceTimersByTime(360);
        expect(ctx.ui.setStatus.mock.calls.length).toBe(afterStop);
    });

    it('does not stack spinner intervals on repeated spinner statuses', () => {
        vi.useFakeTimers();
        const intervalSpy = vi.spyOn(globalThis, 'setInterval');
        const deps = createDeps('compact');
        const ctx = createCtx();
        const controller = createFooterController(deps.sessionManager as any, deps.whatsappService as any);

        controller.applyFooterStatus(ctx as any, t('service.whatsapp.connecting'));
        controller.applyFooterStatus(ctx as any, t('service.whatsapp.reconnecting'));

        expect(intervalSpy).toHaveBeenCalledTimes(1);
        intervalSpy.mockRestore();

        controller.applyFooterStatus(ctx as any, t('service.whatsapp.connected'));
    });

    it('treats the auto-connecting status as a spinner status', () => {
        vi.useFakeTimers();
        const deps = createDeps('compact');
        const ctx = createCtx();
        const controller = createFooterController(deps.sessionManager as any, deps.whatsappService as any);

        controller.applyFooterStatus(ctx as any, '| WhatsApp: Auto-connecting...');

        expect(ctx.ui.setStatus.mock.calls[0][1]).toMatch(/^💬 /);
    });
});
