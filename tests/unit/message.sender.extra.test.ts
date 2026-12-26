import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import { MessageSender } from '../../src/services/message.sender.ts';

// Keep fileLog() from appending to the real ~/.pi log during tests.
const fsMocks = vi.hoisted(() => ({
    appendFileSync: vi.fn(),
    readFileSync: vi.fn()
}));

vi.mock('fs', () => ({
    appendFileSync: fsMocks.appendFileSync,
    readFileSync: fsMocks.readFileSync,
    default: { appendFileSync: fsMocks.appendFileSync, readFileSync: fsMocks.readFileSync }
}));

describe('MessageSender — non-Error failures and empty responses', () => {
    const logger = { info: vi.fn(), log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const whatsappService = {
        getStatus: vi.fn(),
        getSocket: vi.fn(),
        isVerbose: vi.fn().mockReturnValue(false),
        getLogger: vi.fn().mockReturnValue(logger),
        getBrandVisibility: vi.fn().mockReturnValue(true),
        getAgentSignature: vi.fn().mockReturnValue(''),
        prepareGroupSession: vi.fn().mockResolvedValue(undefined),
        recordSentMessage: vi.fn()
    };

    beforeEach(() => {
        resetI18n();
        vi.clearAllMocks();
        whatsappService.getStatus.mockReturnValue('connected');
        whatsappService.getBrandVisibility.mockReturnValue(true);
        whatsappService.getLogger.mockReturnValue(logger);
        fsMocks.appendFileSync.mockImplementation(() => {});
        fsMocks.readFileSync.mockReturnValue(Buffer.from('bin'));
    });

    it('handles a response without a message key', async () => {
        whatsappService.getSocket.mockReturnValue({ sendMessage: vi.fn().mockResolvedValue({}) });
        const sender = new MessageSender(whatsappService as any);

        const result = await sender.send({ recipientJid: '111@s.whatsapp.net', text: 'hi' });

        expect(result.success).toBe(true);
        expect(result.messageId).toBeUndefined();
    });

    it('handles a null send response', async () => {
        whatsappService.getSocket.mockReturnValue({ sendMessage: vi.fn().mockResolvedValue(null) });
        const sender = new MessageSender(whatsappService as any);

        const result = await sender.send({ recipientJid: '111@s.whatsapp.net', text: 'hi' });

        expect(result.success).toBe(true);
    });

    it('reports unknown-error text when the failure is not an Error instance', async () => {
        vi.useFakeTimers();
        try {
            whatsappService.getSocket.mockReturnValue({
                sendMessage: vi.fn().mockRejectedValue('boom-string')
            });
            const sender = new MessageSender(whatsappService as any);

            const promise = sender.send({
                recipientJid: '111@s.whatsapp.net',
                text: 'hi',
                options: { maxRetries: 2 }
            });
            await vi.advanceTimersByTimeAsync(30_000);
            const result = await promise;

            expect(result.success).toBe(false);
            expect(result.error).not.toBe('boom-string');
            expect(result.attempts).toBe(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('uses the group backoff and stringifies non-Error group failures', async () => {
        vi.useFakeTimers();
        try {
            const sendMessage = vi.fn().mockRejectedValue('group-boom');
            whatsappService.getSocket.mockReturnValue({ sendMessage });
            const sender = new MessageSender(whatsappService as any);

            const promise = sender.send({
                recipientJid: '120363409409770410@g.us',
                text: 'hi'
            });
            // Groups always retry 5 times with a 5s-based backoff.
            await vi.advanceTimersByTimeAsync(200_000);
            const result = await promise;

            expect(result.success).toBe(false);
            expect(sendMessage).toHaveBeenCalledTimes(5);
        } finally {
            vi.useRealTimers();
        }
    });

    it('sendMedia stringifies non-Error failures', async () => {
        vi.useFakeTimers();
        try {
            whatsappService.getSocket.mockReturnValue({
                sendMessage: vi.fn().mockRejectedValue('media-boom')
            });
            const sender = new MessageSender(whatsappService as any);

            const promise = sender.sendMedia('111@s.whatsapp.net', '/tmp/x.jpg', 'image');
            await vi.advanceTimersByTimeAsync(10_000);
            const result = await promise;

            expect(result.success).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });

    it('participant helpers stringify non-Error rejections', async () => {
        whatsappService.getSocket.mockReturnValue({
            groupParticipantsUpdate: vi.fn().mockRejectedValue('no-admin')
        });
        const sender = new MessageSender(whatsappService as any);

        const add = await sender.addGroupParticipants('123@g.us', ['+111']);
        const remove = await sender.removeGroupParticipants('123@g.us', ['+111']);

        expect(add).toEqual({ success: false, error: 'no-admin' });
        expect(remove).toEqual({ success: false, error: 'no-admin' });
    });
});