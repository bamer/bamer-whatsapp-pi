import { DisconnectReason } from 'baileys';
import { readFileSync, unlinkSync, writeFileSync } from 'fs';
import { t } from '../i18n.js';
import { createStoragePaths } from './storage-path.js';
import { WhatsAppServiceConnection } from './whatsapp.service.connection.js';
import type { BaileysGroupMetadata, ConnectionUpdateEvent, LastDisconnectLike, WhatsAppSocketLike, WhatsAppStartOptions } from './whatsapp.service.types.js';
import { fileLog } from './whatsapp.service.types.js';
import { getDisconnectStatusCode, getErrorMessage, isAuthRejected, isBadMacError, isSocketUsable } from './whatsapp.socket-health.js';

export abstract class WhatsAppServiceEvents extends WhatsAppServiceConnection {
    protected async handleConnectionUpdate(update: ConnectionUpdateEvent, options: WhatsAppStartOptions) {
        const { connection, lastDisconnect, qr } = update;
        const allowPairingOnAuthFailure = options.allowPairingOnAuthFailure ?? true;

        if (qr) {
            await this.handlePairingQr(qr);
        }

        if (connection === 'close') {
            await this.handleConnectionClosed(lastDisconnect, allowPairingOnAuthFailure, options);
            return;
        }

        if (connection === 'open') {
            await this.handleConnectionOpen();
        }
    }

    protected async handlePairingQr(qr: string) {
        await this.sessionManager.setStatus('pairing');
        this.onQRCode?.(qr);
        this.onStatusUpdate?.(t('service.whatsapp.typeToConnect'));
        this.qrWasShown = true;
    }

    protected writeConnectionLock() {
        try {
            writeFileSync(createStoragePaths().root + '/connection.lock', JSON.stringify({ pid: process.pid, ts: Date.now() }));
        } catch (error) {
            // A missing lock lets a second instance grab the connection.
            this.logSwallowed('write-connection-lock', error);
        }
    }

    removeConnectionLockIfOurs() {
        try {
            const lockPath = createStoragePaths().root + '/connection.lock';
            const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: number };
            if (lock.pid === process.pid) unlinkSync(lockPath);
        } catch (error) {
            // Usually "no lock file", which is fine; anything else is not.
            this.logSwallowed('remove-connection-lock', error);
        }
    }

    /**
     * Release the extension runtime without tearing the WhatsApp connection
     * down. Used when pi replaces or reloads the session (reason !== 'quit'):
     * the socket is parked on globalThis so the next runtime can adopt it
     * instead of reconnecting (and dropping) a healthy link.
     */
    detachRuntimeOnly() {
        if (!this.socket) return;
        // The socket's Baileys listeners already captured this runtime's
        // callbacks. Those callbacks close over the extension ctx, which pi
        // invalidates the moment the session is replaced ('reload'): calling
        // ctx.ui.setStatus() from a parked socket throws
        // "This extension ctx is stale after session replacement or reload".
        // So re-wrap the callbacks to the state only — never to the old ctx —
        // and let the adopting runtime install its own.
        (globalThis as Record<string, unknown>).__whatsappPiDetachedSocket = {
            socket: this.socket,
            everConnected: this.everConnected,
            reconnectAttempts: this.reconnectAttempts,
            // Deliberately NOT carried over: they are bound to the old ctx.
            pendingStatus: this.sessionManager.getStatus(),
            storageRoot: createStoragePaths().root,
        };
        this.onStatusUpdate = undefined;
        this.onQRCode = undefined;
        this.onIncomingMessageRecorded = undefined;
        this.restoreBaileysConsoleFilter?.();
        this.restoreBaileysConsoleFilter = undefined;
        this.clearReconnectTimeout();
        this.socket = undefined;
        this.isReconnecting = false;
    }

    /** Adopt a socket parked by detachRuntimeOnly() in a previous runtime. */
    adoptDetachedSocket(): boolean {
        const parked = (globalThis as Record<string, any>).__whatsappPiDetachedSocket;
        if (!parked?.socket) return false;
        if (parked.storageRoot !== createStoragePaths().root) return false;
        // A parked socket may have died while no runtime was watching it: only
        // adopt a live one, otherwise bury it and let a fresh connect happen.
        this.socket = parked.socket;
        if (!isSocketUsable(this.socket as any)) {
            this.socket = undefined;
            (globalThis as Record<string, unknown>).__whatsappPiDetachedSocket = undefined;
            fileLog('[WhatsApp-Pi] Detached socket is dead — discarded instead of adopted');
            try {
                parked.socket.end?.(undefined);
            } catch (error) {
                this.logSwallowed('discard-dead-detached-socket', error);
            }
            return false;
        }
        this.everConnected = Boolean(parked.everConnected);
        this.reconnectAttempts = parked.reconnectAttempts ?? 0;
        // The Baileys listeners still reference the OLD runtime's callbacks.
        // Re-bind them to this runtime so no stale ctx is ever called.
        this.rebindSocketListeners();
        (globalThis as Record<string, unknown>).__whatsappPiDetachedSocket = undefined;
        return true;
    }

    /**
     * Point the adopted socket's listeners at this runtime's callbacks.
     *
     * Baileys handlers were registered by the previous runtime and close over
     * its callbacks, which in turn close over a revoked ctx. Replacing them
     * with this runtime's handlers is what keeps ctx calls safe after a reload.
     */
    protected rebindSocketListeners(): void {
        const socket = this.socket;
        if (!socket) return;
        socket.ev.removeAllListeners('messages.upsert');
        socket.ev.on('messages.upsert', (event: any) => {
            this.handleIncomingMessages(event);
        });
        socket.ev.removeAllListeners('connection.update');
        socket.ev.on('connection.update', (update: any) => {
            void this.handleConnectionUpdate(update, this.startOptions);
        });
    }

    protected async handleConnectionOpen() {
        fileLog(t('service.whatsapp.connectionOpened'));

        this.everConnected = true;
        this.isReconnecting = false;
        this.reconnectAttempts = 0;
        this.clearReconnectTimeout();
        this.clearHandshakeTimeout();
        await this.saveCreds?.();
        await this.sessionManager.markAuthStateAvailable();
        await this.sessionManager.setStatus('connected');
        this.writeConnectionLock();
        this.onStatusUpdate?.(t('service.whatsapp.connected'));
        this.startWatchdog(this.startOptions);

        // Sync real group names (subjects) right after connecting so display
        // never falls back to stale/incorrect local aliases.
        void this.refreshGroupSubjects();

        if (this.qrWasShown) {
            this.qrWasShown = false;
            fileLog(t('service.whatsapp.qrConnected'));
            fileLog(t('service.whatsapp.qrWelcomeMessage'));
            void this.sendQrWelcome();
        }
    }

    protected async sendQrWelcome(): Promise<void> {
        const rawId = this.socket?.user?.id;
        if (!rawId) return;
        const selfJid = this.normalizeJidForComparison(rawId);
        await this.sessionManager.setOperatorJid(selfJid);
        // Send the operator welcome reminder only once per install — it was
        // re-spamming on every QR reconnect.
        if (this.sessionManager.hasSentQrWelcome()) return;
        try {
            await this.socket?.sendMessage(selfJid, { text: t('service.whatsapp.qrWelcomeMessage') });
            await this.sessionManager.markQrWelcomeSent();
        } catch (error) {
            // Welcome send failure must not abort the session, but it is the
            // first proof that an outgoing path is broken.
            this.logSwallowed('qr-welcome-send', error);
        }
    }

    public getOperatorJid(): string {
        return this.sessionManager.getOperatorJid();
    }

    protected async handleConnectionClosed(
        lastDisconnect: LastDisconnectLike | undefined,
        allowPairingOnAuthFailure: boolean,
        options: WhatsAppStartOptions
    ) {
        const statusCode = getDisconnectStatusCode(lastDisconnect?.error);
        const errorMessage = getErrorMessage(lastDisconnect?.error);
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        const isBadMac = isBadMacError(errorMessage);
        const authRejected = isAuthRejected(statusCode, errorMessage);
        const shouldTreatAsLoggedOut = isBadMac || authRejected;

        if (this.intentionalStop) {
            return;
        }

        // Connection lifecycle is always journaled: a silent close is exactly
        // how a 9-hour dead socket went unnoticed (diagnostics were verbose-only).
        fileLog(t('service.whatsapp.connectionClosed', { statusCode: statusCode ?? 'unknown', shouldReconnect: String(shouldReconnect) })
            + ` (reason: ${errorMessage || 'none'})`);

        if (shouldTreatAsLoggedOut) {
            fileLog(t('service.whatsapp.sessionRejected', { statusCode: statusCode ?? 'unknown' }));
            if (isBadMac) {
				fileLog(t('service.whatsapp.badMacDetected'));
                fileLog(t('service.whatsapp.runClearAuth'));
                this.onStatusUpdate?.(t('service.whatsapp.sessionErrorBadMac'));
            } else if (authRejected && allowPairingOnAuthFailure) {
                this.onStatusUpdate?.('| WhatsApp: Session Preserved (Reconnect Failed)');
            }
            this.cleanupSocket();
            this.isReconnecting = false;
            this.reconnectAttempts = 0;
            await this.sessionManager.setStatus('disconnected');
            if (!isBadMac) {
                this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
            }
            return;
        }

        if (statusCode === DisconnectReason.connectionReplaced) {
            fileLog(t('service.whatsapp.connectionReplaced'));
            this.cleanupSocket();
            this.isReconnecting = false;
            this.reconnectAttempts = 0;
            await this.sessionManager.setStatus('disconnected');
            this.onStatusUpdate?.(t('service.whatsapp.conflict'));
            return;
        }

        if (shouldReconnect && !this.isReconnecting) {
            await this.saveCreds?.();
            this.cleanupSocket();
            if (statusCode !== undefined) {
                fileLog(`[WhatsApp-Pi] Transient disconnect [${statusCode}] — retrying with backoff`);
            }
            this.scheduleReconnect(options);
        } else if (!shouldReconnect) {
            this.reconnectAttempts = 0;
            await this.sessionManager.setStatus('logged-out');
            this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
        }
    }

    protected async registerSocketListeners(socket: WhatsAppSocketLike, options: WhatsAppStartOptions, saveCreds: () => Promise<void>) {
        socket.ev.on('creds.update', async () => {
            await saveCreds();
            await this.sessionManager.markAuthStateAvailable();
        });

        socket.ev.on('connection.update', async (update) => {
            await this.handleConnectionUpdate(update, options);
        });

        this.contactsService.attach(socket);

        // Live group metadata sync — Baileys docs recommend refreshing the
        // cachedGroupMetadata store on these events, otherwise group sessions
        // go stale and outgoing group messages fail to decrypt on recipients.
        socket.ev.on('groups.upsert', (groups) => {
            for (const group of groups) {
                this.applyGroupMetadata(group as BaileysGroupMetadata);
            }
        });

        socket.ev.on('groups.update', (updates) => {
            void this.handleGroupUpdates(updates);
        });

        socket.ev.on('group-participants.update', (update) => {
            void this.refreshGroupMetadata(update.id);
        });

        socket.ev.on('messages.upsert', (payload) => {
            void this.handleIncomingMessages(payload);
        });
    }

    async stop() {
        this.removeConnectionLockIfOurs();
        this.intentionalStop = true;
        try {
            await this.saveCreds?.();
        } catch (error) {
            // Losing creds on shutdown forces a re-pair later: always visible.
            fileLog(t('service.whatsapp.failedPersistAuthState') + ' ' + error);
        }

        this.cleanupSocket();
        this.clearHandshakeTimeout();
        this.isReconnecting = false;
        // A spectator session (started while another pi holds the WhatsApp
        // connection) never owned the socket: its shutdown must not write
        // 'disconnected' over the owner's live 'connected' status.
        if (this.everConnected) {
            await this.sessionManager.setStatus('disconnected');
        }
        this.onStatusUpdate?.(t('service.whatsapp.disconnected'));
    }

    async logout() {
        this.intentionalStop = true;
        // Try to logout via socket, but don't fail if socket is already closed
        try {
            await this.socket?.logout();
        } catch (error) {
            fileLog(`[WhatsApp-Pi] logout socket call failed (likely already disconnected): ${error}`);
        }
        // Always delete auth state so user can re-pair with QR
        try {
            await this.sessionManager.deleteAuthState();
        } catch (error) {
            fileLog(`[WhatsApp-Pi] deleteAuthState failed: ${error}`);
        }
    }
}
