import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactsService } from '../../src/services/contacts.service.ts';
import { CONTACTS_PATH, f, makeSocket } from './helpers/contacts-mocks.ts';

vi.mock('fs/promises', async () => (await import('./helpers/contacts-mocks.ts')).fsPromisesMockModule);
vi.mock('../../src/services/storage-path.ts', async () => (await import('./helpers/contacts-mocks.ts')).storagePathMockModule);

describe('ContactsService — update sources and picture edge cases', () => {
    let service: ContactsService;

    beforeEach(() => {
        vi.clearAllMocks();
        f.readFile.mockRejectedValue(new Error('not found'));
        f.writeFile.mockResolvedValue(undefined);
        f.mkdir.mockResolvedValue(undefined);
        service = new ContactsService(CONTACTS_PATH);
    });

    describe('contacts.update source resolution', () => {
        it('skips entries without an id', async () => {
            const socket = makeSocket();
            service.attach(socket as any);

            await socket.handlers.get('contacts.update')!([{}, { id: null }]);

            expect(service.getCount()).toBe(0);
        });

        it('keeps the stored source for unknown-JID updates, new or existing', async () => {
            const socket = makeSocket();
            service.attach(socket as any);

            // New LID contact: no stored source -> 'other'.
            await socket.handlers.get('contacts.update')!([{ id: 'a@lid', name: 'A' }]);
            expect(service.getContact('a@lid')?.source).toBe('other');

            // Seed a group-sourced contact, then update it: stored source wins.
            await service.fetchContactsFromGroups({
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g@g.us': { id: 'g@g.us', subject: 'G', participants: [{ id: 'p@lid' }] }
                })
            } as any);
            await socket.handlers.get('contacts.update')!([{ id: 'p@lid', name: 'P' }]);
            expect(service.getContact('p@lid')?.source).toBe('group');
        });

        it('resolves addressbook sources with and without names', async () => {
            const socket = makeSocket();
            service.attach(socket as any);

            // Named addressbook contact.
            await socket.handlers.get('contacts.update')!([{ id: 'a@s.whatsapp.net', name: 'Ana' }]);
            expect(service.getContact('a@s.whatsapp.net')?.source).toBe('addressbook');

            // Nameless, no stored source -> defaults to addressbook.
            await socket.handlers.get('contacts.update')!([{ id: 'b@s.whatsapp.net' }]);
            expect(service.getContact('b@s.whatsapp.net')?.source).toBe('addressbook');

            // Nameless with a stored source -> the stored source wins.
            await service.fetchContactsFromGroups({
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g@g.us': { id: 'g@g.us', subject: 'G', participants: [{ id: 'c@s.whatsapp.net' }] }
                })
            } as any);
            await socket.handlers.get('contacts.update')!([{ id: 'c@s.whatsapp.net' }]);
            expect(service.getContact('c@s.whatsapp.net')?.source).toBe('group');
        });
    });

    describe('messaging-history.set', () => {
        it('preserves stored sources for non-addressbook JIDs', async () => {
            const socket = makeSocket();
            service.attach(socket as any);

            // New LID contact: no stored source -> 'other'.
            await socket.handlers.get('messaging-history.set')!({
                contacts: [{ id: 'a@lid', name: 'A' }]
            });
            expect(service.getContact('a@lid')?.source).toBe('other');

            // Seed a group source, then a history set for the same JID: stored source wins.
            await service.fetchContactsFromGroups({
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g@g.us': { id: 'g@g.us', subject: 'G', participants: [{ id: 'p@lid' }] }
                })
            } as any);
            await socket.handlers.get('messaging-history.set')!({
                contacts: [{ id: 'p@lid', name: 'P' }]
            });
            expect(service.getContact('p@lid')?.source).toBe('group');

            // Empty payload: nothing happens.
            await socket.handlers.get('messaging-history.set')!({});
        });
    });

    describe('fetchContactsFromGroups merge', () => {
        it('fills in the phone number of an existing contactless entry', async () => {
            const socket = makeSocket();
            service.attach(socket as any);
            await socket.handlers.get('contacts.upsert')!([{ id: 'p@lid' }]);

            await service.fetchContactsFromGroups({
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g@g.us': { id: 'g@g.us', subject: 'G', participants: [{ id: 'p@lid', phoneNumber: '+5511999998888' }] }
                })
            } as any);

            expect(service.getContact('p@lid')?.phoneNumber).toBe('+5511999998888');
        });

        it('tags a source-less contact loaded from disk as a group participant', async () => {
            f.readFile.mockResolvedValue(JSON.stringify({ 'p@lid': { id: 'p@lid' } }));
            await service.load();

            await service.fetchContactsFromGroups({
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g@g.us': { id: 'g@g.us', subject: 'G', participants: [{ id: 'p@lid', phoneNumber: '+5511' }] }
                })
            } as any);

            expect(service.getContact('p@lid')?.source).toBe('group');
        });
    });

    describe('persistence guard', () => {
        it('skips the disk write when the store is clean', async () => {
            await service.load();

            await (service as any).save();

            expect(f.writeFile).not.toHaveBeenCalled();
        });
    });

    describe('fetchProfilePicture edge cases', () => {
        it('returns null when the socket cannot fetch pictures', async () => {
            service.attach({ ev: { on: vi.fn() } } as any);
            await expect(service.fetchProfilePicture('a@s.whatsapp.net')).resolves.toBeNull();
        });

        it('returns null on a non-OK response', async () => {
            const socket = makeSocket();
            service.attach(socket as any);
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
            await expect(service.fetchProfilePicture('a@s.whatsapp.net')).resolves.toBeNull();
            vi.unstubAllGlobals();
        });

        it('returns null on an empty body', async () => {
            const socket = makeSocket();
            service.attach(socket as any);
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
                ok: true,
                headers: { get: () => 'image/jpeg' },
                arrayBuffer: async () => new Uint8Array([]).buffer
            }));
            await expect(service.fetchProfilePicture('a@s.whatsapp.net')).resolves.toBeNull();
            vi.unstubAllGlobals();
        });

        it('falls back to image/jpeg for non-image content types', async () => {
            const socket = makeSocket();
            service.attach(socket as any);
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
                ok: true,
                headers: { get: () => 'application/octet-stream' },
                arrayBuffer: async () => new Uint8Array([1]).buffer
            }));

            const picture = await service.fetchProfilePicture('a@s.whatsapp.net');
            expect(picture?.mimeType).toBe('image/jpeg');
            vi.unstubAllGlobals();
        });

        it('returns null when the picture URL cannot be fetched at all', async () => {
            const socket = makeSocket();
            socket.profilePictureUrl.mockRejectedValue(new Error('nope'));
            service.attach(socket as any);

            await expect(service.fetchProfilePicture('a@s.whatsapp.net')).resolves.toBeNull();
        });

        it('returns null when the picture download itself throws', async () => {
            const socket = makeSocket();
            service.attach(socket as any);
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));

            await expect(service.fetchProfilePicture('a@s.whatsapp.net')).resolves.toBeNull();
            vi.unstubAllGlobals();
        });

        it('falls back to image/jpeg when no content-type header is present', async () => {
            const socket = makeSocket();
            service.attach(socket as any);
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
                ok: true,
                headers: { get: () => null },
                arrayBuffer: async () => new Uint8Array([1]).buffer
            }));

            const picture = await service.fetchProfilePicture('a@s.whatsapp.net');
            expect(picture?.mimeType).toBe('image/jpeg');
            vi.unstubAllGlobals();
        });
    });
});