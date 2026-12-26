import { describe, expect, it, vi, beforeEach } from 'vitest';
import { join } from 'node:path';

vi.mock('baileys', () => ({
    downloadContentFromMessage: mocks.downloadContentFromMessage
}));

vi.mock('node:child_process', () => ({
    spawn: mocks.spawn
}));

vi.mock('node:fs', () => ({
    existsSync: mocks.existsSync,
    default: { existsSync: mocks.existsSync }
}));

vi.mock('node:os', () => ({
    homedir: mocks.homedir
}));

vi.mock('node:fs/promises', () => ({
    mkdir: mocks.mkdir,
    writeFile: mocks.writeFile,
    readFile: mocks.readFile,
    default: { mkdir: mocks.mkdir, writeFile: mocks.writeFile, readFile: mocks.readFile }
}));

const mocks = vi.hoisted(() => ({
    downloadContentFromMessage: vi.fn(),
    spawn: vi.fn(),
    existsSync: vi.fn(),
    homedir: vi.fn(),
    mkdir: vi.fn(),
    writeFile: vi.fn(),
    readFile: vi.fn()
}));

const logger = {
    log: vi.fn(),
    error: vi.fn()
};

const MEDIA_DIR = join('/home/test', '.pi', 'whatsapp-medias');

let AudioService: typeof import('../../src/services/audio.service.ts').AudioService;

const createStream = (...chunks: Buffer[]) => (async function* () {
    for (const chunk of chunks) {
        yield chunk;
    }
})();

// AudioService spawns ffmpeg then sherpa-onnx-offline; mock both child processes.
const setupSpawn = (sherpaOutput = '') => {
    const makeChild = (stdoutData: string, stderrData: string) => ({
        stdout: { on: vi.fn((event: string, cb: (d: Buffer) => void) => { if (event === 'data') cb(Buffer.from(stdoutData)); }) },
        stderr: { on: vi.fn((event: string, cb: (d: Buffer) => void) => { if (event === 'data') cb(Buffer.from(stderrData)); }) },
        on: vi.fn((event: string, cb: (code?: number) => void) => { if (event === 'close') cb(0); })
    });
    mocks.spawn.mockImplementation((command: string) => {
        if (command.includes('ffmpeg')) return makeChild('', '');
        return makeChild('', sherpaOutput);
    });
};
const setupSpawnError = (failingCommand: string) => {
    mocks.spawn.mockImplementation((command: string) => {
        if (command.includes(failingCommand)) {
            return {
                stdout: { on: vi.fn() },
                stderr: { on: vi.fn() },
                on: vi.fn((event: string, cb: (code?: number) => void) => { if (event === 'close') cb(1); })
            };
        }
        return { stdout: { on: vi.fn() }, stderr: { on: vi.fn() }, on: vi.fn() };
    });
};

describe('AudioService', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        logger.log.mockClear();
        logger.error.mockClear();
        vi.spyOn(Date, 'now').mockReturnValue(1234567890);
        mocks.homedir.mockReturnValue('/home/test');
        mocks.downloadContentFromMessage.mockResolvedValue(createStream(Buffer.from('media')));
        mocks.existsSync.mockReturnValue(true);
        mocks.mkdir.mockResolvedValue(undefined);
        mocks.writeFile.mockResolvedValue(undefined);
        mocks.readFile.mockResolvedValue('');
        setupSpawn('{"text": "transcribed text"}');
        ({ AudioService } = await import('../../src/services/audio.service.ts'));
    });

    it('creates media directory when it does not exist', () => {
        mocks.existsSync.mockReturnValue(false);

        new AudioService(logger as any);

        expect(mocks.mkdir).toHaveBeenCalledWith(MEDIA_DIR, { recursive: true });
    });

    it('does not throw when media directory creation fails', () => {
        mocks.existsSync.mockReturnValue(false);
        mocks.mkdir.mockRejectedValue(new Error('mkdir denied'));

        expect(() => new AudioService(logger as any)).not.toThrow();
    });

    it('transcribes directly through sherpa-onnx-offline', async () => {
        setupSpawn('{"text": "áudio transcrito"}');

        const service = new AudioService(logger as any);
        const audioMessage = { id: 'audio-1' };

        await expect(service.transcribe(audioMessage)).resolves.toBe('áudio transcrito');

        const inputPath = join(MEDIA_DIR, 'audio_1234567890.ogg');
        expect(mocks.downloadContentFromMessage).toHaveBeenCalledWith(audioMessage, 'audio');
        expect(mocks.writeFile).toHaveBeenCalledWith(inputPath, Buffer.from('media'));
        expect(mocks.spawn).toHaveBeenCalledWith('ffmpeg', expect.any(Array));
        expect(mocks.spawn).toHaveBeenCalledWith(
            join('/home/test', 'sherpa-onnx', 'build', 'bin', 'sherpa-onnx-offline'),
            expect.arrayContaining([expect.stringContaining('tokens.txt'), join(MEDIA_DIR, 'audio_1234567890.wav')])
        );
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('reports a clear error when the sherpa-onnx binary is missing', async () => {
        mocks.existsSync.mockImplementation((p: string) => !String(p).includes('sherpa-onnx-offline'));

        const service = new AudioService(logger as any);

        await expect(service.transcribe({ id: 'audio-2' })).resolves.toContain('sherpa-onnx binary not found');
        expect(mocks.spawn).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalled();
    });

    it('returns the empty-transcription fallback when sherpa-onnx recognizes nothing', async () => {
        setupSpawn('');

        const service = new AudioService(logger as any);

        await expect(service.transcribe({ id: 'audio-3' })).resolves.toBe('[Empty transcription]');
    });

    it('returns a formatted error when audio download fails', async () => {
        mocks.downloadContentFromMessage.mockRejectedValue(new Error('download failed'));

        const service = new AudioService(logger as any);

        await expect(service.transcribe({ id: 'audio-5' })).resolves.toBe(
            '[Transcription error: download failed]'
        );

        expect(logger.error).toHaveBeenCalled();
    });

    it('stringifies non-Error download failures', async () => {
        mocks.downloadContentFromMessage.mockRejectedValue('download failed');

        const service = new AudioService(logger as any);

        await expect(service.transcribe({ id: 'audio-6' })).resolves.toBe(
            '[Transcription error: download failed]'
        );
    });

    it('returns a formatted error when the transcription command fails', async () => {
        setupSpawnError('ffmpeg');

        const service = new AudioService(logger as any);

        await expect(service.transcribe({ id: 'audio-4' })).resolves.toContain(
            '[Transcription error: ffmpeg'
        );
        expect(logger.error).toHaveBeenCalled();
    });
});
