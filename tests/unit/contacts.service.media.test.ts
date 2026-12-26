import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactsService } from '../../src/services/contacts.service.ts';
import { CONTACTS_PATH, f, makeSocket } from './helpers/contacts-mocks.ts';

vi.mock('fs/promises', async () => (await import('./helpers/contacts-mocks.ts')).fsPromisesMockModule);
vi.mock('../../src/services/storage-path.ts', async () => (await import('./helpers/contacts-mocks.ts')).storagePathMockModule);
describe('ContactsService — group fetch and pictures', () => {
    let service: ContactsService;

    beforeEach(() => {
        vi.clearAllMocks();
        f.readFile.mockRejectedValue(new Error('not found'));
        f.writeFile.mockResolvedValue(undefined);
        f.mkdir.mockResolvedValue(undefined);
        service = new ContactsService(CONTACTS_PATH);
    });
    describe('fetchContactsFromGroups', () => {
        it('adds new participants as group contacts and backfills phone numbers', async () => {
            const socket = {
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g1@g.us': {
                        id: 'g1@g.us', subject: 'One',
                        participants: [{ id: 'new@lid', phoneNumber: '+331' }, { id: 'skip-me' }, null]
                    },
                    'g2@g.us': {
                        id: 'g2@g.us', subject: 'Two',
                        participants: [{ id: 'new@lid', phoneNumber: '+339' }] // duplicate: ignored
                    }
                })
            };

            const result = await service.fetchContactsFromGroups(socket as any);

            expect(result).toEqual({ groups: 2, contacts: 2 });
            expect(service.getContact('new@lid')).toEqual({
                id: 'new@lid',
                phoneNumber: '+331',
                source: 'group'
            });
            expect(service.getContact('skip-me')).toEqual({
                id: 'skip-me',
                phoneNumber: undefined,
                source: 'group'
            });
        });

        it('backfills the phone number of an existing contact that has none', async () => {
            const first = {
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g@g.us': { id: 'g@g.us', subject: 'G', participants: [{ id: 'p@lid' }] }
                })
            };
            await service.fetchContactsFromGroups(first as any);

            const second = {
                groupFetchAllParticipating: vi.fn().mockResolvedValue({
                    'g@g.us': { id: 'g@g.us', subject: 'G', participants: [{ id: 'p@lid', phoneNumber: '+972' }] }
                })
            };
            const result = await service.fetchContactsFromGroups(second as any);

            expect(result.contacts).toBe(0);
            expect(service.getContact('p@lid')?.phoneNumber).toBe('+972');
        });
    });

    describe('imgUrl sanitizing', () => {
        it('drops non-URL imgUrl values loaded from disk', async () => {
            f.readFile.mockResolvedValue(JSON.stringify({
                'a@s.whatsapp.net': { id: 'a@s.whatsapp.net', name: 'Ana', imgUrl: 'changed' },
                'b@s.whatsapp.net': { id: 'b@s.whatsapp.net', name: 'Bea', imgUrl: 'removed' },
                'c@s.whatsapp.net': { id: 'c@s.whatsapp.net', name: 'Cleo', imgUrl: 'https://pic/c.jpg' }
            }));

            await service.load();

            expect(service.getContact('a@s.whatsapp.net')?.imgUrl).toBeUndefined();
            expect(service.getContact('b@s.whatsapp.net')?.imgUrl).toBeUndefined();
            expect(service.getContact('c@s.whatsapp.net')?.imgUrl).toBe('https://pic/c.jpg');
        });

        it('drops non-URL imgUrl values coming from socket events', async () => {
            const socket = makeSocket();
            service.attach(socket as any);

            await socket.handlers.get('contacts.upsert')!([
                { id: 'a@s.whatsapp.net', name: 'Ana', imgUrl: 'changed' }
            ]);

            expect(service.getContact('a@s.whatsapp.net')?.imgUrl).toBeUndefined();
        });
    });

    describe('fetchProfilePicture', () => {
        it('returns the image bytes behind the profile-picture URL', async () => {
            const socket = makeSocket();
            service.attach(socket as any);
            const fetchMock = vi.fn().mockResolvedValue({
                ok: true,
                headers: { get: () => 'image/jpeg' },
                arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer
            });
            vi.stubGlobal('fetch', fetchMock);

            const picture = await service.fetchProfilePicture('g@g.us');

            expect(socket.profilePictureUrl).toHaveBeenCalledWith('g@g.us', 'image');
            expect(fetchMock).toHaveBeenCalledWith('https://example.com/pic.jpg', expect.anything());
            expect(picture?.base64).toBe(Buffer.from([1, 2, 3]).toString('base64'));
            expect(picture?.mimeType).toBe('image/jpeg');
            vi.unstubAllGlobals();
        });

        it('falls back to the preview URL and returns null when nothing resolves', async () => {
            const socket = makeSocket();
            socket.profilePictureUrl
                .mockResolvedValueOnce(undefined)
                .mockResolvedValueOnce('https://example.com/preview.jpg');
            service.attach(socket as any);
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
                ok: true,
                headers: { get: () => 'image/jpeg' },
                arrayBuffer: async () => new Uint8Array([9]).buffer
            }));

            const picture = await service.fetchProfilePicture('a@s.whatsapp.net');
            expect(picture).not.toBeNull();

            const empty = makeSocket();
            empty.profilePictureUrl.mockResolvedValue(undefined);
            service.attach(empty as any);
            await expect(service.fetchProfilePicture('b@s.whatsapp.net')).resolves.toBeNull();
            vi.unstubAllGlobals();
        });
    });

    describe('getProfilePictureUrl', () => {
        it('returns the URL when the socket resolves', async () => {
            const socket = { profilePictureUrl: vi.fn().mockResolvedValue('https://pic') };

            await expect(service.getProfilePictureUrl(socket as any, 'a@lid')).resolves.toBe('https://pic');
            expect(socket.profilePictureUrl).toHaveBeenCalledWith('a@lid', 'image');
        });

        it('returns undefined when the socket rejects or lacks the method', async () => {
            const failing = { profilePictureUrl: vi.fn().mockRejectedValue(new Error('no pic')) };
            await expect(service.getProfilePictureUrl(failing as any, 'a@lid')).resolves.toBeUndefined();
            await expect(service.getProfilePictureUrl({} as any, 'a@lid')).resolves.toBeUndefined();
        });
    });

    describe('persistence (debounced save)', () => {
        it('saves contacts to disk after the debounce window', async () => {
            vi.useFakeTimers();
            const socket = makeSocket();
            service.attach(socket as any);
            await socket.handlers.get('contacts.upsert')!([{ id: 'a@s.whatsapp.net', name: 'Ana' }]);

            // Not saved yet (2s debounce).
            expect(f.writeFile).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(2100);

            expect(f.mkdir).toHaveBeenCalledWith('/fake/root', { recursive: true });
            expect(f.writeFile).toHaveBeenCalledWith(
                CONTACTS_PATH,
                expect.stringContaining('"a@s.whatsapp.net"'),
                'utf-8'
            );
            vi.useRealTimers();
        });

        it('coalesces rapid updates into a single save', async () => {
            vi.useFakeTimers();
            const socket = makeSocket();
            service.attach(socket as any);
            await socket.handlers.get('contacts.upsert')!([{ id: 'a@s.whatsapp.net', name: 'A' }]);
            await socket.handlers.get('contacts.upsert')!([{ id: 'b@s.whatsapp.net', name: 'B' }]);

            await vi.advanceTimersByTimeAsync(2100);

            expect(f.writeFile).toHaveBeenCalledTimes(1);
            const saved = JSON.parse(f.writeFile.mock.calls[0][1]);
            expect(Object.keys(saved)).toHaveLength(2);
            vi.useRealTimers();
        });

        it('swallows save errors via fileLog', async () => {
            vi.useFakeTimers();
            f.writeFile.mockRejectedValue(new Error('disk full'));
            const socket = makeSocket();
            service.attach(socket as any);
            await socket.handlers.get('contacts.upsert')!([{ id: 'a@s.whatsapp.net' }]);

            await vi.advanceTimersByTimeAsync(2100);

            expect(f.fileLog).toHaveBeenCalledWith(expect.stringContaining('save error'));
            vi.useRealTimers();
        });
    });
});
