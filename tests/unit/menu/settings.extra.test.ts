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
