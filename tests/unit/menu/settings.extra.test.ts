import { beforeEach, describe, expect, it } from 'vitest';
import { resetI18n, t } from '../../../src/i18n.ts';
import { manageSettings } from '../../../src/ui/menu/settings.menu.ts';
import { makeCtx, makeEnv } from './menu-test-utils.ts';

const FOOTER_FULL = () => t('menu.settings.footerModeFull');
const LOG_RETENTION = () => t('menu.settings.logRetention', { value: 7 });
const ASSISTANT_NAME = () => `${t('menu.settings.assistantName')}: Agent Pi`;

describe('settings.menu — remaining branches', () => {
	let env: ReturnType<typeof makeEnv>;

	beforeEach(() => {
		resetI18n();
		env = makeEnv();
	});

	it('toggles brand visibility on and reports Yes', async () => {
		(env.sessionManager.getBrandVisibility as any).mockReturnValue(false);
		const ctx = makeCtx({
			selects: [t('menu.settings.brandVisibilityNo'), t('menu.settings.back')]
		});

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setBrandVisibility).toHaveBeenCalledWith(true);
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			t('menu.settings.brandVisibilitySet', { value: 'Yes' }),
			'info'
		);
	});

	it('toggles auto-connect off and reports No', async () => {
		(env.sessionManager.getAutoConnect as any).mockReturnValue(true);
		const ctx = makeCtx({
			selects: [t('menu.settings.autoConnectYes'), t('menu.settings.back')]
		});

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setAutoConnect).toHaveBeenCalledWith(false);
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			t('menu.settings.autoConnectSet', { value: 'No' }),
			'info'
		);
	});

	it('toggles mark-incoming-as-read on and reports Yes', async () => {
		(env.sessionManager.getMarkIncomingAsRead as any).mockReturnValue(false);
		const ctx = makeCtx({
			selects: [t('menu.settings.markIncomingAsReadNo'), t('menu.settings.back')]
		});

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setMarkIncomingAsRead).toHaveBeenCalledWith(true);
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			t('menu.settings.markIncomingAsReadSet', { value: 'Yes' }),
			'info'
		);
	});

	it('renders an empty agent signature as (none)', async () => {
		(env.sessionManager.getAgentSignature as any).mockReturnValue('');
		const ctx = makeCtx({ selects: [t('menu.settings.back')] });

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setAgentSignature).not.toHaveBeenCalled();
		expect(ctx.ui.custom).toHaveBeenCalled();
	});

	it('ignores an empty log-max-size answer', async () => {
		const ctx = makeCtx({
			selects: [t('menu.settings.logMaxSize', { value: 5 }), t('menu.settings.back')],
			inputs: ['   ']
		});

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setLogMaxSizeMB).not.toHaveBeenCalled();
	});

	it('toggles the footer mode and reports the new value', async () => {
		const ctx = makeCtx({ selects: [FOOTER_FULL(), t('menu.settings.back')] });

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setFooterMode).toHaveBeenCalledWith('compact');
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			t('menu.settings.footerModeSet', { value: 'compact' }),
			'info'
		);
	});

	it('toggles back to the full footer from compact mode', async () => {
		(env.sessionManager.getFooterMode as any).mockReturnValue('compact');
		const ctx = makeCtx({ selects: [t('menu.settings.footerModeCompact'), t('menu.settings.back')] });

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setFooterMode).toHaveBeenCalledWith('full');
	});

	it('renames the assistant', async () => {
		const ctx = makeCtx({
			selects: [ASSISTANT_NAME(), t('menu.settings.back')],
			inputs: ['Carl']
		});

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setAssistantName).toHaveBeenCalledWith('Carl');
	});

	it('clamps the log retention to the supported range', async () => {
		const ctx = makeCtx({
			selects: [LOG_RETENTION(), t('menu.settings.back')],
			inputs: ['999']
		});

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setLogRetentionDays).toHaveBeenCalledWith(365);
	});

	it('rejects a non-numeric log retention', async () => {
		const ctx = makeCtx({
			selects: [LOG_RETENTION(), t('menu.settings.back')],
			inputs: ['beaucoup']
		});

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setLogRetentionDays).not.toHaveBeenCalled();
		expect(ctx.ui.notify).toHaveBeenCalledWith(t('menu.settings.logRetentionPrompt'), 'error');
	});

	it('ignores an empty log retention answer', async () => {
		const ctx = makeCtx({
			selects: [LOG_RETENTION(), t('menu.settings.back')],
			inputs: ['   ']
		});

		await manageSettings(ctx as any, env);

		expect(env.sessionManager.setLogRetentionDays).not.toHaveBeenCalled();
	});
});
