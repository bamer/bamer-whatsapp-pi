import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../../src/i18n.ts';
import { manageAllowedGroups } from '../../../src/ui/menu/groups.menu.ts';
import { makeCtx, makeEnv } from './menu-test-utils.ts';

const BACK = () => t('menu.root.back');
const GROUP = { number: '120363409409770410@g.us', name: 'Family' };
const OPTION = 'Family (120363409409770410@g.us)';

describe('groups.menu — remaining branches', () => {
	let env: ReturnType<typeof makeEnv>;

	beforeEach(() => {
		resetI18n();
		env = makeEnv({
			sessionManager: {
				getAllowedGroups: vi.fn().mockReturnValue([GROUP]),
				getAllowedGroup: vi.fn().mockReturnValue(GROUP),
				getReplyGroups: vi.fn().mockReturnValue([]),
				isReplyEnabledGroup: vi.fn().mockReturnValue(false),
				addAllowedGroup: vi.fn().mockResolvedValue(undefined),
				removeAllowedGroup: vi.fn().mockResolvedValue(undefined),
				setAllowedGroupAlias: vi.fn().mockResolvedValue(undefined),
				removeAllowedGroupAlias: vi.fn().mockResolvedValue(undefined),
				getAllowedGroupLanguages: vi.fn().mockReturnValue(undefined),
				setAllowedGroupLanguages: vi.fn().mockResolvedValue(undefined),
				getUpdateList: vi.fn().mockReturnValue([]),
				isAllowedUpdateTarget: vi.fn().mockResolvedValue(false)
			},
			whatsappService: {
				getContactsService: vi.fn().mockReturnValue({
					getCount: vi.fn().mockReturnValue(0),
					getCountBySource: vi.fn().mockReturnValue(0),
					getContactsBySource: vi.fn().mockReturnValue([]),
					getAllContacts: vi.fn().mockReturnValue([]),
					getContact: vi.fn().mockReturnValue(undefined),
					fetchProfilePicture: vi.fn().mockResolvedValue(null)
				}),
				getSocket: vi.fn().mockReturnValue(undefined),
				sendMenuMessage: vi.fn().mockResolvedValue({ success: true, messageId: 'M1' }),
				fetchGroupSubject: vi.fn().mockResolvedValue('Family')
			}
		});
	});

	it('returns to the list when the choice matches no group', async () => {
		const ctx = makeCtx({ selects: ['Not a group', BACK()] });

		await manageAllowedGroups(ctx as any, env);

		expect(env.openRootMenu).toHaveBeenCalledTimes(1);
	});

	it('uses the JID as the display name of a nameless group photo', async () => {
		const anonGroup = { number: '120363409409770410@g.us' };
		(env.sessionManager.getAllowedGroups as any).mockReturnValue([anonGroup]);
		(env.sessionManager.getAllowedGroup as any).mockReturnValue(anonGroup);
		const ctx = makeCtx({
			selects: ['120363409409770410@g.us', t('menu.allowedGroups.group.photo'), BACK(), BACK()]
		});

		await manageAllowedGroups(ctx as any, env);

		expect(env.whatsappService.getContactsService().fetchProfilePicture)
			.toHaveBeenCalledWith('120363409409770410@g.us');
	});

	it('keeps the group when the removal confirmation is declined', async () => {
		const ctx = makeCtx({
			selects: [OPTION, t('menu.allowedGroups.group.removeGroup'), BACK(), BACK()],
			confirms: [false]
		});

		await manageAllowedGroups(ctx as any, env);

		expect(env.sessionManager.removeAllowedGroup).not.toHaveBeenCalled();
	});

	it('fetches the profile photo of the selected group', async () => {
		const ctx = makeCtx({
			selects: [OPTION, t('menu.allowedGroups.group.photo'), BACK(), BACK()]
		});

		await manageAllowedGroups(ctx as any, env);

		expect(env.whatsappService.getContactsService().fetchProfilePicture).toHaveBeenCalledWith(GROUP.number);
		expect(ctx.ui.notify).toHaveBeenCalled();
	});

	it('warns when the alias prompt is left empty', async () => {
		const ctx = makeCtx({
			selects: [OPTION, t('menu.allowedGroups.group.addAlias'), BACK(), BACK()],
			inputs: ['   ']
		});

		await manageAllowedGroups(ctx as any, env);

		expect(env.sessionManager.setAllowedGroupAlias).not.toHaveBeenCalled();
		expect(ctx.ui.notify).toHaveBeenCalledWith(t('menu.allowedGroups.pleaseEnterAlias'), 'error');
	});

	it('stores a typed alias', async () => {
		const ctx = makeCtx({
			selects: [OPTION, t('menu.allowedGroups.group.addAlias'), BACK(), BACK()],
			inputs: ['  Maison  ']
		});

		await manageAllowedGroups(ctx as any, env);

		expect(env.sessionManager.setAllowedGroupAlias).toHaveBeenCalledWith(GROUP.number, 'Maison');
	});
});
