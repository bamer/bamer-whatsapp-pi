import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../src/i18n.ts';
import { MenuHandler } from '../../src/ui/menu.handler.ts';
import { createServices, createContext } from './helpers/menu-handler-mocks.ts';

vi.mock('qrcode-terminal', () => ({ generate: vi.fn() }));
vi.mock('../../src/ui/message-detail.view.ts', () => ({ showMessageDetailView: vi.fn() }));
vi.mock('../../src/ui/message-reply.view.ts', () => ({ showMessageReplyView: vi.fn() }));

import { generate } from 'qrcode-terminal';

const CONNECT = () => t('menu.root.connectWhatsApp');
const DISCONNECT = () => t('menu.root.disconnectWhatsApp');
const SETTINGS = () => t('menu.root.settings');
const RECENTS = () => t('menu.root.recents');
const CONTACTS = () => t('menu.root.contactsList');
const REPLY_GROUPS = () => t('menu.root.replyGroups');
const UPDATE_TARGETS = () => t('menu.root.updateTargets');

const build = (overrides: { status?: string; registered?: boolean } = {}) => {
    const services = createServices();
    services.whatsappService.getEffectiveStatus.mockReturnValue(overrides.status ?? 'disconnected');
    services.sessionManager.isRegistered.mockResolvedValue(overrides.registered ?? false);
    const handler = new MenuHandler(
        {} as any,
        services.whatsappService as any,
        services.sessionManager as any,
        services.recentsService as any
    );
    return { handler, services };
};

describe('MenuHandler — root menu branches', () => {
    beforeEach(() => {
        resetI18n();
        vi.clearAllMocks();
    });

    /** Root-menu ctx that answers with a fixed label, whatever the options. */
    const fixedChoice = (label: string) => ({
        ui: {
            custom: vi.fn(async () => label),
            notify: vi.fn(),
            input: vi.fn(async () => ''),
            confirm: vi.fn(async () => false)
        }
    });

    it('reports that it is already connected', async () => {
        const { handler } = build({ status: 'connected' });
        const ctx = fixedChoice(CONNECT());

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.notify).toHaveBeenCalledWith(t('menu.root.alreadyConnected'), 'info');
    });

    it('reports that it is already disconnected', async () => {
        const { handler } = build({ status: 'disconnected' });
        const ctx = fixedChoice(DISCONNECT());

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.notify).toHaveBeenCalledWith(t('menu.root.alreadyDisconnected'), 'info');
    });

    it('starts pairing, prints the QR code and reports it', async () => {
        const { handler, services } = build({ status: 'disconnected', registered: false });
        const ctx = createContext({ selects: [CONNECT()] });

        await handler.handleCommand(ctx as any);

        expect(services.whatsappService.start).toHaveBeenCalledOnce();
        expect(ctx.ui.notify).toHaveBeenCalledWith(t('menu.root.pairingStarted'), 'info');

        const qrCallback = services.whatsappService.setQRCodeCallback.mock.calls[0][0];
        qrCallback('qr-payload');
        expect(generate).toHaveBeenCalledWith('qr-payload', { small: true });
    });

    it('reports a reconnect when credentials already exist', async () => {
        const { handler } = build({ status: 'disconnected', registered: true });
        const ctx = createContext({ selects: [CONNECT()] });

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.notify).toHaveBeenCalledWith(t('menu.root.reconnectStarted'), 'info');
    });

    it('routes to the sub-menus of the connected root menu', async () => {
        const { handler } = build({ status: 'connected', registered: true });
        const ctx = createContext({
            selects: [SETTINGS(), t('menu.settings.back')]
        });

        await handler.handleCommand(ctx as any);

        // The settings menu ran: it opens its own dialog on top of the root one.
        expect(ctx.ui.custom.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    it('opens the recents, contacts, reply-group and update-list menus', async () => {
        for (const label of [RECENTS(), CONTACTS(), REPLY_GROUPS(), UPDATE_TARGETS()]) {
            vi.clearAllMocks();
            const { handler } = build({ status: 'connected', registered: true });
            const ctx = createContext({ selects: [label, t('menu.root.back'), t('menu.root.back')] });

            await handler.handleCommand(ctx as any);

            expect(ctx.ui.custom.mock.calls.length).toBeGreaterThan(0);
        }
    });
});
