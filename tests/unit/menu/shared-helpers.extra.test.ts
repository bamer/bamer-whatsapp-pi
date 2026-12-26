import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../../src/i18n.ts';
import {
	formatHistoryOption,
	getConversationDisplayName,
	sendPromptedMenuMessage,
	sortContactsAlphabetically,
	toJid,
	truncate
} from '../../../src/ui/menu/shared.helpers.ts';

describe('shared.helpers — nameless and empty-value edges', () => {
	beforeEach(() => {
		resetI18n();
	});

	it('sorts nameless contacts by their number', () => {
		const sorted = sortContactsAlphabetically([
			{ number: '+222' } as any,
			{ number: '+111', name: 'Ana' } as any
		]);

		expect(sorted.map((c) => c.number)).toEqual(['+222', '+111']);
	});

	it('normalizes numbers without a plus sign', () => {
		expect(toJid('33684136128')).toBe('33684136128@s.whatsapp.net');
		expect(toJid('120363@g.us')).toBe('120363@g.us');
	});

	it('trims blank text to an empty string', () => {
		expect(truncate('   \n  ', 60)).toBe('');
	});

	it('labels a history entry without text', () => {
		const sessionManager = { getAssistantName: () => 'Agent Pi' } as any;

		const label = formatHistoryOption(sessionManager, 1_800_000_000_000, 'incoming', '   ');

		expect(label).toContain(t('menu.recents.history.noText'));
	});

	it('falls back to the bare JID when no display name exists', () => {
		const deps = {
			sessionManager: {
				getAllowedContact: vi.fn().mockReturnValue(undefined),
				getAllowedGroup: vi.fn().mockReturnValue(undefined)
			}
		} as any;

		expect(
			getConversationDisplayName(deps, { senderNumber: '33684136128@s.whatsapp.net' } as any)
		).toBe('33684136128@s.whatsapp.net');
	});
});

describe('sendPromptedMenuMessage — signature and result edges', () => {
	const makeDeps = (overrides: Record<string, any> = {}) => ({
		sessionManager: { getAgentSignature: vi.fn().mockReturnValue('π') },
		whatsappService: { sendMenuMessage: vi.fn().mockResolvedValue({ success: true, messageId: 'M1' }) },
		recentsService: { recordMessage: vi.fn().mockResolvedValue(undefined) },
		...overrides
	});

	const run = async (deps: any, appendPiSuffix: boolean, input = 'hello') => {
		const notify = vi.fn();
		const inputFn = vi.fn().mockResolvedValue(input);
		await sendPromptedMenuMessage(
			{ ui: { input: inputFn, notify } } as any,
			deps,
			{ displayName: 'Ana', senderNumber: '33684136128@s.whatsapp.net', appendPiSuffix }
		);
		return { notify, inputFn };
	};

	it('sends without the signature when the suffix is disabled', async () => {
		const deps = makeDeps();

		await run(deps, false);

		expect(deps.whatsappService.sendMenuMessage).toHaveBeenCalledWith(
			'33684136128@s.whatsapp.net', 'hello'
		);
	});

	it('sends plain text when the configured signature is empty', async () => {
		const deps = makeDeps({
			sessionManager: { getAgentSignature: vi.fn().mockReturnValue('') }
		});

		await run(deps, true);

		expect(deps.whatsappService.sendMenuMessage).toHaveBeenCalledWith(
			'33684136128@s.whatsapp.net', 'hello'
		);
	});

	it('stamps a pending id when the send reports no message id', async () => {
		const deps = makeDeps({
			whatsappService: { sendMenuMessage: vi.fn().mockResolvedValue({ success: true }) }
		});

		await run(deps, false);

		expect(deps.recentsService.recordMessage).toHaveBeenCalledWith(
			expect.objectContaining({ messageId: expect.stringMatching(/^\d+$/) })
		);
	});

	it('reports the unknown-error text when the failure carries none', async () => {
		const deps = makeDeps({
			whatsappService: { sendMenuMessage: vi.fn().mockResolvedValue({ success: false }) }
		});

		const { notify } = await run(deps, false);

		expect(notify).toHaveBeenCalledWith(
			expect.stringContaining('Unknown error'),
			'error'
		);
	});
});