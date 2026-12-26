import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { shutdownState } from '../../src/extension/jid-helpers.ts';
import { createMockContext, createMockPi, loadExtension, mocks } from './helpers/extension-mocks.ts';

const loggerMocks = vi.hoisted(() => ({ log: vi.fn(), error: vi.fn(), setVerbose: vi.fn() }));
const fsMocks = vi.hoisted(() => ({ readFileSync: vi.fn() }));

vi.mock('../../src/services/bamer-whatsapp-pi.logger.js', () => ({
    WhatsAppPiLogger: vi.fn(function () { return loggerMocks; })
}));
vi.mock('fs', () => ({ readFileSync: fsMocks.readFileSync }));
vi.mock('../../src/services/session.manager.ts', async () => (await import('./helpers/extension-mocks.ts')).sessionManagerMockModule);
vi.mock('../../src/services/whatsapp.service.ts', async () => (await import('./helpers/extension-mocks.ts')).whatsappServiceMockModule);
// Keep the real attributeIncomingMessage: the recorder test exercises it.
vi.mock('../../src/services/recents.service.ts', async (importOriginal) => ({
    ...(await importOriginal() as Record<string, unknown>),
    ...(await import('./helpers/extension-mocks.ts')).recentsServiceMockModule
}));
vi.mock('../../src/services/audio.service.ts', async () => (await import('./helpers/extension-mocks.ts')).audioServiceMockModule);
vi.mock('../../src/ui/menu.handler.ts', async () => (await import('./helpers/extension-mocks.ts')).menuHandlerMockModule);
vi.mock('../../src/services/incoming-message.resolver.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMessageResolverMockModule);
vi.mock('../../src/services/incoming-media.service.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMediaServiceMockModule);

const stateEntry = (data: Record<string, unknown>) => ({
    type: 'custom',
    customType: 'whatsapp-state',
    data
});

const boot = async (entries: unknown[] = []) => {
    const registerExtension = await loadExtension();
    const pi = createMockPi();
    const ctx = createMockContext();
    (ctx.sessionManager.getEntries as any).mockReturnValue(entries);
    registerExtension(pi as any);
    await pi.handlers.get('session_start')!({ reason: 'manual' }, ctx);
    return { pi, ctx };
};

describe('session_start — verbose mode and group binding', () => {
    const originalArgv = process.argv;

    beforeEach(() => {
        resetI18n();
        mocks.reset();
        vi.clearAllMocks();
        fsMocks.readFileSync.mockImplementation(() => { throw new Error('ENOENT'); });
    });

    afterEach(() => {
        process.argv = originalArgv;
        vi.restoreAllMocks();
    });

    it('enables verbose mode and logs it', async () => {
        process.argv = [...originalArgv, '--verbose'];

        await boot();

        expect(mocks.whatsappService.setVerboseMode).toHaveBeenCalledWith(true);
        expect(loggerMocks.setVerbose).toHaveBeenCalledWith(true);
        expect(loggerMocks.log).toHaveBeenCalledWith(expect.stringContaining('Verbose mode enabled'));
    });

    it('binds the configured group and logs it', async () => {
        const registerExtension = await loadExtension();
        const pi = createMockPi();
        (pi.getFlag as any).mockImplementation((name: string) => (name === 'whatsapp-group' ? '120363@g.us' : false));
        registerExtension(pi as any);

        await pi.handlers.get('session_start')!({ reason: 'manual' }, createMockContext());

        expect(mocks.whatsappService.setGroupBinding).toHaveBeenCalledWith('120363@g.us');
        expect(mocks.sessionManager.setGroupJidForAuth).toHaveBeenCalledWith('120363@g.us');
        expect(loggerMocks.log).toHaveBeenCalledWith(expect.stringContaining('Group-only mode'));
    });
});

describe('session_start — saved state restore', () => {
    beforeEach(() => {
        resetI18n();
        mocks.reset();
        vi.clearAllMocks();
        fsMocks.readFileSync.mockImplementation(() => { throw new Error('ENOENT'); });
    });

    it('restores contacts, reply groups and allowed groups from the entry', async () => {
        await boot([stateEntry({
            status: 'disconnected',
            allowList: ['+111@s.whatsapp.net', { number: '120363@g.us', name: 'Famille' }],
            replyGroups: ['222@g.us', { number: '333@g.us' }],
            allowedGroups: [{ number: '444@g.us', name: 'Sport' }]
        })]);

        expect(mocks.sessionManager.addNumber).toHaveBeenCalledWith('+111@s.whatsapp.net', undefined);
        expect(mocks.sessionManager.addAllowedGroup).toHaveBeenCalledWith('120363@g.us', 'Famille');
        expect(mocks.sessionManager.addReplyGroup).toHaveBeenCalledWith('222@g.us', undefined);
        expect(mocks.sessionManager.addReplyGroup).toHaveBeenCalledWith('333@g.us', undefined);
        expect(mocks.sessionManager.addAllowedGroup).toHaveBeenCalledWith('444@g.us', 'Sport');
    });

    it('ignores a persisted status once the on-disk config is authoritative', async () => {
        mocks.sessionManager.hasPersistedConfig.mockReturnValue(true);

        await boot([stateEntry({ status: 'connected', allowList: ['+111'] })]);

        expect(mocks.sessionManager.markStatusUnowned).not.toHaveBeenCalled();
        expect(mocks.sessionManager.addNumber).not.toHaveBeenCalled();
    });

    it('downgrades a restored connected status when auto-connect is off', async () => {
        await boot([stateEntry({ status: 'connected' })]);

        expect(mocks.sessionManager.markStatusUnowned).toHaveBeenCalledWith('disconnected');
    });

    it('skips the status restore when the saved entry carries none', async () => {
        await boot([stateEntry({})]);

        expect(mocks.sessionManager.markStatusUnowned).not.toHaveBeenCalled();
    });

    it('restores allowed groups stored as plain strings', async () => {
        await boot([stateEntry({ allowedGroups: ['444@g.us', { number: '555@g.us', name: 'Sport' }] })]);

        expect(mocks.sessionManager.addAllowedGroup).toHaveBeenCalledWith('444@g.us', undefined);
        expect(mocks.sessionManager.addAllowedGroup).toHaveBeenCalledWith('555@g.us', 'Sport');
    });
});

describe('session_start — recorder and shutdown hook', () => {
    beforeEach(() => {
        resetI18n();
        mocks.reset();
        vi.clearAllMocks();
        fsMocks.readFileSync.mockImplementation(() => { throw new Error('ENOENT'); });
    });

    afterEach(() => vi.restoreAllMocks());

    it('records an incoming message with empty text as an empty string', async () => {
        await boot();
        const recorder = (mocks.whatsappService.setIncomingMessageRecorder as any).mock.calls[0][0];

        await recorder({ remoteJid: '111@s.whatsapp.net', id: 'M1', text: '', timestamp: 1, fromMe: false });

        expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
            expect.objectContaining({ text: '', messageId: 'M1', senderNumber: '+111' })
        );
    });

    it('stops the WhatsApp service through the shutdown hook', async () => {
        await boot();

        await shutdownState.__whatsappPiShutdown!.stop!();

        expect(mocks.whatsappService.stop).toHaveBeenCalled();
    });
});

describe('session_start — auto-connect', () => {
    beforeEach(() => {
        resetI18n();
        mocks.reset();
        vi.clearAllMocks();
        fsMocks.readFileSync.mockImplementation(() => { throw new Error('ENOENT'); });
        mocks.sessionManager.isRegistered.mockResolvedValue(true);
        mocks.sessionManager.getAutoConnect.mockReturnValue(true);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('skips auto-connect when another instance holds the lock', async () => {
        fsMocks.readFileSync.mockReturnValue(JSON.stringify({ pid: 424242 }));
        vi.spyOn(process, 'kill').mockReturnValue(true as never);

        const { ctx } = await boot();

        expect(mocks.whatsappService.start).not.toHaveBeenCalled();
        expect(loggerMocks.log).toHaveBeenCalledWith(expect.stringContaining('held by another pi instance'));
        expect(ctx.ui.notify).toHaveBeenCalled();
    });

    it('warns when auto-connect is requested without credentials', async () => {
        mocks.sessionManager.isRegistered.mockResolvedValue(false);

        const { ctx } = await boot();

        expect(ctx.ui.notify).toHaveBeenCalledWith(
            expect.stringContaining('no saved WhatsApp credentials'),
            'warning'
        );
    });

    it('retries a failing connection and reports the final failure', async () => {
        vi.useFakeTimers();
        mocks.whatsappService.start.mockRejectedValue(new Error('boom'));

        const { ctx } = await boot();
        await vi.advanceTimersByTimeAsync(3000);
        await vi.advanceTimersByTimeAsync(3000);
        await vi.advanceTimersByTimeAsync(3000);
        await vi.advanceTimersByTimeAsync(3000);

        expect(mocks.whatsappService.start).toHaveBeenCalledTimes(4);
        expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining('Retrying'), 'warning');
        expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining('Auto-connect failed after multiple attempts'), 'error');
    });
});
