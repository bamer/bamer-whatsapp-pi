import { useMultiFileAuthState } from 'baileys';
import { mkdir, readFile, rm } from 'fs/promises';
import { join } from 'path';
import { fileLog } from './storage-path.js';
import { t } from '../i18n.js';
import { SessionStatus } from '../models/whatsapp.types.js';
import { type Contact } from './session-manager.base.js';
export type { Contact, WhatsAppContact } from './session-manager.base.js';
import { SessionManagerLists } from './session-manager.lists.js';

export class SessionManager extends SessionManagerLists {
    // --- Update list methods ---

    getAutoConnect(): boolean {
        return this.autoConnect;
    }

    async setAutoConnect(value: boolean) {
        this.autoConnect = value;
        await this.saveConfig();
    }

    getMarkIncomingAsRead(): boolean {
        return this.markIncomingAsRead;
    }

    async setMarkIncomingAsRead(value: boolean) {
        this.markIncomingAsRead = value;
        this.markIncomingAsReadDirty = true;
        await this.saveConfig();
    }

    getAssistantName(): string {
        return this.assistantName;
    }

    async setAssistantName(name: string) {
        this.assistantName = name || 'Agent Pi';
        await this.saveConfig();
    }

    getAgentSignature(): string {
        return this.agentSignature;
    }

    async setAgentSignature(signature: string) {
        this.agentSignature = signature;
        await this.saveConfig();
    }

    getLogMaxSizeMB(): number {
        return this.logMaxSizeMB;
    }

    async setLogMaxSizeMB(size: number) {
        this.logMaxSizeMB = size;
        await this.saveConfig();
    }

    getLogRetentionDays(): number {
        return this.logRetentionDays;
    }

    /** Get validation warnings for current contact lists. */
    getValidationWarnings(): string[] {
        return this.validateAndDeduplicateContacts();
    }

    async setLogRetentionDays(days: number) {
        this.logRetentionDays = days;
        await this.saveConfig();
    }

    getUpdateList(): Contact[] {
        return this.updateList;
    }

    /** Reload updateList from config file to pick up external changes. */
    private async reloadUpdateList(): Promise<void> {
        try {
            const data = await readFile(this.configPath, 'utf-8');
            const config = JSON.parse(data);
            this.updateList = (config.updateList || []).map(SessionManagerLists.cleanContact).filter(Boolean) as Contact[];
        } catch {
            // Ignore reload errors, keep existing list
        }
    }

    async isAllowedUpdateTarget(jid: string): Promise<boolean> {
        // Reload updateList from config to pick up external changes
        // (e.g., config modified externally while extension running)
        await this.reloadUpdateList();
        const rawNumber = jid.split('@')[0];
        const normalized = rawNumber.startsWith('+') ? rawNumber : `+${rawNumber}`;
        return this.updateList.some(c => {
            const listNum = c.number.startsWith('+') ? c.number : `+${c.number}`;
            return listNum === normalized || c.number === rawNumber || c.number === jid;
        });
    }

    async addUpdateNumber(number: string, name?: string) {
        const cleanNumber = typeof number === 'string' ? number : (number as any)?.number;
        if (!cleanNumber || typeof cleanNumber !== 'string') return;

        const existing = this.updateList.find(c => c.number === cleanNumber);
        if (!existing) {
            this.updateList.push({ number: cleanNumber, name });
            await this.saveConfig();
        } else if (name && !existing.name) {
            existing.name = name;
            await this.saveConfig();
        }
    }

    async removeUpdateNumber(number: string) {
        this.updateList = this.updateList.filter(c => c.number !== number);
        await this.saveConfig();
    }

    public async isRegistered(): Promise<boolean> {
        await this.syncAuthStateFromDisk();
        return this.hasAuthState;
    }

    async markAuthStateAvailable() {
        if (!this.hasAuthState) {
            this.hasAuthState = true;
            await this.saveConfig();
        }
    }

    async getAuthState() {
        await this.ensureStorageDirectories();
        return await useMultiFileAuthState(this.authStateDir);
    }





    async deleteAuthState() {
        try {
            await rm(this.authStateDir, { recursive: true, force: true });
            await mkdir(this.authStateDir, { recursive: true });
            this.status = 'logged-out';
            this.hasAuthState = false;
            await this.saveConfig();
        } catch (error) {
            fileLog(t('session.manager.failedDeleteAuthState') + ' ' + error);
        }
    }

    getStatus(): SessionStatus {
        return this.status;
    }

    /** Whether an on-disk config was loaded (and therefore is authoritative). */
    hasPersistedConfig(): boolean {
        return this.configReadFromDisk;
    }

    async setStatus(status: SessionStatus) {
        this.status = status;
        // Only a session that actively changed the connection state may
        // persist it. Spectator sessions (no socket, restore path) call
        // markStatusUnowned() instead so saveConfig keeps the on-disk value.
        this.statusDirty = true;
        await this.saveConfig();
    }

    /**
     * Adopt the on-disk status without owning it: the session restores a
     * value for display, but the connection belongs to another live pi
     * instance (or nobody). saveConfig must not write this value back.
     */
    markStatusUnowned(status: SessionStatus) {
        this.status = status;
        this.statusDirty = false;
    }

    getConnectionLockPath(): string {
        return join(this.storagePaths.root, 'connection.lock');
    }

    getBrandVisibility(): boolean {
        return this.brandVisibility;
    }


    async setBrandVisibility(value: boolean) {
        this.brandVisibility = value;
        await this.saveConfig();
    }

    getOpenaiKey(): string {
        return this.openaiKey;
    }

    async setOpenaiKey(key: string) {
        this.openaiKey = key;
        await this.saveConfig();
    }

    getVisionModel(): string {
        return this.visionModel;
    }

    async setVisionModel(model: string) {
        this.visionModel = model;
        await this.saveConfig();
    }

    getOperatorJid(): string {
        return this.operatorJid;
    }

    async setOperatorJid(jid: string) {
        this.operatorJid = jid;
        await this.saveConfig();
    }

    hasSentQrWelcome(): boolean {
        return this.qrWelcomeSent;
    }

    async markQrWelcomeSent() {
        this.qrWelcomeSent = true;
        await this.saveConfig();
    }

    getAuthStateDir(): string {
        return this.authStateDir;
    }

    protected async syncAuthStateFromDisk() {
        const nextHasAuthState = await this.hasCredentialsFile();
        const nextStatus = nextHasAuthState || this.status !== 'connected'
            ? this.status
            : 'disconnected';
        if (nextHasAuthState !== this.hasAuthState || nextStatus !== this.status) {
            this.hasAuthState = nextHasAuthState;
            this.status = nextStatus;
            await this.saveConfig();
        }
    }

    protected async hasCredentialsFile(): Promise<boolean> {
        try {
            await readFile(join(this.authStateDir, 'creds.json'));
            return true;
        } catch {
            return false;
        }
    }
}
