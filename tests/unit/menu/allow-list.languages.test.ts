import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../../src/i18n.ts';
import { manageAllowList } from '../../../src/ui/menu/allow-list.menu.ts';
import { makeCtx, makeEnv } from './menu-test-utils.ts';

const BACK_DETAIL = () => t('menu.allowed.contact.back');
const BACK_LIST = () => t('menu.root.back');
const SET_LANGUAGES = () => t('menu.allowed.contact.setLanguages');
const CLEAR_LANGUAGES = () => t('menu.allowed.contact.clearLanguages');
const CONTACT_OPTION = 'Ana [+33684136128] (+33700000000)';

describe('allow-list.menu — contact languages and send number', () => {
	let env: ReturnType<typeof makeEnv>;

	beforeEach(() => {
		resetI18n();
		env = makeEnv({
			sessionManager: {
				getAllowList: vi.fn().mockReturnValue([
					{ number: '+33684136128', name: 'Ana', languages: 'fr', sendNumber: '+33700000000' }
				]),
				getAllowedContact: vi.fn().mockReturnValue(undefined),
				getUpdateList: vi.fn().mockReturnValue([]),
				isAllowedUpdateTarget: vi.fn().mockResolvedValue(false),
				setContactLanguages: vi.fn().mockResolvedValue(undefined),
				getContactLanguages: vi.fn().mockReturnValue('lo,en'),
				setAllowedContactAlias: vi.fn().mockResolvedValue(undefined),
				removeAllowedContactAlias: vi.fn().mockResolvedValue(undefined),
				setContactSendNumber: vi.fn().mockResolvedValue(undefined),
				removeContactSendNumber: vi.fn().mockResolvedValue(undefined),
				addNumber: vi.fn().mockResolvedValue(undefined),
				removeNumber: vi.fn().mockResolvedValue(undefined),
				addUpdateNumber: vi.fn().mockResolvedValue(undefined),
				removeUpdateNumber: vi.fn().mockResolvedValue(undefined)
			}
		});
	});

	it('offers the language and send-number actions of a rich contact', async () => {
		const ctx = makeCtx({
			selects: [
				CONTACT_OPTION,
				BACK_DETAIL(),
				BACK_LIST(),
			]
		});

		await manageAllowList(ctx as any, env);

		const offered = (ctx.ui.custom as any).mock.calls.length;
		expect(offered).toBeGreaterThan(1);
	});

	it('sets the languages and reports them back', async () => {
		const ctx = makeCtx({
			selects: [CONTACT_OPTION, SET_LANGUAGES(), BACK_DETAIL(), BACK_LIST()],
			inputs: ['lo en']
		});

		await manageAllowList(ctx as any, env);

		expect(env.sessionManager.setContactLanguages).toHaveBeenCalledWith('+33684136128', 'lo en');
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			t('menu.allowed.contact.languagesSet', { displayName: CONTACT_OPTION, languages: 'lo,en' }),
			'info'
		);
	});

	it('reports a cleared language list', async () => {
		(env.sessionManager.getContactLanguages as any).mockReturnValue('');
		const ctx = makeCtx({
			selects: [CONTACT_OPTION, CLEAR_LANGUAGES(), BACK_DETAIL(), BACK_LIST()]
		});

		await manageAllowList(ctx as any, env);

		expect(env.sessionManager.setContactLanguages).toHaveBeenCalledWith('+33684136128', '');
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			t('menu.allowed.contact.languagesCleared', { displayName: CONTACT_OPTION }),
			'info'
		);
	});

	it('stores an empty language list when the prompt is skipped', async () => {
		(env.sessionManager.getContactLanguages as any).mockReturnValue('');
		const ctx = makeCtx({
			selects: [CONTACT_OPTION, SET_LANGUAGES(), BACK_DETAIL(), BACK_LIST()],
			inputs: [undefined]
		});

		await manageAllowList(ctx as any, env);

		expect(env.sessionManager.setContactLanguages).toHaveBeenCalledWith('+33684136128', '');
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			t('menu.allowed.contact.languagesCleared', { displayName: CONTACT_OPTION }),
			'info'
		);
	});

	it('rejects an empty send-number answer', async () => {
		const ctx = makeCtx({
			selects: [CONTACT_OPTION, t('menu.allowed.contact.addNumber'), BACK_DETAIL(), BACK_LIST()],
			inputs: ['   ']
		});

		await manageAllowList(ctx as any, env);

		expect(env.sessionManager.setContactSendNumber).not.toHaveBeenCalled();
		expect(ctx.ui.notify).toHaveBeenCalledWith(t('menu.allowed.invalidNumber'), 'error');
	});

	it('removes the send number of a contact that has one', async () => {
		const ctx = makeCtx({
			selects: [
				CONTACT_OPTION,
				t('menu.allowed.contact.removeSendNumber'),
				BACK_DETAIL(),
				BACK_LIST()
			]
		});

		await manageAllowList(ctx as any, env);

		expect(env.sessionManager.removeContactSendNumber).toHaveBeenCalledWith('+33684136128');
	});
});
