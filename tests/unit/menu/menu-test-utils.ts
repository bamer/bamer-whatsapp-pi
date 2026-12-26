import { vi } from 'vitest';
import type { MenuEnv } from '../../../src/ui/menu/menu-context.js';

export type SelectChoice = string | ((title: string, options: string[]) => string);


export function makeCtx(choices: {
	selects?: SelectChoice[];
	inputs?: (string | undefined)[];
	confirms?: boolean[];
	customResult?: string | null;
} = {}) {
	const selects = [...(choices.selects ?? [])];
	const inputs = [...(choices.inputs ?? [])];
	const confirms = [...(choices.confirms ?? [])];

	return {
		ui: {
			select: vi.fn(async (title: string, options: string[]) => {
				// Legacy mock: menus now route through custom() (showWrappingSelect).
				const choice = selects.shift();
				if (typeof choice === 'function') return choice(title, options);
				return choice ?? options[options.length - 1];
			}),
			input: vi.fn(async () => inputs.shift()),
			confirm: vi.fn(async () => confirms.shift() ?? false),
			notify: vi.fn(),
			setStatus: vi.fn(),
			custom: vi.fn(async (factory: any) => {
				let captured: any;
				const done = (v: any) => { captured = v; };
				const component = factory(null, { fg: (_r: string, s: string) => s, bold: (t: string) => t }, null, done);
				// Two dialog families route through custom():
				// 1. showWrappingSelect — SelectList with handleInput only; the
				//    choice comes from the selects queue (same as ui.select before).
				// 2. SearchableContactList — exposes onSelect/onCancel directly.
				// A queued customResult only acts on the family that supports it;
				// the wrapping select keeps consuming the selects queue.
				if (typeof choices.customResult === 'string' && component.onSelect) {
					component.onSelect({ value: choices.customResult, label: '', description: '' });
					return captured;
				}
				if (choices.customResult === null && component.onCancel) {
					component.onCancel();
					return captured;
				}
				// Wrapping select: navigate to the queued choice and press Enter.
				// Default (no queued choice) mirrors ui.select: last option (Back).
				const opts: string[] = component.__options ?? [];
				const choice = selects.shift();
				const label = typeof choice === 'function'
					? choice('custom-dialog', opts)
					: (choice ?? opts[opts.length - 1]);
				const idx = opts.indexOf(label);
				if (idx >= 0) component.__selectIndex?.(idx);
				else if (choice !== undefined) done(label); // unknown-but-explicit choice (legacy select semantics)
				else component.handleInput?.('\x1b');
				return captured;
			})
		}
	};
}

export function makeEnv(overrides: Record<string, any> = {}): MenuEnv {
	return {
		pi: {
			appendEntry: vi.fn(),
			sendUserMessage: vi.fn().mockResolvedValue(undefined)
		},
		whatsappService: {
			getContactsService: vi.fn().mockReturnValue({
				getCount: vi.fn().mockReturnValue(0),
				getCountBySource: vi.fn().mockReturnValue(0),
				getContactsBySource: vi.fn().mockReturnValue([]),
				getAllContacts: vi.fn().mockReturnValue([]),
				getContact: vi.fn().mockReturnValue(undefined),
				fetchProfilePicture: vi.fn().mockResolvedValue(null),
				fetchContactsFromGroups: vi.fn().mockResolvedValue({ groups: 0, contacts: 0 }),
				reclassifyContacts: vi.fn().mockReturnValue({ upgraded: 0, total: 0 })
			}),
			getSocket: vi.fn().mockReturnValue(undefined),
			sendMenuMessage: vi.fn().mockResolvedValue({ success: true, messageId: 'M1' }),
			fetchGroupSubject: vi.fn().mockResolvedValue(undefined)
		},
		sessionManager: {
			getBrandVisibility: vi.fn().mockReturnValue(true),
			setBrandVisibility: vi.fn().mockResolvedValue(undefined),
			getAutoConnect: vi.fn().mockReturnValue(false),
			getFooterMode: vi.fn().mockReturnValue("full"),
			setFooterMode: vi.fn().mockResolvedValue(undefined),
			setAutoConnect: vi.fn().mockResolvedValue(undefined),
			getMarkIncomingAsRead: vi.fn().mockReturnValue(true),
			setMarkIncomingAsRead: vi.fn().mockResolvedValue(undefined),
			getAssistantName: vi.fn().mockReturnValue('Agent Pi'),
			setAssistantName: vi.fn().mockResolvedValue(undefined),
			getAgentSignature: vi.fn().mockReturnValue('π'),
			setAgentSignature: vi.fn().mockResolvedValue(undefined),
			getLogMaxSizeMB: vi.fn().mockReturnValue(5),
			setLogMaxSizeMB: vi.fn().mockResolvedValue(undefined),
			getLogRetentionDays: vi.fn().mockReturnValue(7),
			setLogRetentionDays: vi.fn().mockResolvedValue(undefined),
			isAllowedUpdateTarget: vi.fn().mockResolvedValue(false),
			isConversationAllowed: vi.fn().mockReturnValue(true),
			getAllowedContact: vi.fn().mockReturnValue(undefined),
			getAllowedGroup: vi.fn().mockReturnValue(undefined),
			getUpdateList: vi.fn().mockReturnValue([]),
			addUpdateNumber: vi.fn().mockResolvedValue(undefined),
			removeUpdateNumber: vi.fn().mockResolvedValue(undefined),
			getAllowedGroups: vi.fn().mockReturnValue([]),
			addAllowedGroup: vi.fn().mockResolvedValue(undefined),
			removeAllowedGroup: vi.fn().mockResolvedValue(undefined),
			setAllowedGroupAlias: vi.fn().mockResolvedValue(undefined),
			removeAllowedGroupAlias: vi.fn().mockResolvedValue(undefined),
			getAllowList: vi.fn().mockReturnValue([]),
			addNumber: vi.fn().mockResolvedValue(undefined),
			removeNumber: vi.fn().mockResolvedValue(undefined),
			setAllowedContactAlias: vi.fn().mockResolvedValue(undefined),
			removeAllowedContactAlias: vi.fn().mockResolvedValue(undefined),
			setContactSendNumber: vi.fn().mockResolvedValue(undefined),
			removeContactSendNumber: vi.fn().mockResolvedValue(undefined)
		},
		recentsService: {
			getRecentConversations: vi.fn().mockResolvedValue([]),
			getConversationHistory: vi.fn().mockResolvedValue([]),
			recordMessage: vi.fn().mockResolvedValue(undefined)
		},
		openRootMenu: vi.fn().mockResolvedValue(undefined),
		...overrides
	} as unknown as MenuEnv;
}
