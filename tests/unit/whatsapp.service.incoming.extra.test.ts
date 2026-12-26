import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n, t } from '../../src/i18n.ts';
import { baileysMocks, createSessionManager, appendFileSync } from './helpers/whatsapp-service-mocks.ts';
import { DeliveryDedupe } from '../../src/services/whatsapp.delivery-dedupe.ts';

vi.mock('fs', async () => (await import('./helpers/whatsapp-service-mocks.ts')).fsMockModule);
vi.mock('baileys', async () => (await import('./helpers/whatsapp-service-mocks.ts')).baileysMockModule);

const boot = async (sessionManagerOverrides: Record<string, any> = {}, verbose = false) => {
    const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
    const sessionManager = createSessionManager(sessionManagerOverrides);
    const service = new WhatsAppService(sessionManager as any);
    service.setVerboseMode(verbose);
    await service.start();
    return { service, sessionManager, socket: baileysMocks.sockets[0] };
};

const dmMessage = (overrides: Record<string, any> = {}) => ({
    key: { remoteJid: '5511999998888@s.whatsapp.net', fromMe: false, ...overrides.key },
    message: overrides.message ?? { conversation: 'salut' },
    messageTimestamp: overrides.messageTimestamp ?? 1_800_000_000
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('WhatsAppService — incoming edges', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        appendFileSync.mockImplementation(() => {});
    });

    afterEach(() => vi.restoreAllMocks());

    it('falls back to the JID when a message carries no id', async () => {
        const { service, socket } = await boot();
        const recorded: any[] = [];
        service.setIncomingMessageRecorder((m) => { recorded.push(m); });

        await socket.handlers.get('messages.upsert')!({
            type: 'notify',
            messages: [dmMessage({ key: { id: undefined } })]
        });
        await flush();

        expect(recorded[0].id).toBe('5511999998888@s.whatsapp.net');
    });

    it('logs recents recording failures in verbose mode', async () => {
        const { service, socket } = await boot({}, true);
        service.setIncomingMessageRecorder(() => Promise.reject(new Error('disk full')));

        await socket.handlers.get('messages.upsert')!({ type: 'notify', messages: [dmMessage()] });
        await flush();

        expect(appendFileSync).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('disk full'));
    });

    it('stays quiet when recents recording fails outside verbose mode', async () => {
        const { service, socket } = await boot({}, false);
        service.setIncomingMessageRecorder(() => Promise.reject(new Error('disk full')));

        await socket.handlers.get('messages.upsert')!({ type: 'notify', messages: [dmMessage()] });
        await flush();

        const loggedDiskFull = appendFileSync.mock.calls
            .map(([, line]) => String(line))
            .some((line) => line.includes('disk full'));
        expect(loggedDiskFull).toBe(false);
    });

    it('checks the group JID itself for own messages in groups', async () => {
        const { service, socket, sessionManager } = await boot({
            isConversationAllowed: vi.fn().mockReturnValue(false),
            isAllowedUpdateTarget: vi.fn().mockResolvedValue(false)
        });
        const received: any[] = [];
        service.setMessageCallback((m) => { received.push(m); });

        await socket.handlers.get('messages.upsert')!({
            type: 'notify',
            messages: [dmMessage({ key: { fromMe: true, remoteJid: '120363@g.us' } })]
        });

        expect(sessionManager.isConversationAllowed).toHaveBeenCalledWith('120363@g.us');
        expect(received).toHaveLength(0);
    });

    it('logs duplicate deliveries without a type or id', async () => {
        const { service, socket } = await boot();
        service.setMessageCallback(() => {});
        const payload = { messages: [dmMessage({ key: { id: undefined }, messageTimestamp: undefined })] };

        await socket.handlers.get('messages.upsert')!(payload);
        await socket.handlers.get('messages.upsert')!({ messages: [dmMessage({ key: { id: undefined }, messageTimestamp: undefined })] });
        await flush();

        expect(appendFileSync).toHaveBeenCalledWith(
            expect.anything(),
            expect.stringContaining('type=unknown, id=?')
        );
    });
});

describe('WhatsAppService — send wrappers', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        appendFileSync.mockImplementation(() => {});
    });

    afterEach(() => vi.restoreAllMocks());

    it('reports a failed send with its error', async () => {
        const { service } = await boot();
        (service as any).messageSender = {
            send: vi.fn().mockResolvedValue({ success: false, error: 'nope', attempts: 1 })
        };

        const result = await service.sendMessage('5511999998888@s.whatsapp.net', 'hi');

        expect(result.success).toBe(false);
        expect(appendFileSync).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('nope'));
    });

    it('falls back to the unknown-error text when the failure carries none', async () => {
        const { service } = await boot();
        (service as any).messageSender = {
            send: vi.fn().mockResolvedValue({ success: false, error: undefined, attempts: 1 })
        };

        const result = await service.sendMessage('5511999998888@s.whatsapp.net', 'hi');

        expect(result.success).toBe(false);
        expect(appendFileSync).toHaveBeenCalledWith(
            expect.anything(),
            expect.stringContaining(t('message.sender.unknownError'))
        );
    });

    it('sendMenuMessage stringifies non-Error failures', async () => {
        const { service, socket } = await boot();
        socket.sendMessage.mockRejectedValue('boom');

        const result = await service.sendMenuMessage('5511999998888@s.whatsapp.net', 'hi');

        expect(result).toEqual({ success: false, error: 'Unknown error', attempts: 1 });
    });

    it('sendPresence logs failures in verbose mode', async () => {
        const { service, socket } = await boot({}, true);
        socket.sendPresenceUpdate.mockRejectedValue(new Error('no presence'));

        await service.sendPresence('5511999998888@s.whatsapp.net', 'composing');

        expect(appendFileSync).toHaveBeenCalledWith(
            expect.anything(),
            expect.stringContaining('no presence')
        );
    });

    it('sendPresence stays quiet outside verbose mode', async () => {
        const { service, socket } = await boot({}, false);
        socket.sendPresenceUpdate.mockRejectedValue(new Error('no presence'));

        await service.sendPresence('5511999998888@s.whatsapp.net', 'composing');

        const loggedFailure = appendFileSync.mock.calls
            .map(([, line]) => String(line))
            .some((line) => line.includes('no presence'));
        expect(loggedFailure).toBe(false);
    });

    it('sendMediaMessage reports failures without remembering them', async () => {
        const { service } = await boot();
        (service as any).messageSender = {
            sendMedia: vi.fn().mockResolvedValue({ success: false, error: 'x', attempts: 1 })
        };

        const result = await service.sendMediaMessage('5511999998888@s.whatsapp.net', '/tmp/x.jpg', 'image');

        expect(result.success).toBe(false);
    });
});

describe('WhatsAppService — base helpers', () => {
    beforeEach(() => {
        resetI18n();
        baileysMocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        appendFileSync.mockImplementation(() => {});
    });

    afterEach(() => vi.restoreAllMocks());

    it('reports disconnected when the status says connected but no socket exists', async () => {
        const { WhatsAppService } = await import('../../src/services/whatsapp.service.ts');
        const service = new WhatsAppService(createSessionManager({
            getStatus: vi.fn().mockReturnValue('connected')
        }) as any);

        expect(service.getEffectiveStatus()).toBe('disconnected');

        await service.start();
        expect(service.getEffectiveStatus()).toBe('connected');
    });

    it('normalizes contact numbers and JIDs defensively', async () => {
        const { service } = await boot();

        expect((service as any).normalizeContactNumber('5511999998888')).toBe('+5511999998888');
        expect((service as any).normalizeContactNumber('+5511999998888')).toBe('+5511999998888');
        expect((service as any).normalizeContactNumber('not-a-number')).toBe('not-a-number');
        expect((service as any).normalizeJidForComparison('5511:0')).toBe('5511');
        expect((service as any).normalizeJidForComparison('5511:0@s.whatsapp.net')).toBe('5511@s.whatsapp.net');
    });

    it('logs swallowed non-Error failures', async () => {
        const { service } = await boot();

        (service as any).logSwallowed('test-scope', 'string failure');

        expect(appendFileSync).toHaveBeenCalledWith(
            expect.anything(),
            expect.stringContaining('[swallowed:test-scope] string failure')
        );
    });
});

describe('DeliveryDedupe — pruning and odd payloads', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('prunes deliveries older than the TTL', () => {
        vi.useFakeTimers();
        const dedupe = new DeliveryDedupe();
        const message = { key: { fromMe: false, participant: 'p@s.whatsapp.net' }, messageTimestamp: 100 };

        dedupe.remember(message, '120363@g.us', 'salut');
        vi.advanceTimersByTime(121_000);

        expect(dedupe.isDuplicate(message, '120363@g.us', 'salut')).toBe(false);
    });

    it('falls back to an empty author when neither participant nor JID exists', () => {
        const dedupe = new DeliveryDedupe();
        const message = { key: { fromMe: false } };

        dedupe.remember(message, '120363@g.us', 'salut');

        // Same signature (empty author) but a different JID: not a duplicate.
        expect(dedupe.isDuplicate(message, 'other@g.us', 'salut')).toBe(false);
    });

    it('treats deliveries without a finite timestamp as duplicates', () => {
        const dedupe = new DeliveryDedupe();
        const message = { key: { fromMe: false, participant: 'p@s.whatsapp.net' } };

        dedupe.remember(message, '120363@g.us', 'salut');

        expect(dedupe.isDuplicate(message, '120363@g.us', 'salut')).toBe(true);
    });
});