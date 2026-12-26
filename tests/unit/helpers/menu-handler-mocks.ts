import { vi } from 'vitest';

/**
 * Shared doubles for the MenuHandler test files. Test files wire the view
 * mocks with `vi.mock(..., async () => (await import(...)).xModule)`.
 */

export const qrcodeTerminalMockModule = { generate: vi.fn() };

export const messageDetailMockModule = {
    showMessageDetailView: vi.fn().mockResolvedValue(undefined)
};

export const messageReplyMockModule = {
    showMessageReplyView: vi.fn().mockResolvedValue(undefined)
};

type SelectChoice = string | ((title: string, options: string[]) => string);

export const createContext = (choices: {
    selects?: SelectChoice[];
    inputs?: string[];
    confirms?: boolean[];
} = {}) => {
    const selects = [...(choices.selects ?? [])];
    const inputs = [...(choices.inputs ?? [])];
    const confirms = [...(choices.confirms ?? [])];

    const ui = {
        select: vi.fn(async (title: string, options: string[]) => {
                const choice = selects.shift();
                if (typeof choice === 'function') {
                    return choice(title, options);
                }
                return choice ?? 'Back';
            }),
            custom: vi.fn(async (factory: any) => {
                // Menus route selection through showWrappingSelect → ui.custom.
                // Drive the wrapping SelectList with the queued choice.
                let captured: any;
                const done = (v: any) => { captured = v; };
                const component = factory(null, { fg: (_r: string, s: string) => s, bold: (t: string) => t }, null, done);
                ((ui as any).components ??= []).push(component);
                (ui as any).lastComponent = component;
                const opts: string[] = component.__options ?? [];
                const choice = selects.shift();
                const label = typeof choice === 'function' ? choice('dialog', opts) : (choice ?? opts[opts.length - 1]);
                const idx = opts.indexOf(label);
                if (idx >= 0) component.__selectIndex?.(idx);
                else component.handleInput?.('\x1b'); // unknown label → cancel like ui.select default
                return captured;
            }),
            input: vi.fn(async () => inputs.shift() ?? ''),
            confirm: vi.fn(async () => confirms.shift() ?? false),
            notify: vi.fn()
    };
    return { ui };
};

export const createServices = () => {
    const whatsappService = {
        getEffectiveStatus: vi.fn().mockReturnValue('connected'),
        setQRCodeCallback: vi.fn(),
        start: vi.fn().mockResolvedValue(undefined),
        stop: vi.fn().mockResolvedValue(undefined),
        logout: vi.fn().mockResolvedValue(undefined),
        sendMenuMessage: vi.fn().mockResolvedValue({ success: true, messageId: 'MSG123' }),
        getSocket: vi.fn().mockReturnValue(undefined),
        fetchGroupSubject: vi.fn().mockResolvedValue(undefined),
        getContactsService: vi.fn().mockReturnValue({
            getCount: vi.fn().mockReturnValue(0),
            getCountBySource: vi.fn().mockReturnValue(0),
            getContactsBySource: vi.fn().mockReturnValue([]),
            getAllContacts: vi.fn().mockReturnValue([]),
            getContact: vi.fn().mockReturnValue(undefined),
            fetchProfilePicture: vi.fn().mockResolvedValue(null),
            fetchContactsFromGroups: vi.fn().mockResolvedValue({ groups: 0, contacts: 0 }),
            reclassifyContacts: vi.fn().mockReturnValue({ upgraded: 0, total: 0 })
        })
    };

    const sessionManager = {
        getStatus: vi.fn().mockReturnValue('connected'),
        isRegistered: vi.fn().mockResolvedValue(false),
        getAllowList: vi.fn().mockReturnValue([]),
        getUpdateList: vi.fn().mockReturnValue([]),
        addUpdateNumber: vi.fn().mockResolvedValue(undefined),
        removeUpdateNumber: vi.fn().mockResolvedValue(undefined),
        addNumber: vi.fn().mockResolvedValue(undefined),
        removeNumber: vi.fn().mockResolvedValue(undefined),
        setAllowedContactAlias: vi.fn().mockResolvedValue(undefined),
        removeAllowedContactAlias: vi.fn().mockResolvedValue(undefined),
        getAllowedGroups: vi.fn().mockReturnValue([]),
        getReplyGroups: vi.fn().mockReturnValue([]),
        isReplyEnabledGroup: vi.fn().mockReturnValue(false),
        addReplyGroup: vi.fn().mockResolvedValue(undefined),
        removeReplyGroup: vi.fn().mockResolvedValue(undefined),
        getAllowedGroup: vi.fn().mockReturnValue(undefined),
        addAllowedGroup: vi.fn().mockResolvedValue(undefined),
        removeAllowedGroup: vi.fn().mockResolvedValue(undefined),
        setAllowedGroupAlias: vi.fn().mockResolvedValue(undefined),
        removeAllowedGroupAlias: vi.fn().mockResolvedValue(undefined),
        getAllowedGroupReactionMode: vi.fn().mockReturnValue('active'),
        setAllowedGroupReactionMode: vi.fn().mockResolvedValue(undefined),
        getIgnoredNumbers: vi.fn().mockReturnValue([]),
        removeIgnoredNumber: vi.fn().mockResolvedValue(undefined),
        getAllowedContact: vi.fn().mockReturnValue(undefined),
        isAllowed: vi.fn().mockReturnValue(false),
        isAllowedGroup: vi.fn().mockReturnValue(false),
        isConversationAllowed: vi.fn().mockReturnValue(false),
        getAgentSignature: vi.fn().mockReturnValue('π'),
        isAllowedUpdateTarget: vi.fn().mockResolvedValue(false),
        getAssistantName: vi.fn().mockReturnValue('Agent Pi'),
        getBrandVisibility: vi.fn().mockReturnValue(true),
        setBrandVisibility: vi.fn().mockResolvedValue(undefined),
        getAutoConnect: vi.fn().mockReturnValue(false),
        setAutoConnect: vi.fn().mockResolvedValue(undefined),
        getMarkIncomingAsRead: vi.fn().mockReturnValue(true),
        setMarkIncomingAsRead: vi.fn().mockResolvedValue(undefined),
        getFooterMode: vi.fn().mockReturnValue('full'),
        setFooterMode: vi.fn().mockResolvedValue(undefined),
        getLogMaxSizeMB: vi.fn().mockReturnValue(5),
        setLogMaxSizeMB: vi.fn().mockResolvedValue(undefined),
        getLogRetentionDays: vi.fn().mockReturnValue(7),
        setLogRetentionDays: vi.fn().mockResolvedValue(undefined),
        getContactLanguages: vi.fn().mockReturnValue(undefined),
        setContactLanguages: vi.fn().mockResolvedValue(undefined),
        getAllowedGroupLanguages: vi.fn().mockReturnValue(undefined),
        setAllowedGroupLanguages: vi.fn().mockResolvedValue(undefined)
    };

    const recentsService = {
        getRecentConversations: vi.fn().mockResolvedValue([]),
        getConversationHistory: vi.fn().mockResolvedValue([]),
        recordMessage: vi.fn().mockResolvedValue(undefined)
    };

    return { whatsappService, sessionManager, recentsService };
};
