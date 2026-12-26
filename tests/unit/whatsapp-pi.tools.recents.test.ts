import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetI18n } from '../../src/i18n.ts';
import {
    createMockPi,
    loadExtension,
    mocks,
    parseContent,
} from './helpers/extension-mocks.ts';

vi.mock('../../src/services/session.manager.ts', async () => (await import('./helpers/extension-mocks.ts')).sessionManagerMockModule);
vi.mock('../../src/services/whatsapp.service.ts', async () => (await import('./helpers/extension-mocks.ts')).whatsappServiceMockModule);
vi.mock('../../src/services/recents.service.ts', async () => (await import('./helpers/extension-mocks.ts')).recentsServiceMockModule);
vi.mock('../../src/services/audio.service.ts', async () => (await import('./helpers/extension-mocks.ts')).audioServiceMockModule);
vi.mock('../../src/ui/menu.handler.ts', async () => (await import('./helpers/extension-mocks.ts')).menuHandlerMockModule);
vi.mock('../../src/services/incoming-message.resolver.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMessageResolverMockModule);
vi.mock('../../src/services/incoming-media.service.ts', async () => (await import('./helpers/extension-mocks.ts')).incomingMediaServiceMockModule);

describe('whatsapp-pi tools — recents & registration', () => {
    let pi: ReturnType<typeof createMockPi>;

    beforeEach(async () => {
        resetI18n();
        vi.stubEnv('WHATSAPP_PI_LOCALE', '');
        mocks.reset();
        vi.clearAllMocks();
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});

        const registerExtension = await loadExtension();
        pi = createMockPi();
        registerExtension(pi as any);
    });

    describe('list_wa_conversations', () => {
        it('filters by onlyIncoming / onlyAllowed and applies the limit', async () => {
            const result = await pi.tools.get('list_wa_conversations').execute('tc', {
                onlyIncoming: true,
                onlyAllowed: true,
                limit: 5
            });

            const parsed = parseContent(result);
            expect(parsed.success).toBe(true);
            expect(parsed.count).toBe(1); // only +111 matches both filters
            expect(parsed.conversations[0].senderNumber).toBe('+111@s.whatsapp.net');
        });

        it('returns everything without filters', async () => {
            const parsed = parseContent(
                await pi.tools.get('list_wa_conversations').execute('tc', {})
            );
            expect(parsed.count).toBe(2);
        });
    });

    it('registers all six WhatsApp tools up-front', () => {
        for (const name of [
            'send_wa_message',
            'send_reaction',
            'send_wa_media',
            'add_wa_group_participant',
            'remove_wa_group_participant',
            'list_wa_conversations',
        ]) {
            expect(pi.tools.has(name)).toBe(true);
        }
    });
});
