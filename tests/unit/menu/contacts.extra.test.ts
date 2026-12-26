import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../../src/i18n.ts';
import { manageContactsList } from '../../../src/ui/menu/contacts.menu.ts';
import { makeCtx, makeEnv } from './menu-test-utils.ts';

vi.mock('../../../src/ui/menu/photo.helper.ts', () => ({
	showProfilePhoto: vi.fn().mockResolvedValue(null),
	saveProfilePicture: vi.fn()
}));

const BACK = () => t('menu.root.back');
const FILTER_PERSONAL = (n: number) => t('menu.contacts.filterPersonal', { count: n });
const FILTER_GROUP = (n: number) => t('menu.contacts.filterGroup', { count: n });
const FILTER_ALL = (n: number) => t('menu.contacts.filterAll', { count: n });

describe('contacts.menu — filters and unknown selection', () => {
	let env: ReturnType<typeof makeEnv>;
	let contactsService: any;

	beforeEach(() => {
		resetI18n();
		env = makeEnv();
		contactsService = env.whatsappService.getContactsService();
	});

	it('lists the group-participant contacts when that filter is chosen', async () => {
		const contact: any = { id: 'g@g.us', name: 'Participant' };
		(contactsService.getCount as any).mockReturnValue(4);
		(contactsService.getCountBySource as any)
			.mockReturnValueOnce(1)
			.mockReturnValueOnce(3);
		(contactsService.getContactsBySource as any).mockReturnValue([contact]);
		const ctx = makeCtx({
			selects: [FILTER_GROUP(3), BACK()],
			customResult: 'g@g.us'
		});

		await manageContactsList(ctx as any, env);

		expect(contactsService.getContactsBySource).toHaveBeenCalledWith('group');
	});

	it('uses every contact when the All filter is chosen', async () => {
		(contactsService.getCount as any).mockReturnValue(2);
		(contactsService.getCountBySource as any)
			.mockReturnValueOnce(1)
			.mockReturnValueOnce(1);
		(contactsService.getAllContacts as any).mockReturnValue([{ id: 'a@s.whatsapp.net', name: 'A' }]);
		const ctx = makeCtx({ selects: [FILTER_ALL(2), BACK()], customResult: 'a@s.whatsapp.net' });

		await manageContactsList(ctx as any, env);

		expect(contactsService.getAllContacts).toHaveBeenCalled();
	});

	it('returns to the filter list when the searchable dialog is cancelled', async () => {
		(contactsService.getCount as any).mockReturnValue(1);
		(contactsService.getCountBySource as any)
			.mockReturnValueOnce(1)
			.mockReturnValueOnce(0);
		(contactsService.getContactsBySource as any)
			.mockReturnValue([{ id: 'a@s.whatsapp.net', name: 'Ana' }]);
		const ctx = makeCtx({ selects: [FILTER_PERSONAL(1), BACK()], customResult: null });

		await manageContactsList(ctx as any, env);

		expect(env.openRootMenu).toHaveBeenCalled();
	});

	it('labels nameless contacts with notify, phone number or id', async () => {
		(contactsService.getCount as any).mockReturnValue(3);
		(contactsService.getCountBySource as any)
			.mockReturnValueOnce(3)
			.mockReturnValueOnce(0);
		(contactsService.getContactsBySource as any).mockReturnValue([
			{ id: 'a@s.whatsapp.net', notify: 'Anon' },
			{ id: 'b@s.whatsapp.net', phoneNumber: '+111' },
			{ id: 'c@s.whatsapp.net' }
		]);
		const ctx = makeCtx({ selects: [FILTER_PERSONAL(3), BACK()], customResult: null });

		await manageContactsList(ctx as any, env);

		expect(env.openRootMenu).toHaveBeenCalled();
	});

	it('opens the detail of a notify-only contact without a name line', async () => {
		(contactsService.getCount as any).mockReturnValue(1);
		(contactsService.getCountBySource as any)
			.mockReturnValueOnce(1)
			.mockReturnValueOnce(0);
		(contactsService.getContactsBySource as any)
			.mockReturnValue([{ id: 'a@s.whatsapp.net', notify: 'Anon' }]);
		const ctx = makeCtx({
			selects: [FILTER_PERSONAL(1), BACK(), BACK()],
			customResult: 'a@s.whatsapp.net'
		});

		await manageContactsList(ctx as any, env);

		const notified = (ctx.ui.notify as any).mock.calls.map((c: any[]) => c[0]).join('\n');
		expect(notified).toContain('Anon');
		expect(notified).not.toContain(t('menu.contacts.contact.name', { name: 'Anon' }));
	});

	it('opens the detail of an id-only contact', async () => {
		(contactsService.getCount as any).mockReturnValue(1);
		(contactsService.getCountBySource as any)
			.mockReturnValueOnce(1)
			.mockReturnValueOnce(0);
		(contactsService.getContactsBySource as any)
			.mockReturnValue([{ id: 'c@s.whatsapp.net' }]);
		const ctx = makeCtx({
			selects: [FILTER_PERSONAL(1), BACK(), BACK()],
			customResult: 'c@s.whatsapp.net'
		});

		await manageContactsList(ctx as any, env);

		const notified = (ctx.ui.notify as any).mock.calls.map((c: any[]) => c[0]).join('\n');
		expect(notified).toContain('ID: c@s.whatsapp.net');
	});

	it('returns to the list when the selected contact is not in the filtered set', async () => {
		(contactsService.getCount as any).mockReturnValue(1);
		(contactsService.getCountBySource as any)
			.mockReturnValueOnce(1)
			.mockReturnValueOnce(0);
		(contactsService.getAllContacts as any).mockReturnValue([{ id: 'a@s.whatsapp.net', name: 'A' }]);
		const ctx = makeCtx({
			selects: [FILTER_ALL(1), BACK()],
			customResult: 'stranger@s.whatsapp.net'
		});

		await manageContactsList(ctx as any, env);

		expect(env.openRootMenu).toHaveBeenCalled();
	});
});
