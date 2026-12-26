import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../../src/i18n.ts';
import { manageReplyGroups } from '../../../src/ui/menu/reply-groups.menu.ts';
import { makeCtx, makeEnv } from './menu-test-utils.ts';

const ADD = () => t('menu.replyGroups.addGroup');
const BACK = () => t('menu.root.back');

describe('reply-groups.menu — remaining branches', () => {
	let env: ReturnType<typeof makeEnv>;

	beforeEach(() => {
		resetI18n();
		env = makeEnv({
			sessionManager: {
				getReplyGroups: vi.fn().mockReturnValue([{ number: '120363@g.us', name: 'Famille' }]),
				getAllowedGroups: vi.fn().mockReturnValue([]),
				getAllowedGroup: vi.fn().mockReturnValue(undefined),
				isReplyEnabledGroup: vi.fn().mockReturnValue(false),
				addReplyGroup: vi.fn().mockResolvedValue(undefined),
				removeReplyGroup: vi.fn().mockResolvedValue(undefined)
			}
		});
	});

	it('reports a group that is already reply-enabled', async () => {
		(env.sessionManager.isReplyEnabledGroup as any).mockReturnValue(true);
		const ctx = makeCtx({ selects: [ADD()], inputs: ['999@g.us'] });

		await manageReplyGroups(ctx as any, env);

		expect(env.sessionManager.addReplyGroup).not.toHaveBeenCalled();
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			t('menu.replyGroups.alreadyAdded', { groupJid: '999@g.us' }),
			'info'
		);
	});

	it('removes a reply group after confirmation', async () => {
		const ctx = makeCtx({
			selects: ['Famille (120363@g.us)', t('menu.replyGroups.removeGroup'), t('menu.root.back')],
			confirms: [true]
		});

		await manageReplyGroups(ctx as any, env);

		expect(env.sessionManager.removeReplyGroup).toHaveBeenCalledWith('120363@g.us');
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			t('menu.replyGroups.removed', { displayName: 'Famille (120363@g.us)' }),
			'info'
		);
	});

	it('keeps the reply group when the removal is declined', async () => {
		const ctx = makeCtx({
			selects: ['Famille (120363@g.us)', t('menu.replyGroups.removeGroup'), t('menu.root.back')],
			confirms: [false]
		});

		await manageReplyGroups(ctx as any, env);

		expect(env.sessionManager.removeReplyGroup).not.toHaveBeenCalled();
	});

	it('returns to the list when the detail menu is left', async () => {
		const ctx = makeCtx({
			selects: ['Famille (120363@g.us)', t('menu.replyGroups.back'), t('menu.root.back')]
		});

		await manageReplyGroups(ctx as any, env);

		expect(env.openRootMenu).toHaveBeenCalled();
	});

	it('rejects a JID that is not a group', async () => {
		const ctx = makeCtx({ selects: [ADD()], inputs: ['+33684136128'] });

		await manageReplyGroups(ctx as any, env);

		expect(ctx.ui.notify).toHaveBeenCalledWith(t('menu.replyGroups.invalidGroup'), 'error');
	});

	it('adds a reply group carrying the known alias', async () => {
		(env.sessionManager.getAllowedGroup as any).mockReturnValue({ number: '999@g.us', name: 'Sport' });
		const ctx = makeCtx({ selects: [ADD()], inputs: ['999@g.us'] });

		await manageReplyGroups(ctx as any, env);

		expect(env.sessionManager.addReplyGroup).toHaveBeenCalledWith('999@g.us', 'Sport');
	});

	it('returns to the list when the choice matches no group', async () => {
		const ctx = makeCtx({ selects: ['Inconnu (999@g.us)', BACK()] });

		await manageReplyGroups(ctx as any, env);

		expect(env.openRootMenu).toHaveBeenCalledTimes(1);
	});
});
