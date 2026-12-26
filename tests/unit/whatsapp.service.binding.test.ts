import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SessionManager } from '../../src/services/session.manager.ts';
import { WhatsAppService } from '../../src/services/whatsapp.service.ts';
import { cleanupTempStorageRoots, makeTempStorageRoot } from './temp-storage.ts';
describe('WhatsAppService — group binding', () => {
    let whatsappService: WhatsAppService;
    let sessionManager: SessionManager;

    beforeEach(() => {
        sessionManager = new SessionManager(makeTempStorageRoot());
        whatsappService = new WhatsAppService(sessionManager);
    });

    afterEach(() => {
        cleanupTempStorageRoots();
    });
    describe('Group Binding', () => {
        it('should process group messages when bound to that group', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            whatsappService.setGroupBinding('120363012345@g.us');
            await sessionManager.addAllowedGroup('120363012345@g.us');

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363012345@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: { conversation: 'Hello from group' },
                    pushName: 'Ana'
                }]
            });
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it('should ignore group messages from a different group', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            whatsappService.setGroupBinding('120363012345@g.us');
            await sessionManager.addAllowedGroup('120363012345@g.us');

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363099999@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: { conversation: 'Hello from other group' },
                    pushName: 'Ana'
                }]
            });
            expect(callback).not.toHaveBeenCalled();
        });

        it('should ignore individual messages when a group is bound', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            whatsappService.setGroupBinding('120363012345@g.us');
            await sessionManager.addAllowedGroup('120363012345@g.us');

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '5511999998888@s.whatsapp.net' },
                    message: { conversation: 'Hello individual' },
                    pushName: 'Ana'
                }]
            });
            expect(callback).not.toHaveBeenCalled();
        });

        it('should track group as ignored when no group binding and group not in allow list', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            // No group binding set, group JID not in allow list

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363012345@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: { conversation: 'Hello from group' },
                    pushName: 'Ana'
                }]
            });
            // Should NOT call the message callback (not allowed)
            expect(callback).not.toHaveBeenCalled();
        });

        it('should process group messages when group JID is in allowed groups (no binding)', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            await sessionManager.addAllowedGroup('120363012345@g.us');

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363012345@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: { conversation: 'Hello from group' },
                    pushName: 'Ana'
                }]
            });
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it('should set lastRemoteJid to the group JID for group messages', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            whatsappService.setGroupBinding('120363012345@g.us');
            await sessionManager.addAllowedGroup('120363012345@g.us');

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363012345@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: { conversation: 'Hello' },
                    pushName: 'Ana'
                }]
            });
            expect(whatsappService.getLastRemoteJid()).toBe('120363012345@g.us');
        });

        it('should require the bound group to be in allowed groups', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            whatsappService.setGroupBinding('120363012345@g.us');

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363012345@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: { conversation: 'Hello from group' },
                    pushName: 'Ana'
                }]
            });
            expect(callback).not.toHaveBeenCalled();

            await sessionManager.addAllowedGroup('120363012345@g.us');
            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363012345@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: { conversation: 'Hello from group' },
                    pushName: 'Ana'
                }]
            });
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it('should process allowed group messages without passive gating', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            await sessionManager.addAllowedGroup('120363012345@g.us');
            (whatsappService as any).socket = {
                user: { lid: 'bot@lid' },
                groupMetadata: vi.fn().mockResolvedValue({ id: '120363012345@g.us', subject: 'Team', participants: [] })
            };

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363012345@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: { conversation: 'Hello from group' },
                    pushName: 'Ana'
                }]
            });
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it('should process image captions in allowed groups', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            await sessionManager.addAllowedGroup('120363012345@g.us');
            (whatsappService as any).socket = {
                user: { id: 'bot:0@s.whatsapp.net' },
                groupMetadata: vi.fn().mockResolvedValue({ id: '120363012345@g.us', subject: 'Team', participants: [] })
            };

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363012345@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: {
                        imageMessage: {
                            contextInfo: {
                                mentionedJid: ['bot@s.whatsapp.net']
                            }
                        }
                    } as any,
                    pushName: 'Ana'
                }]
            });
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it('should allow group messages even when no agent candidates exist', async () => {
            const callback = vi.fn();
            whatsappService.setMessageCallback(callback);
            await sessionManager.setStatus('connected');
            await sessionManager.addAllowedGroup('120363012345@g.us');
            (whatsappService as any).socket = {
                user: undefined,
                groupMetadata: vi.fn().mockResolvedValue({ id: '120363012345@g.us', subject: 'Team', participants: [] })
            };

            await whatsappService.handleIncomingMessages({
                messages: [{
                    key: { remoteJid: '120363012345@g.us', participant: '5511999998888@s.whatsapp.net' },
                    message: {
                        extendedTextMessage: {
                            text: 'hello',
                            contextInfo: {
                                mentionedJid: []
                            }
                        }
                    },
                    pushName: 'Ana'
                }]
            });
            expect(callback).toHaveBeenCalledTimes(1);
        });
    });

});