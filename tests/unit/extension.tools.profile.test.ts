import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerProfileTool } from '../../src/extension/tools-profile.ts';
import { createToolRegistry, parseContent } from './helpers/tool-registry.ts';

const saveProfilePicture = vi.fn();
vi.mock('../../src/ui/menu/photo.helper.js', () => ({
    saveProfilePicture: (...args: unknown[]) => saveProfilePicture(...args)
}));

const picture = { url: 'https://cdn/wa/1.jpg', base64: 'AAAB', mimeType: 'image/jpeg' };

const createDeps = (overrides: Record<string, any> = {}) => {
    const contactsService = {
        getAllContacts: vi.fn().mockReturnValue([]),
        fetchProfilePicture: vi.fn().mockResolvedValue(picture),
        getContact: vi.fn().mockReturnValue({ name: 'Ana' }),
        ...overrides.contactsService
    };
    const sessionManager = {
        getAllowedGroups: vi.fn().mockReturnValue([]),
        getAllowList: vi.fn().mockReturnValue([]),
        ...overrides.sessionManager
    };
    const whatsappService = {
        getContactsService: vi.fn().mockReturnValue(contactsService),
        ...overrides.whatsappService
    };
    return { sessionManager, whatsappService, contactsService };
};

const runTool = async (params: Record<string, unknown>, deps: Record<string, any> = {}) => {
    const registry = createToolRegistry();
    registerProfileTool({ ...createDeps(deps), pi: registry.pi } as any);
    return registry.tools.get('get_wa_photo').execute('tc', params);
};

describe('get_wa_photo tool', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        saveProfilePicture.mockResolvedValue('/tmp/photo.jpg');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('accepts a full JID and returns the saved photo', async () => {
        const deps = createDeps();
        const result = await runTool({ jid: '5511999998888@s.whatsapp.net' }, deps);

        expect(result.isError).toBe(false);
        expect(result.details).toEqual({
            jid: '5511999998888@s.whatsapp.net',
            path: '/tmp/photo.jpg',
            url: picture.url,
            mimeType: 'image/jpeg'
        });
        expect(parseContent(result)).toEqual({
            success: true,
            jid: '5511999998888@s.whatsapp.net',
            name: 'Ana',
            path: '/tmp/photo.jpg',
            url: picture.url,
            mimeType: 'image/jpeg'
        });
        expect(result.content[1]).toEqual({ type: 'image', data: 'AAAB', mimeType: 'image/jpeg' });
    });

    it('builds a JID from a bare number', async () => {
        const result = await runTool({ jid: '+33 6 12 34 56 78' });

        expect(parseContent(result).jid).toBe('+33612345678@s.whatsapp.net');
    });

    it('rejects a jid parameter without any digit', async () => {
        const result = await runTool({ jid: '   ' });

        expect(result.isError).toBe(true);
        expect(parseContent(result).error).toContain('No contact or group matches');
    });

    it('rejects a jid that carries no digit and no domain', async () => {
        const result = await runTool({ jid: 'abc' });

        expect(result.isError).toBe(true);
        expect(parseContent(result).error).toContain('No contact or group matches');
    });

    it('matches a nameless group by its number', async () => {
        const deps = createDeps({
            sessionManager: { getAllowedGroups: vi.fn().mockReturnValue([{ number: '120363@g.us' }]), getAllowList: vi.fn().mockReturnValue([]) }
        });
        const result = await runTool({ name: '120363' }, deps);

        expect(parseContent(result).jid).toBe('120363@g.us');
    });

    it('matches a nameless allowed contact by its number', async () => {
        const deps = createDeps({
            sessionManager: { getAllowedGroups: vi.fn().mockReturnValue([]), getAllowList: vi.fn().mockReturnValue([{ number: '33612345678' }]) }
        });
        const result = await runTool({ name: '33612' }, deps);

        expect(parseContent(result).jid).toBe('+33612345678@s.whatsapp.net');
    });

    it('matches a synced contact by notify, phone number or id', async () => {
        const byNotify = createDeps({
            contactsService: { getAllContacts: vi.fn().mockReturnValue([{ id: '1@s.whatsapp.net', name: 'Other', notify: 'Ben' }]) }
        });
        expect(parseContent(await runTool({ name: 'ben' }, byNotify)).jid).toBe('1@s.whatsapp.net');

        const byPhone = createDeps({
            contactsService: { getAllContacts: vi.fn().mockReturnValue([{ id: '2@s.whatsapp.net', name: 'Other', notify: 'Other', phoneNumber: '5511' }]) }
        });
        expect(parseContent(await runTool({ name: '5511' }, byPhone)).jid).toBe('2@s.whatsapp.net');

        const byId = createDeps({
            contactsService: { getAllContacts: vi.fn().mockReturnValue([{ id: 'x@whatsapp.net', name: 'Other', notify: 'Other', phoneNumber: '1' }]) }
        });
        expect(parseContent(await runTool({ name: 'whatsapp' }, byId)).jid).toBe('x@whatsapp.net');
    });

    it('resolves a name to an allowed group', async () => {
        const deps = createDeps({
            sessionManager: { getAllowedGroups: vi.fn().mockReturnValue([{ number: '120363@g.us', name: 'Famille' }]), getAllowList: vi.fn().mockReturnValue([]) }
        });
        const result = await runTool({ name: 'famille' }, deps);

        expect(parseContent(result).jid).toBe('120363@g.us');
    });

    it('resolves a name to an allowed contact and normalises its number', async () => {
        const deps = createDeps({
            sessionManager: {
                getAllowedGroups: vi.fn().mockReturnValue([]),
                getAllowList: vi.fn().mockReturnValue([{ number: '33612345678', name: 'Ben' }])
            }
        });
        const result = await runTool({ name: 'be' }, deps);

        expect(parseContent(result).jid).toBe('+33612345678@s.whatsapp.net');
    });

    it('keeps the raw number when an allowed contact has no digit', async () => {
        const deps = createDeps({
            sessionManager: {
                getAllowedGroups: vi.fn().mockReturnValue([]),
                getAllowList: vi.fn().mockReturnValue([{ number: 'no-digits', name: 'Zed' }])
            }
        });
        const result = await runTool({ name: 'zed' }, deps);

        expect(parseContent(result).jid).toBe('no-digits');
    });

    it('falls back to the synced contact list', async () => {
        const deps = createDeps({
            contactsService: {
                getAllContacts: vi.fn().mockReturnValue([
                    { id: '1@s.whatsapp.net', name: 'Other', notify: 'Other', phoneNumber: '1' }
                ]),
                fetchProfilePicture: vi.fn().mockResolvedValue(picture),
                getContact: vi.fn().mockReturnValue(undefined)
            }
        });
        const result = await runTool({ name: 'oth' }, deps);

        expect(parseContent(result).jid).toBe('1@s.whatsapp.net');
        expect(parseContent(result).name).toBeUndefined();
    });

    it('errors when nothing matches the query', async () => {
        const result = await runTool({ name: 'nobody' });

        expect(result.isError).toBe(true);
        expect(parseContent(result).error).toContain('No contact or group matches');
    });

    it('errors when WhatsApp has no photo', async () => {
        const deps = createDeps({
            contactsService: {
                getAllContacts: vi.fn().mockReturnValue([]),
                fetchProfilePicture: vi.fn().mockResolvedValue(null),
                getContact: vi.fn()
            }
        });
        const result = await runTool({ jid: '5511@s.whatsapp.net' }, deps);

        expect(result.isError).toBe(true);
        expect(parseContent(result)).toEqual({
            success: false,
            jid: '5511@s.whatsapp.net',
            error: 'WhatsApp has no photo for this contact or group.'
        });
        expect(saveProfilePicture).not.toHaveBeenCalled();
    });
});
