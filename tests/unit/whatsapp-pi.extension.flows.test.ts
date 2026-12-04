import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../src/i18n.ts';

const mocks = vi.hoisted(() => {
    const createSessionManager = () => ({
        ensureInitialized: vi.fn().mockResolvedValue(undefined),
        hasPersistedConfig: vi.fn().mockReturnValue(false),
        isRegistered: vi.fn().mockResolvedValue(true),
        setStatus: vi.fn().mockResolvedValue(undefined),
        markStatusUnowned: vi.fn(),
        getStatus: vi.fn().mockReturnValue('connected'),
        addNumber: vi.fn().mockResolvedValue(undefined),
        addAllowedGroup: vi.fn().mockResolvedValue(undefined),
        getAllowList: vi.fn().mockReturnValue([]),
        getAllowedGroups: vi.fn().mockReturnValue([]),
        getReplyGroups: vi.fn().mockReturnValue([]),
        isReplyEnabledGroup: vi.fn().mockReturnValue(true),
        getUpdateList: vi.fn().mockReturnValue([]),
        getAutoConnect: vi.fn().mockReturnValue(false),
        getMarkIncomingAsRead: vi.fn().mockReturnValue(true),
        getFooterMode: vi.fn().mockReturnValue("full"),
        isAllowedUpdateTarget: vi.fn().mockResolvedValue(true),
        setGroupJidForAuth: vi.fn(),
        getContactLanguages: vi.fn().mockReturnValue(undefined),
        getAllowedGroupLanguages: vi.fn().mockReturnValue(undefined),
        getAssistantName: vi.fn().mockReturnValue('Carl'),
        getLogMaxSizeMB: vi.fn().mockReturnValue(5),
        getLogRetentionDays: vi.fn().mockReturnValue(7)
    });

    const createWhatsAppService = () => ({
        setVerboseMode: vi.fn(),
        setStatusCallback: vi.fn(),
        setIncomingMessageRecorder: vi.fn(),
        setMessageCallback: vi.fn(),
        setGroupBinding: vi.fn(),
        getBoundGroupJid: vi.fn().mockReturnValue(null),
        getStatus: vi.fn().mockReturnValue('connected'),
        isVerbose: vi.fn().mockReturnValue(false),
        start: vi.fn().mockResolvedValue(undefined),
        stop: vi.fn().mockResolvedValue(undefined),
        detachRuntimeOnly: vi.fn(),
        adoptDetachedSocket: vi.fn().mockReturnValue(false),
        sendMessage: vi.fn().mockResolvedValue({ success: true, messageId: 'MSG123', attempts: 1 }),
        resolveOutboundRecipientJid: vi.fn((r: string) => r),
        getLastRemoteJid: vi.fn().mockReturnValue(null),
        getOperatorJid: vi.fn().mockReturnValue(''),
        getSocket: vi.fn().mockReturnValue(null),
        getGroupSubject: vi.fn().mockReturnValue(undefined),
        wasSentByExtension: vi.fn().mockReturnValue(false),
        getContactsService: vi.fn().mockReturnValue({ getContact: vi.fn() }),
        sendMediaMessage: vi.fn(),
        addGroupParticipants: vi.fn(),
        removeGroupParticipants: vi.fn(),
        markRead: vi.fn(),
        sendPresence: vi.fn().mockResolvedValue(undefined)
    });

    const createRecentsService = () => ({
        ensureInitialized: vi.fn().mockResolvedValue(undefined),
        recordMessage: vi.fn().mockResolvedValue(undefined),
        getRecentConversations: vi.fn().mockResolvedValue([])
    });

    return {
        sessionManager: createSessionManager(),
        whatsappService: createWhatsAppService(),
        recentsService: createRecentsService(),
        menuHandler: { handleCommand: vi.fn() },
        incomingMediaService: {
            process: vi.fn().mockResolvedValue({ text: 'plain text' })
        },
        extractIncomingText: vi.fn().mockReturnValue({ kind: 'text', text: 'plain text' }),
        reset() {
            this.sessionManager = createSessionManager();
            this.whatsappService = createWhatsAppService();
            this.recentsService = createRecentsService();
            this.menuHandler = { handleCommand: vi.fn() };
            this.incomingMediaService = { process: vi.fn().mockResolvedValue({ text: 'plain text' }) };
            this.extractIncomingText = vi.fn().mockReturnValue({ kind: 'text', text: 'plain text' });
        }
    };
});

vi.mock('../../src/services/session.manager.ts', () => ({
    SessionManager: Object.assign(vi.fn(function () { return mocks.sessionManager; }), {
        isGroupJid: (jid: string) => jid.endsWith('@g.us')
    })
}));
vi.mock('../../src/services/whatsapp.service.ts', () => ({
    WhatsAppService: vi.fn(function () { return mocks.whatsappService; })
}));
vi.mock('../../src/services/recents.service.ts', async (importOriginal) => ({
    ...(await importOriginal() as Record<string, unknown>),
    RecentsService: vi.fn(function () { return mocks.recentsService; })
}));
vi.mock('../../src/services/audio.service.ts', () => ({
    AudioService: vi.fn(function () { return {}; })
}));
vi.mock('../../src/ui/menu.handler.ts', () => ({
    MenuHandler: vi.fn(function () { return mocks.menuHandler; })
}));
vi.mock('../../src/services/incoming-message.resolver.ts', () => ({
    extractIncomingText: (...args: unknown[]) => mocks.extractIncomingText(...args)
}));
vi.mock('../../src/services/incoming-media.service.ts', () => ({
    IncomingMediaService: vi.fn(function () { return mocks.incomingMediaService; })
}));

type PiHandler = (event: any, ctx: any) => Promise<void>;

const createMockPi = () => {
    const handlers = new Map<string, PiHandler>();
    const tools = new Map<string, any>();
    return {
        handlers,
        tools,
        registerFlag: vi.fn(),
        on: vi.fn((name: string, handler: PiHandler) => handlers.set(name, handler)),
        registerCommand: vi.fn(),
        registerTool: vi.fn((tool: { name: string }) => tools.set(tool.name, tool)),
        getFlag: vi.fn().mockReturnValue(false),
        appendEntry: vi.fn(),
        exec: vi.fn().mockResolvedValue({ code: 0 }),
        sendUserMessage: vi.fn(),
        sendMessage: vi.fn(),
        registerMessageRenderer: vi.fn(),
        registerEntryRenderer: vi.fn(),
    };
};

const createMockContext = () => ({
    ui: {
        setStatus: vi.fn(),
        notify: vi.fn()
    },
    sessionManager: {
        getEntries: vi.fn().mockReturnValue([])
    },
    compact: vi.fn(),
    abort: vi.fn()
});

const loadExtension = async () => {
    vi.resetModules();
    const module = await import('../../bamer-whatsapp-pi.ts');
    return module.default;
};

describe('whatsapp-pi — message callback & session events', () => {
    let pi: ReturnType<typeof createMockPi>;
    let messageCallback: ((m: any) => Promise<void>) | undefined;

    const boot = async () => {
        const registerExtension = await loadExtension();
        pi = createMockPi();
        registerExtension(pi as any);
        messageCallback = mocks.whatsappService.setMessageCallback.mock.calls[0][0];
    };

    const dm = (text: string, extra: Record<string, any> = {}) => ({
        messages: [{
            key: { remoteJid: '33684136128@s.whatsapp.net', id: 'M1', ...(extra.key ?? {}) },
            message: { conversation: text },
            pushName: 'Ben',
            ...(extra.top ?? {})
        }]
    });

    beforeEach(async () => {
        resetI18n();
        vi.stubEnv('WHATSAPP_PI_LOCALE', '');
        mocks.reset();
        vi.clearAllMocks();
        mocks.incomingMediaService.process.mockImplementation(async (resolved: any) => ({ text: resolved.text }));
        mocks.extractIncomingText.mockImplementation((message: any) => ({
            kind: 'text',
            text: message?.conversation ?? message?.extendedTextMessage?.text ?? ''
        }));
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await boot();
    });

    const lastSentText = (): string => {
        const calls = pi.sendUserMessage.mock.calls;
        return calls[calls.length - 1][0];
    };

    const lastEchoText = (): string => {
        const calls = pi.appendEntry.mock.calls;
        return calls[calls.length - 1][1].content;
    };

    it('adds a [speaks: …] language tag from the stored contact hint', async () => {
        mocks.sessionManager.getContactLanguages.mockReturnValue('lo,en');

        await messageCallback!(dm('hello there', { key: { id: 'L1' } }));

        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining('[speaks: Lao, English]'),
            expect.anything()
        );
    });

    it('detects the language from the text when no hint is stored', async () => {
        await messageCallback!(dm('ສະບາຍດີ', { key: { id: 'L2' } }));

        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining('[speaks: Lao]'),
            expect.anything()
        );
    });

    it('adds a [group language: …] tag when the group has stored languages', async () => {
        mocks.sessionManager.getAllowedGroupLanguages.mockReturnValue('fr');

        await messageCallback!(dm('bonjour', {
            key: { remoteJid: '120363409409770410@g.us', id: 'L3' }
        }));

        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining('[group language: French]'),
            expect.anything()
        );
    });

    it('formats an incoming DM with the standard header', async () => {
        await messageCallback!(dm('couleur du ciel ?'));

        const sent = lastSentText();
        expect(sent).toContain('Direct message from Ben (33684136128):');
        expect(sent).toContain('couleur du ciel ?');
        expect(mocks.whatsappService.markRead).toHaveBeenCalled();
        expect(mocks.whatsappService.sendPresence).toHaveBeenCalledWith(expect.anything(), 'composing');
    });

    it('does not mark incoming messages as read when the preference is disabled', async () => {
        mocks.sessionManager.getMarkIncomingAsRead.mockReturnValue(false);

        await messageCallback!(dm('sans accusé de lecture'));

        expect(mocks.whatsappService.markRead).not.toHaveBeenCalled();
        expect(pi.sendUserMessage).toHaveBeenCalled();
    });

    it('formats fromMe messages as "sent to <looked-up name>"', async () => {
        mocks.sessionManager.getAllowList.mockReturnValue([
            { number: '+33684136128', name: 'Patrice' }
        ]);

        await messageCallback!(dm('photo envoyée', { key: { fromMe: true } }));

        const sent = lastEchoText();
        expect(sent).toContain('Ben [you] sent to Patrice (DM):');
        expect(sent).not.toContain('Message from');
        // Outgoing echoes must NOT trigger an assistant turn.
        expect(pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it('adds a media indicator for fromMe image messages', async () => {
        mocks.extractIncomingText.mockReturnValue({ kind: 'image', text: 'Photo' });
        mocks.incomingMediaService.process.mockResolvedValue({ text: 'Photo' });

        await messageCallback!(dm('Photo', { key: { fromMe: true } }));

        expect(lastEchoText()).toContain('📷 Photo');
    });

    it('formats operator messages with the [Operator] prefix', async () => {
        mocks.whatsappService.getOperatorJid.mockReturnValue('33684136128@s.whatsapp.net');

        await messageCallback!(dm('ordre du jour'));

        expect(lastSentText()).toContain('[Operator] Ben (33684136128):');
    });

    it('formats group messages with participant and group JID', async () => {
        const payload = {
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '56242697425006@lid',
                    id: 'M2'
                },
                message: { conversation: 'salut la team' },
                pushName: 'Sebastian'
            }]
        };

        await messageCallback!(payload);

        const sent = lastSentText();
        expect(sent).toContain('Message from Sebastian (56242697425006@lid) in group 120363409409770410@g.us (group):');
    });

    it('prefers the real WhatsApp group subject over the stored alias', async () => {
        mocks.whatsappService.getGroupSubject.mockReturnValue('My py group');

        await messageCallback!({
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '56242697425006@lid',
                    id: 'M3'
                },
                message: { conversation: 'salut' },
                pushName: 'Sebastian'
            }]
        });

        expect(lastSentText()).toContain('in group My py group (group):');
    });

    it('does NOT double-display own group messages (echo only when display-only)', async () => {
        await messageCallback!({
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '33684136128:0@s.whatsapp.net',
                    fromMe: true,
                    id: 'M5'
                },
                message: { conversation: 'message unique' },
                pushName: 'Ben'
            }]
        });

        // The prompt path shows it once; the echo entry must not duplicate it.
        expect(pi.appendEntry).not.toHaveBeenCalled();
        expect(pi.sendUserMessage).toHaveBeenCalledTimes(1);
    });

    it('triggers an assistant turn for own messages sent to an allowed group', async () => {
        await messageCallback!({
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '33684136128:0@s.whatsapp.net',
                    fromMe: true,
                    id: 'M4'
                },
                message: { conversation: 'que réponds-tu ?' },
                pushName: 'Ben'
            }]
        });

        // Shown ONCE, as the user prompt itself (no separate echo entry —
        // that used to display the message twice in the transcript).
        expect(pi.appendEntry).not.toHaveBeenCalled();
        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining(
                'Ben [you, from your phone] sent to 120363409409770410@g.us (group):'
            ),
            { deliverAs: 'followUp' }
        );
        expect(pi.sendUserMessage).toHaveBeenCalledWith(
            expect.stringContaining('que réponds-tu ?'),
            { deliverAs: 'followUp' }
        );
    });

    it('does not trigger a turn for messages sent by the extension itself', async () => {
        mocks.whatsappService.wasSentByExtension.mockReturnValue(true);

        await messageCallback!({
            messages: [{
                key: {
                    remoteJid: '120363409409770410@g.us',
                    participant: '33684136128:44@s.whatsapp.net',
                    fromMe: true,
                    id: 'M5'
                },
                message: { conversation: 'infos du jour' }
            }]
        });

        // Echo shown with the assistant label...
        const sent = lastEchoText();
        expect(sent).toContain('[assistant (extension)] sent to');
        // ...but NO user prompt: re-running on its own output is useless.
        expect(pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it('sends image messages with an image content block', async () => {
        mocks.incomingMediaService.process.mockResolvedValue({
            text: 'voici la photo',
            imageBuffer: Buffer.from('imgbytes'),
            imageMimeType: 'image/jpeg'
        });

        await messageCallback!(dm('regarde'));

        const call = pi.sendUserMessage.mock.calls[pi.sendUserMessage.mock.calls.length - 1];
        const blocks = call[0];
        expect(blocks[0].text).toContain('Direct message from Ben');
        expect(blocks[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
    });

    it('logs system messages without injecting them into the session', async () => {
        mocks.extractIncomingText.mockReturnValue({ kind: 'system', text: '[History sync]' });

        await messageCallback!(dm('ignored'));

        expect(pi.sendUserMessage).not.toHaveBeenCalled();
    });

    it('handles /compact by compacting and confirming', async () => {
        const ctx = createMockContext();
        await pi.handlers.get('session_start')!({}, ctx);

        await messageCallback!(dm('/compact'));

        expect(ctx.compact).toHaveBeenCalled();
        expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith(
            '33684136128@s.whatsapp.net', expect.stringContaining('compacted')
        );
        // The message is injected first, then the command short-circuits the flow.
    });

    it('handles /abort by aborting and confirming', async () => {
        const ctx = createMockContext();
        await pi.handlers.get('session_start')!({}, ctx);

        await messageCallback!(dm('/ABORT'));

        expect(ctx.abort).toHaveBeenCalled();
        expect(mocks.whatsappService.sendMessage).toHaveBeenCalledWith(
            '33684136128@s.whatsapp.net', expect.stringContaining('Aborted')
        );
    });

    describe('session lifecycle', () => {
        it('wires the incoming recorder into the recents service', async () => {
            const ctx = createMockContext();
            await pi.handlers.get('session_start')!({}, ctx);

            const recorder = mocks.whatsappService.setIncomingMessageRecorder.mock.calls[0][0];
            await recorder({
                id: 'REC1',
                remoteJid: '33684136128@s.whatsapp.net',
                pushName: 'Ben',
                text: 'hello',
                timestamp: 123
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith({
                messageId: 'REC1',
                senderNumber: '+33684136128',
                senderName: 'Ben',
                text: 'hello',
                direction: 'incoming',
                timestamp: 123
            });
        });

        it('records own-phone messages as outgoing and keeps the contact name', async () => {
            const ctx = createMockContext();
            await pi.handlers.get('session_start')!({}, ctx);

            const recorder = mocks.whatsappService.setIncomingMessageRecorder.mock.calls[0][0];
            await recorder({
                id: 'REC3',
                remoteJid: '129776916394021@s.whatsapp.net',
                pushName: 'Ben',
                text: 'sent from my phone',
                timestamp: 789,
                fromMe: true
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith({
                messageId: 'REC3',
                senderNumber: '+129776916394021',
                senderName: undefined,
                text: 'sent from my phone',
                direction: 'outgoing',
                timestamp: 789
            });
        });

        it('records group messages in the recorder with the group JID as sender', async () => {
            const ctx = createMockContext();
            await pi.handlers.get('session_start')!({}, ctx);

            const recorder = mocks.whatsappService.setIncomingMessageRecorder.mock.calls[0][0];
            await recorder({
                id: 'REC2',
                remoteJid: '120363409409770410@g.us',
                pushName: undefined,
                text: 'group msg',
                timestamp: 456
            });

            expect(mocks.recentsService.recordMessage).toHaveBeenCalledWith(
                expect.objectContaining({ senderNumber: '120363409409770410@g.us' })
            );
        });

        it('restores allow list and groups from the saved session state', async () => {
            const ctx = createMockContext();
            ctx.sessionManager.getEntries.mockReturnValue([
                {
                    type: 'custom',
                    customType: 'whatsapp-state',
                    data: {
                        status: 'connected',
                        allowList: ['+33684136128', { number: '+157831491797218', name: 'Patrice' }],
                        allowedGroups: [{ number: '120363409409770410@g.us', name: 'Family' }]
                    }
                }
            ]);

            await pi.handlers.get('session_start')!({}, ctx);

            expect(mocks.sessionManager.addNumber).toHaveBeenCalledWith('+33684136128', undefined);
            expect(mocks.sessionManager.addNumber).toHaveBeenCalledWith('+157831491797218', 'Patrice');
            expect(mocks.sessionManager.addAllowedGroup).toHaveBeenCalledWith(
                '120363409409770410@g.us', 'Family'
            );
        });

        it('does not replay the session allow list when config.json already exists', async () => {
            // Regression: the saved session entry used to be replayed over the
            // on-disk config on every restart, resurrecting contacts the user
            // had removed (and stale fixtures) forever.
            mocks.sessionManager.hasPersistedConfig.mockReturnValue(true);
            const ctx = createMockContext();
            ctx.sessionManager.getEntries.mockReturnValue([
                {
                    type: 'custom',
                    customType: 'whatsapp-state',
                    data: {
                        status: 'connected',
                        allowList: ['+1234567890', { number: '+99999999999', name: 'Ghost' }],
                        allowedGroups: [{ number: '120363012345@g.us', name: 'Stale' }]
                    }
                }
            ]);

            await pi.handlers.get('session_start')!({}, ctx);

            expect(mocks.sessionManager.addNumber).not.toHaveBeenCalledWith('+1234567890', undefined);
            expect(mocks.sessionManager.addNumber).not.toHaveBeenCalledWith('+99999999999', 'Ghost');
            expect(mocks.sessionManager.addAllowedGroup).not.toHaveBeenCalledWith(
                '120363012345@g.us', 'Stale'
            );
        });

        it('downgrades a restored connected status when auto-connect is off', async () => {
            const ctx = createMockContext();
            ctx.sessionManager.getEntries.mockReturnValue([
                { type: 'custom', customType: 'whatsapp-state', data: { status: 'connected' } }
            ]);
            mocks.sessionManager.getAutoConnect.mockReturnValue(false);

            await pi.handlers.get('session_start')!({}, ctx);

            expect(mocks.sessionManager.markStatusUnowned).toHaveBeenCalledWith('disconnected');
        });

        it('session_shutdown with reason quit stops the WhatsApp service', async () => {
            const ctx = createMockContext();

            await pi.handlers.get('session_shutdown')!({ reason: 'quit' }, ctx);

            expect(mocks.whatsappService.stop).toHaveBeenCalled();
        });

        it('session_shutdown on reload keeps the live connection instead of stopping it', async () => {
            const ctx = createMockContext();

            await pi.handlers.get('session_shutdown')!({ reason: 'reload' }, ctx);

            // A reload tears down the runtime, not the process: dropping the
            // socket here is what disconnected WhatsApp "for no reason".
            expect(mocks.whatsappService.detachRuntimeOnly).toHaveBeenCalled();
            expect(mocks.whatsappService.stop).not.toHaveBeenCalled();
        });

        it.each(['new', 'resume', 'fork'])('session_shutdown on %s keeps the connection', async (reason) => {
            const ctx = createMockContext();

            await pi.handlers.get('session_shutdown')!({ reason }, ctx);

            expect(mocks.whatsappService.detachRuntimeOnly).toHaveBeenCalled();
            expect(mocks.whatsappService.stop).not.toHaveBeenCalled();
        });

        it('session_start adopts a socket parked by a previous runtime', async () => {
            mocks.sessionManager.isRegistered.mockResolvedValue(true);
            mocks.sessionManager.getAutoConnect.mockReturnValue(true);
            mocks.whatsappService.adoptDetachedSocket.mockReturnValue(true);
            const ctx = createMockContext();

            await pi.handlers.get('session_start')!({}, ctx);

            expect(mocks.whatsappService.adoptDetachedSocket).toHaveBeenCalled();
            // Adoption must not trigger a fresh connect (which would drop it).
            expect(mocks.whatsappService.start).not.toHaveBeenCalled();
        });

        it('footer status shows the chat count when connected', async () => {
            mocks.sessionManager.getAllowList.mockReturnValue([{ number: '+111' }]);
            mocks.sessionManager.getAllowedGroups.mockReturnValue([{ number: 'g@g.us' }]);
            const ctx = createMockContext();

            await pi.handlers.get('session_start')!({}, ctx);

            // Drive the registered status callback with a connected status.
            const statusCb = mocks.whatsappService.setStatusCallback.mock.calls[0][0];
            (ctx.ui.setStatus as any).mockClear();
            statusCb(t('service.whatsapp.connected'));

            const last = (ctx.ui.setStatus as any).mock.calls.at(-1)[1];
            expect(last).toContain('2 chats');
        });

        it('footer status shows "No chats" when no lists are configured', async () => {
            const ctx = createMockContext();

            await pi.handlers.get('session_start')!({}, ctx);

            const statusCb = mocks.whatsappService.setStatusCallback.mock.calls[0][0];
            (ctx.ui.setStatus as any).mockClear();
            statusCb(t('service.whatsapp.connected'));

            expect((ctx.ui.setStatus as any).mock.calls.at(-1)[1]).toContain('No chats');
        });

        it('footer passes non-connected statuses through unchanged', async () => {
            const ctx = createMockContext();

            await pi.handlers.get('session_start')!({}, ctx);

            const statusCb = mocks.whatsappService.setStatusCallback.mock.calls[0][0];
            (ctx.ui.setStatus as any).mockClear();
            statusCb('| WhatsApp: Disconnected');

            expect((ctx.ui.setStatus as any).mock.calls.at(-1)[1]).toBe('| WhatsApp: Disconnected');
        });
    });
    describe('history-only conversations', () => {
        it('displays a DM with date and minutes without triggering a turn or typing', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(false);
            await messageCallback!(dm('historique', { key: { id: 'H1' }, top: { messageTimestamp: 1795310337 } }));
            expect(lastEchoText()).toMatch(/^\[\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\] Direct message from Ben/);
            expect(lastEchoText()).toContain('historique');
            expect(pi.sendUserMessage).not.toHaveBeenCalled();
            expect(mocks.whatsappService.sendPresence).not.toHaveBeenCalledWith(expect.anything(), 'composing');
        });

        it('displays an allowed group message without triggering a turn when replies are disabled', async () => {
            mocks.sessionManager.isReplyEnabledGroup.mockReturnValue(false);
            await messageCallback!(dm('message famille', {
                key: { remoteJid: '33783420742-1540048029@g.us', id: 'H2' }
            }));
            expect(lastEchoText()).toContain('message famille');
            expect(pi.sendUserMessage).not.toHaveBeenCalled();
            expect(mocks.whatsappService.sendPresence).not.toHaveBeenCalledWith(expect.anything(), 'composing');
        });

        it('renders history-only images locally without sending them to the model', async () => {
            mocks.sessionManager.isAllowedUpdateTarget.mockResolvedValue(false);
            mocks.incomingMediaService.process.mockResolvedValue({
                text: '[Image]',
                imageBuffer: Buffer.from('imgbytes'),
                imageMimeType: 'image/jpeg',
                savedMediaPath: '/tmp/history-image.jpg'
            });
            await messageCallback!(dm('photo', { key: { id: 'H3' } }));
            expect(pi.appendEntry).toHaveBeenCalledWith('whatsapp-photo', {
                path: '/tmp/history-image.jpg',
                mimeType: 'image/jpeg'
            });
            expect(lastEchoText()).toContain('[Image]');
            expect(pi.sendUserMessage).not.toHaveBeenCalled();
        });

        it('adds the timestamp to reply-enabled prompts too', async () => {
            await messageCallback!(dm('avec date', { key: { id: 'H4' }, top: { messageTimestamp: 1795310337 } }));
            expect(lastSentText()).toMatch(/^\[\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\] Direct message from Ben/);
        });
    });
});