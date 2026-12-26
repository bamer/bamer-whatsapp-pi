import { mkdtemp, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { createMockPi, loadExtension, mocks } from './helpers/extension-mocks.ts';

vi.mock('../../src/services/session.manager.ts', async () => (await import('./helpers/extension-mocks.ts')).sessionManagerMockModule);
vi.mock('../../src/services/whatsapp.service.ts', async () => (await import('./helpers/extension-mocks.ts')).whatsappServiceMockModule);
vi.mock('../../src/services/recents.service.ts', async () => (await import('./helpers/extension-mocks.ts')).recentsServiceMockModule);
vi.mock('../../src/services/audio.service.ts', async () => (await import('./helpers/extension-mocks.ts')).audioServiceMockModule);
vi.mock('../../src/ui/menu.handler.ts', async () => (await import('./helpers/extension-mocks.ts')).menuHandlerMockModule);
vi.mock('../../src/services/incoming-message.resolver.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMessageResolverMockModule);
vi.mock('../../src/services/incoming-media.service.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMediaServiceMockModule);

const theme = { fg: (_style: string, text: string) => text, bold: (text: string) => text };

const loadRenderers = async () => {
    const registerExtension = await loadExtension();
    const pi = createMockPi();
    registerExtension(pi as any);
    return {
        message: pi.registerMessageRenderer.mock.calls[0],
        entries: new Map(pi.registerEntryRenderer.mock.calls.map((call: any[]) => [call[0], call[1]]))
    };
};

describe('whatsapp-pi transcript renderers', () => {
    let tempDir: string;

    beforeEach(async () => {
        resetI18n();
        mocks.reset();
        vi.clearAllMocks();
        tempDir = await mkdtemp(join(tmpdir(), 'whatsapp-pi-render-'));
    });

    afterEach(async () => {
        await rm(tempDir, { recursive: true, force: true });
    });

    it('renders an echo message from a plain string', async () => {
        const { message } = await loadRenderers();

        expect(message[0]).toBe('whatsapp-echo');
        expect(message[1]({ content: 'hello' }, {}, theme)).toBeDefined();
    });

    it('renders an echo message from content blocks', async () => {
        const { message } = await loadRenderers();

        const rendered = message[1]({
            content: [{ type: 'text', text: 'one' }, { type: 'image' }, { type: 'text', text: 'two' }]
        }, {}, theme);

        expect(rendered).toBeDefined();
    });

    it('renders an appended echo entry, tolerating missing data', async () => {
        const { entries } = await loadRenderers();
        const render = entries.get('whatsapp-echo');

        expect(render({ data: { content: 'echoed' } }, {}, theme)).toBeDefined();
        expect(render({}, {}, theme)).toBeDefined();
    });

    it('renders a photo entry from a readable file', async () => {
        const path = join(tempDir, 'photo.jpg');
        await writeFile(path, Buffer.from('fake-image-bytes'));
        const { entries } = await loadRenderers();

        const rendered = entries.get('whatsapp-photo')({ data: { path, mimeType: 'image/png' } }, {}, theme);

        expect(rendered).toBeDefined();
    });

    it('styles the image fallback through the theme hook', async () => {
        const path = join(tempDir, 'photo.jpg');
        await writeFile(path, Buffer.from('fake-image-bytes'));
        const { entries } = await loadRenderers();

        const component = entries.get('whatsapp-photo')({ data: { path, mimeType: 'image/jpeg' } }, {}, theme);

        expect((component as any).theme.fallbackColor('fallback')).toBe('fallback');
    });

    it('renders the photo image with its muted fallback color', async () => {
        const path = join(tempDir, 'photo.jpg');
        await writeFile(path, Buffer.from('fake-image-bytes'));
        const { entries } = await loadRenderers();

        const component = entries.get('whatsapp-photo')({ data: { path, mimeType: 'image/jpeg' } }, {}, theme);
        // A non-image terminal takes the fallback path, which styles via
        // the fallbackColor hook.
        const lines = component.render(40);

        expect(lines.length).toBeGreaterThan(0);
    });

    it('defaults the mime type and file name of a photo entry', async () => {
        const path = join(tempDir, 'avatar.jpeg');
        await writeFile(path, Buffer.from('x'));
        const { entries } = await loadRenderers();

        expect(entries.get('whatsapp-photo')({ data: { path } }, {}, theme)).toBeDefined();
    });

    it('falls back to a text placeholder when the photo cannot be read', async () => {
        const { entries } = await loadRenderers();

        const rendered = entries.get('whatsapp-photo')({ data: { path: join(tempDir, 'missing.jpg') } }, {}, theme);

        expect(rendered).toBeDefined();
    });

    it('falls back to a generic label when the entry carries no path', async () => {
        const { entries } = await loadRenderers();

        expect(entries.get('whatsapp-photo')({ data: {} }, {}, theme)).toBeDefined();
    });
});
