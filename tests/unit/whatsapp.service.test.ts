import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SessionManager } from '../../src/services/session.manager.ts';
import { WhatsAppService } from '../../src/services/whatsapp.service.ts';
import { cleanupTempStorageRoots, makeTempStorageRoot } from './temp-storage.ts';
describe('WhatsAppService Filtering', () => {
    let whatsappService: WhatsAppService;
    let sessionManager: SessionManager;

    beforeEach(() => {
        sessionManager = new SessionManager(makeTempStorageRoot());
        whatsappService = new WhatsAppService(sessionManager);
    });

    afterEach(() => {
        cleanupTempStorageRoots();
    });
    it('should only process messages if status is connected', async () => {
        const callback = vi.fn();
        whatsappService.setMessageCallback(callback);
        
        await sessionManager.setStatus('disconnected');
        // Simulate message
        whatsappService.handleIncomingMessages({ 
            messages: [{ 
                key: { remoteJid: '123@s.net' },
                message: { conversation: 'Hello' }
            }] 
        });
        
        expect(callback).not.toHaveBeenCalled();
    });

    it('should report disconnected effective status when persisted status is connected but socket is absent', async () => {
        await sessionManager.setStatus('connected');

        expect(whatsappService.getStatus()).toBe('connected');
        expect(whatsappService.getEffectiveStatus()).toBe('disconnected');
    });

    it('should only process messages if sender is in allow list', async () => {
        const callback = vi.fn();
        whatsappService.setMessageCallback(callback);
        
        await sessionManager.setStatus('connected');
        await sessionManager.addNumber('+1234567890');

        // Allowed
        whatsappService.handleIncomingMessages({ 
            messages: [{ 
                key: { remoteJid: '1234567890@s.whatsapp.net' },
                message: { conversation: 'Hello' }
            }] 
        });
        expect(callback).toHaveBeenCalledTimes(1);

        // Not Allowed
        whatsappService.handleIncomingMessages({ 
            messages: [{ 
                key: { remoteJid: '0987654321@s.whatsapp.net' },
                message: { conversation: 'Hello' }
            }] 
        });
        expect(callback).toHaveBeenCalledTimes(1); // Still 1
    });

    it('should resolve an allowed contact JID to its configured send phone number for outbound replies', async () => {
        await sessionManager.addNumber('+1234567890');
        await sessionManager.setContactSendNumber('+1234567890', '+5511999998888');

        expect(whatsappService.resolveOutboundRecipientJid('1234567890@s.whatsapp.net')).toBe('5511999998888@s.whatsapp.net');
    });

    it('should resolve an allowed contact LID to its configured send phone number for outbound replies', async () => {
        await sessionManager.addNumber('1234567890@lid');
        await sessionManager.setContactSendNumber('1234567890@lid', '+5511999998888');

        expect(whatsappService.resolveOutboundRecipientJid('1234567890@lid')).toBe('5511999998888@s.whatsapp.net');
    });

    it('should keep group reply targets as group JIDs', () => {
        expect(whatsappService.resolveOutboundRecipientJid('120363012345@g.us')).toBe('120363012345@g.us');
    });

    it('should accept messages sent by me fromMe without pi symbol "π" at last letter', async () => {
        const callback = vi.fn();
        whatsappService.setMessageCallback(callback);
        
        sessionManager.setStatus('connected');
        sessionManager.addNumber('+1234567890');

        // fromMe is true and does NOT end with π
        await whatsappService.handleIncomingMessages({    
            messages: [{ 
                key: { remoteJid: '1234567890@s.whatsapp.net', fromMe: true },
                message: { conversation: 'Testing Pi' }
            }] 
        });
        expect(callback).toHaveBeenCalledTimes(1);
    });

    it('should ignore messages sent by yourself using my own number ("fromMe" with pi symbol "π" at last letter)', () => {
        const callback = vi.fn();
        whatsappService.setMessageCallback(callback);
        
        sessionManager.setStatus('connected');
        sessionManager.addNumber('+1234567890');

        // fromMe is true and ends with π
        whatsappService.handleIncomingMessages({    
            messages: [{ 
                key: { remoteJid: '1234567890@s.whatsapp.net', fromMe: true },
                message: { conversation: 'Testing Pi π' }
            }] 
        });
        expect(callback).not.toHaveBeenCalled();
    });
    describe('Duplicate delivery dedupe', () => {
        // WhatsApp delivers one photo twice — a downscaled copy and the full
        // resolution one — under two different IDs but with an identical
        // timestamp. Both used to reach onMessage, starting two assistant
        // turns for a single photo Ben sent.
        it('drops the second copy of the same photo even with a different id and size', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            await sessionManager.addNumber('33684136128');

            const base = {
                key: {
                    remoteJid: '33684136128@s.whatsapp.net',
                    fromMe: true,
                    participant: '33684136128@s.whatsapp.net',
                },
                message: { imageMessage: { mimetype: 'image/jpeg' } },
                messageTimestamp: 1796635057,
            };

            await whatsappService.handleIncomingMessages({
                type: 'notify',
                messages: [{ ...base, key: { ...base.key, id: 'ACC44C74B55C8E87C7BA779EF183261A' } }],
            });
            await whatsappService.handleIncomingMessages({
                type: 'append',
                // The second copy can be stamped a second later and carry a
                // different participant field.
                messages: [{
                    ...base,
                    key: { ...base.key, id: 'AC8361A399C72BC7B1849E6C6960E07B', participant: '999@lid' },
                    messageTimestamp: 1796635058,
                }],
            });

            expect(callback).toHaveBeenCalledTimes(1);
        });

        it('delivers the same text again when it is sent well after the first copy', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            await sessionManager.addNumber('33684136128');

            for (const [id, ts] of [['ID-1', 1796635057], ['ID-2', 1796635100]] as const) {
                await whatsappService.handleIncomingMessages({
                    messages: [{
                        key: { remoteJid: '33684136128@s.whatsapp.net', fromMe: true, id },
                        message: { conversation: 'Same caption' },
                        messageTimestamp: ts,
                    }],
                });
            }

            expect(callback).toHaveBeenCalledTimes(2);
        });

        it('still delivers two genuinely different messages sent in the same second', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            await sessionManager.addNumber('33684136128');

            for (const text of ['First', 'Second']) {
                await whatsappService.handleIncomingMessages({
                    messages: [{
                        key: {
                            remoteJid: '33684136128@s.whatsapp.net',
                            fromMe: true,
                            id: `ID-${text}`,
                        },
                        message: { conversation: text },
                        messageTimestamp: 1796635057,
                    }],
                });
            }

            expect(callback).toHaveBeenCalledTimes(2);
        });

        it('does not cache a delivery rejected by the allow list', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');

            const message = {
                key: { remoteJid: '999999@s.whatsapp.net', fromMe: true, id: 'X1' },
                message: { conversation: 'Hello' },
                messageTimestamp: 1796635057,
            };

            // Blocked: sender is not allowed yet.
            await whatsappService.handleIncomingMessages({ messages: [message] });
            expect(callback).not.toHaveBeenCalled();

            // Allowed now — the same text must NOT be treated as a duplicate.
            await sessionManager.addNumber('999999');
            await whatsappService.handleIncomingMessages({ messages: [message] });
            expect(callback).toHaveBeenCalledTimes(1);
        });
    });

});