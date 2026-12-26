import { beforeEach, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { IncomingMediaService } from '../../src/services/incoming-media.service.ts';

// Mirrors createStoragePaths().mediaDir (storage-path.ts) with the mocked homedir.
const HOME = '/home/testuser';
const MEDIA_DIR = join(HOME, '.pi', 'agent', 'extensions', 'bamer-whatsapp-pi', 'whatsapp-medias');

vi.mock('os', () => ({
    homedir: () => HOME,
    default: { homedir: () => HOME }
}));

const mocks = vi.hoisted(() => ({
    downloadContentFromMessage: vi.fn(),
    mkdir: vi.fn().mockResolvedValue(undefined),
    writeFile: vi.fn().mockResolvedValue(undefined),
    pdfParse: vi.fn()
}));

vi.mock('baileys', () => ({
    downloadContentFromMessage: mocks.downloadContentFromMessage
}));

vi.mock('node:fs/promises', () => ({
    mkdir: mocks.mkdir,
    writeFile: mocks.writeFile
}));

vi.mock('@llamaindex/liteparse', () => ({
    LiteParse: class {
        constructor() {}
        parse = mocks.pdfParse;
    }
}));

const streamFrom = async function* (chunks: Buffer[]) {
    for (const chunk of chunks) {
        yield chunk;
    }
}

describe('IncomingMediaService — payloads without metadata', () => {
    const audioService = { transcribe: vi.fn() };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        mocks.downloadContentFromMessage.mockResolvedValue(streamFrom([Buffer.from('media')]));
        mocks.pdfParse.mockResolvedValue({ text: 'PDF body text' });
        vi.spyOn(Date, 'now').mockReturnValue(1234567890);
    });

    it('defaults a png image mime type and keeps the .png extension', async () => {
        const service = new IncomingMediaService(audioService as any);

        const result = await service.process({
            kind: 'image',
            text: '',
            imageMessage: { mimetype: 'image/png' }
        }, 'Ana');

        expect(result.imageMimeType).toBe('image/png');
        expect(result.savedMediaPath).toBe(join(MEDIA_DIR, 'image', 'image_1234567890.png'));
        // No fallback text -> the readable placeholder.
        expect(result.text).toBe('[Image]');
    });

    it('defaults an image without any mimetype to jpeg', async () => {
        const service = new IncomingMediaService(audioService as any);

        const result = await service.process({
            kind: 'image',
            text: 'look',
            imageMessage: {}
        }, 'Ana');

        expect(result.imageMimeType).toBe('image/jpeg');
        expect(result.savedMediaPath).toBe(join(MEDIA_DIR, 'image', 'image_1234567890.jpg'));
    });

    it('defaults a video without mimetype to mp4', async () => {
        const service = new IncomingMediaService(audioService as any);

        const result = await service.process({
            kind: 'video',
            text: '',
            videoMessage: {}
        }, 'Ana');

        expect(result.savedMediaPath).toBe(join(MEDIA_DIR, 'video', 'video_1234567890.mp4'));
    });

    it('names an undocumented document by its placeholder', async () => {
        const service = new IncomingMediaService(audioService as any);

        const result = await service.process({
            kind: 'document',
            text: '',
            documentMessage: {}
        }, 'Ana');

        expect(result.text).toContain('unnamed_document');
        expect(mocks.pdfParse).not.toHaveBeenCalled();
    });

    it('falls back to the notice when pdf extraction yields no text at all', async () => {
        const service = new IncomingMediaService(audioService as any);
        mocks.pdfParse.mockResolvedValueOnce({ text: undefined });

        const result = await service.process({
            kind: 'document',
            text: '',
            documentMessage: { fileName: 'empty.pdf', mimetype: 'application/pdf' }
        }, 'Ana');

        expect(result.text).toContain('PDF text was not extracted automatically');
    });
});
