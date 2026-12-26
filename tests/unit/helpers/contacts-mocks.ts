import { vi } from 'vitest';

/**
 * Shared doubles for the ContactsService test files. Test files wire them with
 * `vi.mock(..., async () => (await import(...)).xModule)`.
 */

export const f = {
    readFile: vi.fn(),
    writeFile: vi.fn(),
    mkdir: vi.fn(),
    fileLog: vi.fn()
};

export const fsPromisesMockModule = {
    readFile: f.readFile,
    writeFile: f.writeFile,
    mkdir: f.mkdir,
    default: {}
};

export const storagePathMockModule = { fileLog: f.fileLog };

export const CONTACTS_PATH = '/fake/root/contacts.json';

export const makeSocket = () => {
    const handlers = new Map<string, (payload: any) => void | Promise<void>>();
    return {
        handlers,
        ev: {
            on: vi.fn((event: string, handler: (payload: any) => void | Promise<void>) => {
                handlers.set(event, handler);
            })
        },
        profilePictureUrl: vi.fn().mockResolvedValue('https://example.com/pic.jpg')
    };
};
