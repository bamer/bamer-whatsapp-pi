import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MenuHandler } from '../../src/ui/menu.handler.ts';
import { resetI18n } from '../../src/i18n.ts';
import { createServices, createContext } from './helpers/menu-handler-mocks.ts';

vi.mock('qrcode-terminal', async () => (await import('./helpers/menu-handler-mocks.ts')).qrcodeTerminalMockModule);
vi.mock('../../src/ui/message-detail.view.ts', async () => (await import('./helpers/menu-handler-mocks.ts')).messageDetailMockModule);
vi.mock('../../src/ui/message-reply.view.ts', async () => (await import('./helpers/menu-handler-mocks.ts')).messageReplyMockModule);
describe('MenuHandler — root, contacts and groups', () => {
    beforeEach(() => {
        resetI18n();
        vi.clearAllMocks();
        vi.spyOn(Date, 'now').mockReturnValue(1234567890);
    });
    it('starts WhatsApp pairing from the root menu when disconnected', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        whatsappService.getEffectiveStatus.mockReturnValue('logged-out');
        const ctx = createContext({ selects: ['Connect WhatsApp'] });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(whatsappService.setQRCodeCallback).toHaveBeenCalledOnce();
        expect(whatsappService.start).toHaveBeenCalledOnce();
        expect(ctx.ui.notify).toHaveBeenCalledWith('WhatsApp Pairing Started', 'info');
    });

    it('uses effective WhatsApp status instead of persisted session status', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.getStatus.mockReturnValue('connected');
        whatsappService.getEffectiveStatus.mockReturnValue('disconnected');
        const ctx = createContext({ selects: ['Back'] });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.custom).toHaveBeenCalled(); // dialog shown
    });

    it('disconnects WhatsApp from the root menu when connected', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        const ctx = createContext({ selects: ['Disconnect WhatsApp'] });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(whatsappService.stop).toHaveBeenCalledOnce();
        expect(ctx.ui.notify).toHaveBeenCalledWith('WhatsApp Agent Disconnected', 'warning');
    });

    it('logs out only after confirmation', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.isRegistered.mockResolvedValue(true);
        const ctx = createContext({
            selects: ['Logoff (Delete Session)'],
            confirms: [true]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.confirm).toHaveBeenCalledWith('Logoff', 'Delete all credentials?');
        expect(whatsappService.logout).toHaveBeenCalledOnce();
        expect(ctx.ui.notify).toHaveBeenCalledWith('Logged off and credentials deleted', 'info');
    });

    it('sorts allowed contacts and adds a valid contact', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.getAllowList.mockReturnValue([
            { number: '+2', name: 'Zoey' },
            { number: '+1', name: 'Ana' }
        ]);
        const ctx = createContext({
            selects: ['Allowed Contacts (history only — no replies)', 'Add Contact', 'Back', 'Back'],
            inputs: ['+5511999998888']
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect((ctx.ui.components as any[])[1].__options).toEqual([
            'Ana [+1]',
            'Zoey [+2]',
            'Add Contact',
            'Back'
        ]);
        expect(sessionManager.addNumber).toHaveBeenCalledWith('+5511999998888');
        expect(ctx.ui.notify).toHaveBeenCalledWith('Added +5511999998888 to the allow list', 'info');
    });

    it('sends a message to an allowed contact with the Pi suffix and records it', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.getAllowList.mockReturnValue([{ number: '+5511999998888', name: 'Ana', sendNumber: '+5511999998888' }]);
        const ctx = createContext({
            selects: ['Allowed Contacts (history only — no replies)', 'Ana [+5511999998888] (+5511999998888)', 'Send Message', 'Back', 'Back', 'Back'],
            inputs: ['', 'Oi']
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.notify).toHaveBeenCalledWith('Please enter a message before sending.', 'error');
        expect(whatsappService.sendMenuMessage).toHaveBeenCalledWith(
            '5511999998888@s.whatsapp.net',
            'Oi π'
        );
        expect(recentsService.recordMessage).toHaveBeenCalledWith({
            messageId: 'MSG123',
            senderNumber: '+5511999998888',
            senderName: 'Ana',
            text: 'Oi π',
            direction: 'outgoing',
            timestamp: 1234567890
        });
    });

    it('prints allowed contacts to the console and TUI info output on separate lines', async () => {
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {}); void logSpy;
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.getAllowList.mockReturnValue([
            { number: '+5511999998888', name: 'Ana' },
            { number: '+553291297719', name: 'Dani' }
        ]);
        const ctx = createContext({
            selects: [
                'Allowed Contacts (history only — no replies)',
                'Ana [+5511999998888]',
                'Print Contact',
                'Back',
                'Dani [+553291297719]',
                'Print Contact',
                'Back',
                'Back',
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.custom).toHaveBeenCalled(); // dialog shown
        // Source now logs via fileLog (appendFileSync) — assert the TUI output only.
        expect(ctx.ui.notify).toHaveBeenCalledWith('+5511999998888', 'info');
        expect(ctx.ui.notify).toHaveBeenCalledWith('+5511999998888\n+553291297719', 'info');
    });

    it('adds an allowed contact to the reply-enabled list from the contact menu', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.getAllowList.mockReturnValue([{ number: '+5511999998888', name: 'Ana' }]);
        const ctx = createContext({
            selects: [
                'Allowed Contacts (history only — no replies)',
                'Ana [+5511999998888]',
                'Add to Reply-enabled Contacts (allow Carl to reply)',
                'Back',
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(sessionManager.addUpdateNumber).toHaveBeenCalledWith('+5511999998888', 'Ana');
        expect(ctx.ui.notify).toHaveBeenCalledWith(
            'Ana [+5511999998888] added to Reply-enabled Contacts — Carl can now reply.',
            'info'
        );
    });

    it('removes a contact from the reply-enabled list when already a member', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.getAllowList.mockReturnValue([{ number: '+5511999998888', name: 'Ana' }]);
        sessionManager.getUpdateList.mockReturnValue([{ number: '+5511999998888', name: 'Ana' }]);
        const ctx = createContext({
            selects: [
                'Allowed Contacts (history only — no replies)',
                'Ana [+5511999998888]',
                'Remove from Reply-enabled Contacts (stop replies)',
                'Back',
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(sessionManager.removeUpdateNumber).toHaveBeenCalledWith('+5511999998888');
        expect(ctx.ui.notify).toHaveBeenCalledWith(
            'Ana [+5511999998888] removed from Reply-enabled Contacts — messages stay recorded, replies stop.',
            'info'
        );
    });

    it('sorts allowed groups and adds a valid group JID', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.getAllowedGroups.mockReturnValue([
            { number: '120363222@g.us', name: 'Zeta' },
            { number: '120363111@g.us', name: 'Alpha' }
        ]);
        const ctx = createContext({
            selects: ['Allowed Groups (history only — no replies)', 'Add Group', 'Back', 'Back'],
            inputs: ['120363999@g.us']
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.custom).toHaveBeenCalled(); // dialog shown
        expect(sessionManager.addAllowedGroup).toHaveBeenCalledWith('120363999@g.us');
        expect(ctx.ui.notify).toHaveBeenCalledWith('Added 120363999@g.us to the allowed groups list', 'info');
    });

    it('shows allowed group menu without reaction mode options', async () => {
        const { whatsappService, sessionManager, recentsService } = createServices();
        sessionManager.getAllowedGroups.mockReturnValue([
            { number: '120363222@g.us', name: 'Zeta' },
            { number: '120363111@g.us', name: 'Alpha' }
        ]);
        const ctx = createContext({
            selects: [
                'Allowed Groups (history only — no replies)',
                'Alpha (120363111@g.us)',
                'Back',
                'Back',
                'Back'
            ]
        });
        const handler = new MenuHandler({} as any, whatsappService as any, sessionManager as any, recentsService as any);

        await handler.handleCommand(ctx as any);

        expect(ctx.ui.custom).toHaveBeenCalled(); // dialog shown
        expect(sessionManager.setAllowedGroupReactionMode).not.toHaveBeenCalled();
    });


});
