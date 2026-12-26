import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactsService } from '../../src/services/contacts.service.ts';
import { CONTACTS_PATH, f, makeSocket } from './helpers/contacts-mocks.ts';

vi.mock('fs/promises', async () => (await import('./helpers/contacts-mocks.ts')).fsPromisesMockModule);
vi.mock('../../src/services/storage-path.ts', async () => (await import('./helpers/contacts-mocks.ts')).storagePathMockModule);
describe('ContactsService', () => {
    let service: ContactsService;

    beforeEach(() => {
        vi.clearAllMocks();
        f.readFile.mockRejectedValue(new Error('not found'));
        f.writeFile.mockResolvedValue(undefined);
        f.mkdir.mockResolvedValue(undefined);
        service = new ContactsService(CONTACTS_PATH);
    });
    describe('load', () => {
        it('starts fresh when no contacts file exists', async () => {
            await service.load();

            expect(service.getCount()).toBe(0);
            expect(f.fileLog).toHaveBeenCalledWith('[Contacts] no contacts file yet — starting fresh');
        });

        it('loads contacts from disk', async () => {
            f.readFile.mockResolvedValue(JSON.stringify({
                '5511999998888@s.whatsapp.net': { id: '5511999998888@s.whatsapp.net', name: 'Ana', source: 'addressbook' }
            }));

            await service.load();

            expect(service.getCount()).toBe(1);
            expect(service.getContact('5511999998888@s.whatsapp.net')?.name).toBe('Ana');
        });

        it('tolerates malformed JSON', async () => {
            f.readFile.mockResolvedValue('{not json');

            await expect(service.load()).resolves.toBeUndefined();
            expect(service.getCount()).toBe(0);
        });
    });

    describe('attach — socket event handlers', () => {
        it('registers the three event listeners', () => {
            const socket = makeSocket();
            service.attach(socket as any);

            expect(socket.ev.on).toHaveBeenCalledTimes(3);
            expect(socket.handlers.has('contacts.upsert')).toBe(true);
            expect(socket.handlers.has('contacts.update')).toBe(true);
            expect(socket.handlers.has('messaging-history.set')).toBe(true);
        });

        it('upsert adds contacts with a name as addressbook source', async () => {
            const socket = makeSocket();
            service.attach(socket as any);

            await socket.handlers.get('contacts.upsert')!([
                { id: 'a@s.whatsapp.net', name: 'Ana' },
                { id: null }, // skipped: no id
            ]);

            expect(service.getContact('a@s.whatsapp.net')?.source).toBe('addressbook');
            expect(service.getCount()).toBe(1);
        });

        it('upsert without name keeps existing group source', async () => {
            service.load = vi.fn().mockResolvedValue(undefined);
            // Seed a group contact through fetchContactsFromGroups.
            const groupSocket = {
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g@g.us': { id: 'g@g.us', subject: 'G', participants: [{ id: 'p@lid' }] }
                })
            };
            await service.fetchContactsFromGroups(groupSocket as any);

            const socket = makeSocket();
            service.attach(socket as any);
            await socket.handlers.get('contacts.upsert')!([{ id: 'p@lid' }]);

            expect(service.getContact('p@lid')?.source).toBe('group');
        });

        it('messaging-history.set marks contacts as addressbook and ignores empty payloads', async () => {
            const socket = makeSocket();
            service.attach(socket as any);

            await socket.handlers.get('messaging-history.set')!({ contacts: undefined });
            await socket.handlers.get('messaging-history.set')!({ contacts: [] });
            await socket.handlers.get('messaging-history.set')!({
                contacts: [{ id: 'h@s.whatsapp.net', name: 'History Person' }, { id: undefined }]
            });

            expect(service.getContact('h@s.whatsapp.net')?.source).toBe('addressbook');
            expect(service.getCount()).toBe(1);
        });

        it('contacts.update upgrades source when name appears (phone JIDs only)', async () => {
            const socket = makeSocket();
            service.attach(socket as any);

            await socket.handlers.get('contacts.upsert')!([{ id: 'x@s.whatsapp.net' }]);
            await socket.handlers.get('contacts.update')!([{ id: 'x@s.whatsapp.net', notify: 'Xavier' }]);

            expect(service.getContact('x@s.whatsapp.net')?.notify).toBe('Xavier');
            expect(service.getContact('x@s.whatsapp.net')?.source).toBe('addressbook');
        });

        it('LID and newsletter contacts are never marked personal', async () => {
            const socket = makeSocket();
            service.attach(socket as any);

            await socket.handlers.get('contacts.upsert')!([
                { id: 'x@lid', notify: 'Xavier' },
                { id: 'n@newsletter', name: 'Some Channel' },
            ]);
            await socket.handlers.get('contacts.update')!([{ id: 'x@lid', name: 'Xavier LID' }]);
            await socket.handlers.get('messaging-history.set')!({
                contacts: [{ id: 'n@newsletter' }, { id: 'p@s.whatsapp.net' }]
            });

            expect(service.getContact('x@lid')?.source).toBe('other');
            expect(service.getContact('n@newsletter')?.source).toBe('other');
            expect(service.getContact('p@s.whatsapp.net')?.source).toBe('addressbook');
        });
    });

    describe('getAllContacts / getContactsBySource', () => {
        it('sorts contacts by name (name > notify > id), case-insensitive', async () => {
            const groupSocket = {
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g@g.us': {
                        id: 'g@g.us', subject: 'G',
                        participants: [{ id: 'zeta@lid' }, { id: 'alpha@lid', phoneNumber: '+111' }]
                    }
                })
            };
            await service.fetchContactsFromGroups(groupSocket as any);

            const socket = makeSocket();
            service.attach(socket as any);
            await socket.handlers.get('contacts.upsert')!([
                { id: 'm@s.whatsapp.net', notify: 'mario' },
                { id: 'b@s.whatsapp.net', name: 'Beatrice' },
            ]);

            const all = service.getAllContacts();
            expect(all.map((c) => c.name || c.notify || c.id)).toEqual([
                'alpha@lid', 'Beatrice', 'mario', 'zeta@lid'
            ]);

            expect(service.getContactsBySource('addressbook').map((c) => c.id)).toEqual([
                'b@s.whatsapp.net', 'm@s.whatsapp.net'
            ]);
            expect(service.getContactsBySource('group').map((c) => c.id)).toEqual([
                'alpha@lid', 'zeta@lid'
            ]);
            expect(service.getCountBySource('addressbook')).toBe(2);
            expect(service.getCountBySource('group')).toBe(2);
        });
    });

    describe('reclassifyContacts', () => {
        it('upgrades named phone contacts to addressbook, never LIDs, and reports counts', async () => {
            // Seed stale state from disk: named contact still tagged as 'group'.
            f.readFile.mockResolvedValue(JSON.stringify({
                'p1@lid': { id: 'p1@lid', source: 'group' },
                'p2@s.whatsapp.net': { id: 'p2@s.whatsapp.net', name: 'P Two', source: 'group' },
                'p3@lid': { id: 'p3@lid', notify: 'P Three', source: 'addressbook' }
            }));
            await service.load();

            const result = service.reclassifyContacts();

            expect(result).toEqual({ upgraded: 1, total: 3 });
            expect(service.getContact('p2@s.whatsapp.net')?.source).toBe('addressbook');
            expect(service.getContact('p1@lid')?.source).toBe('group');
            // LID contacts are never personal: load() demotes mis-tagged ones to 'other'.
            expect(service.getContact('p3@lid')?.source).toBe('other');
        });
    });

});
