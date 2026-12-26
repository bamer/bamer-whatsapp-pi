import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { appendFileSync, baileysMocks, createSessionManager } from './helpers/whatsapp-service-mocks.ts';

vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

/** Lines written through the log sink (appendFileSync(path, line)). */
const loggedLines = () => appendFileSync.mock.calls.map((call) => String(call[1] ?? ''));

const boot = async (overrides: Record<string, any> = {}, verbose = false) => {
    const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
    const sessionManager = createSessionManager(overrides);
    const service = new WhatsAppService(sessionManager as any);
    service.setVerboseMode(verbose);
    await service.start();
    return { service, sessionManager, socket: service.getSocket()! };
};

describe('WhatsAppService — incoming diagnostics', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('logs an unreadable payload instead of swallowing it', async () => {
        const { service } = await boot();

        const text = (service as any).extractText({ somethingWeirdMessage: { a: 1 } });

        expect(text).toContain('Unsupported');
        expect(loggedLines().some((line) => line.includes('Unsupported message content'))).toBe(true);
    });

    it('returns an empty preview for a missing payload', async () => {
        const { service } = await boot();

        expect((service as any).extractText(undefined)).toContain('unavailable');
    });

    it('never treats a message as Pi-generated when no signature is set', async () => {
        const { service } = await boot({ getAgentSignature: vi.fn().mockReturnValue('') });

        expect((service as any).isPiGeneratedMessage('anything π')).toBe(false);
    });

    it('drops a message ending with the agent signature', async () => {
        const { service, socket } = await boot();
        const callback = vi.fn();
        service.setMessageCallback(callback);

        await socket.handlers.get('messages.upsert')!({
            messages: [{
                key: { remoteJid: '+33123456789@s.whatsapp.net', id: 'SIG-1' },
                message: { conversation: 'my own echo π' },
                messageTimestamp: 1_800_000_000
            }]
        });

        expect(callback).not.toHaveBeenCalled();
    });

    it('falls back to Date.now() for a junk timestamp', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(55_555);
        const { service } = await boot();

        expect((service as any).getIncomingTimestamp('not-a-number')).toBe(55_555);
        expect((service as any).getIncomingTimestamp(undefined)).toBe(55_555);
        expect((service as any).getIncomingTimestamp('1800000001')).toBe(1_800_000_001);
    });

    it('logs a failing recents recorder in verbose mode', async () => {
        const { service, socket } = await boot({}, true);
        service.setIncomingMessageRecorder(() => Promise.reject(new Error('disk full')));

        await socket.handlers.get('messages.upsert')!({
            messages: [{
                key: { remoteJid: '+33123456789@s.whatsapp.net', id: 'REC-1' },
                message: { conversation: 'hello' },
                messageTimestamp: 1_800_000_000
            }]
        });
        await vi.waitFor(() => expect(
            loggedLines().some((line) => line.includes('Failed to record recent message'))
        ).toBe(true));
    });

    it('records the reaction target of a reaction message', async () => {
        const { service, socket } = await boot();
        const recorded: any[] = [];
        service.setIncomingMessageRecorder((message) => { recorded.push(message); });

        await socket.handlers.get('messages.upsert')!({
            messages: [{
                key: { remoteJid: '+33123456789@s.whatsapp.net', id: 'RX-1' },
                message: {
                    reactionMessage: { text: '👍', key: { id: 'TARGET', remoteJid: '+33123456789@s.whatsapp.net' } }
                },
                messageTimestamp: 1_800_000_000
            }]
        });
        await vi.waitFor(() => expect(recorded).toHaveLength(1));

        expect(recorded[0]).toMatchObject({ reactionEmoji: '👍', reactionTargetId: 'TARGET' });
    });
});
