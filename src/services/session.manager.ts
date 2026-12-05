import { fileLog } from './storage-path.js';
import { useMultiFileAuthState } from 'baileys';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'fs/promises';
import { basename, join } from 'path';
import { t } from '../i18n.js';
import { SessionStatus } from '../models/whatsapp.types.js';
import {
    createStoragePaths,
    ensureStorageDirectories as ensureStorageRoots,
    getDefaultLegacyStorageRoot,
    getDefaultStorageRoot,
    migrateLegacyStorage,
    type StoragePaths
} from './storage-path.js';

export interface Contact {
    number: string;
    name?: string;
    sendNumber?: string;
    /** Comma-separated ISO 639-1 codes in priority order (e.g. `lo,en`). */
    languages?: string;
}

export interface WhatsAppContact {
    id: string;
    lid?: string;
    phoneNumber?: string;
    name?: string;
    notify?: string;
    username?: string;
    verifiedName?: string;
    imgUrl?: string | null;
    status?: string;
}

export class SessionManager {
    private readonly storagePaths: StoragePaths;
    private authStateDir: string;
    private readonly configPath: string;

    static isGroupJid(jid: string): boolean {
        return jid.endsWith('@g.us');
    }

    public static cleanContact(item: any): Contact | null {
        if (typeof item === 'string') return { number: item };
        if (item && typeof item === 'object') {
            let num = item.number;
            while (num && typeof num === 'object' && num.number) {
                num = num.number;
            }
            if (typeof num === 'string') {
                const sendNumber = typeof item.sendNumber === 'string' ? item.sendNumber : undefined;
                const languages = typeof item.languages === 'string' ? item.languages : undefined;
                return { number: num, name: item.name, sendNumber, languages };
            }
        }
        return null;
    }

    /**
     * Sets a group-specific auth directory so each agent bound to a group
     * registers as its own WhatsApp linked device.
     */
    setGroupJidForAuth(groupJid: string) {
        const sanitized = groupJid.replace(/[^a-zA-Z0-9]/g, '_');
        this.authStateDir = join(this.storagePaths.root, `auth-${sanitized}`);
    }

    private status: SessionStatus = 'logged-out';
    // Tracks whether THIS session has real authority over the connection
    // status (it started the socket or explicitly stopped it). A spectator
    // session (started while another pi holds the connection) must never
    // write its stale in-memory status back to config.json — that was
    // overwriting 'connected' with 'disconnected' on every new session.
    private statusDirty = false;
    /**
     * Numbers/groups this session explicitly removed. saveConfig() merges the
     * on-disk lists back in so concurrent sessions do not lose each other's
     * additions — but that merge resurrects anything deleted, making removal
     * impossible. Removals are recorded here and filtered out after the merge.
     */
    private removedNumbers = new Set<string>();
    private allowList: Contact[] = [];
    private allowedGroups: Contact[] = [];
    private ignoredNumbers: Contact[] = [];
    private updateList: Contact[] = [];
    private replyGroups: Contact[] = [];
    private replyGroupsDirty = false;
    private whatsappContacts: WhatsAppContact[] = [];
    private autoConnect = false;
    private assistantName = 'Agent Pi';
    private agentSignature = 'π';
    private logMaxSizeMB = 5;
    private logRetentionDays = 7;
    private footerMode: 'full' | 'compact' = 'full';
    private markIncomingAsRead = true;
    private markIncomingAsReadDirty = false;

    getFooterMode(): 'full' | 'compact' {
        return this.footerMode;
    }

    async setFooterMode(mode: 'full' | 'compact'): Promise<void> {
        this.footerMode = mode;
        await this.saveConfig();
    }
    private hasAuthState = false;
    private brandVisibility = true;
    private openaiKey: string = '';
    private visionModel: string = 'gpt-4o';
    private operatorJid: string = '';
    private qrWelcomeSent = false;
    private configLoaded = false;
    /**
     * True once loadConfig() actually read a config file. When the on-disk
     * config is authoritative, the session entry must not replay its old
     * allow lists over it (a contact removed in the menu would come back on
     * every restart).
     */
    private configReadFromDisk = false;

    constructor(baseDir = getDefaultStorageRoot(), legacyBaseDir = baseDir === getDefaultStorageRoot() ? getDefaultLegacyStorageRoot() : baseDir) {
        this.storagePaths = createStoragePaths(baseDir, legacyBaseDir);
        this.authStateDir = this.storagePaths.authStateDir;
        this.configPath = this.storagePaths.configPath;
    }

    private async ensureStorageDirectories() {
        await ensureStorageRoots({
            root: this.storagePaths.root,
            authStateDir: this.authStateDir,
            recentsDir: this.storagePaths.recentsDir,
            logDir: this.storagePaths.logDir
        });
    }

    private async migrateLegacyStorageIfNeeded() {
        await migrateLegacyStorage({
            root: this.storagePaths.root,
            legacyRoot: this.storagePaths.legacyRoot
        });
    }

    public async ensureInitialized() {
        try {
            await this.ensureStorageDirectories();
            await this.migrateLegacyStorageIfNeeded();
            await this.cleanupStaleConfigTempFiles();
            if (!this.configLoaded) {
                await this.loadConfig();
                this.configLoaded = true;
            }
            await this.syncAuthStateFromDisk();
        } catch {
            // Initialization is best-effort; callers can continue with defaults.
        }
    }

    private async loadConfig() {
        try {
            const data = await readFile(this.configPath, 'utf-8');
            this.configReadFromDisk = true;
            const { config, recovered } = this.parseConfig(data);
            


            const loadedAllowList = (config.allowList || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
            const loadedAllowedGroups = (config.allowedGroups || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
            const migratedGroups = loadedAllowList.filter(c => SessionManager.isGroupJid(c.number));
            this.allowList = loadedAllowList.filter(c => !SessionManager.isGroupJid(c.number));
            this.allowedGroups = this.mergeContacts(loadedAllowedGroups, migratedGroups);
            this.ignoredNumbers = (config.ignoredNumbers || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
            this.updateList = (config.updateList || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
            const migrateReplyGroups = !Array.isArray(config.replyGroups);
            this.replyGroups = migrateReplyGroups
                ? loadedAllowedGroups.filter(c => c.number !== '33783420742-1540048029@g.us') // FAMILLE: history only
                : (config.replyGroups || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
            this.whatsappContacts = (config.whatsappContacts || []).map((c: any) => c) as WhatsAppContact[];
            // Validate and deduplicate all contact lists
            const warnings = this.validateAndDeduplicateContacts();
            if (warnings.length > 0) {
                fileLog('[SessionManager] Contact validation warnings: ' + warnings);
            }
            this.status = config.status || 'logged-out';
            this.statusDirty = false;
            this.hasAuthState = Boolean(config.hasAuthState);
            this.brandVisibility = config.brandVisibility !== false;
            this.openaiKey = config.openaiKey || '';
            this.visionModel = config.visionModel || 'gpt-4o';
            this.operatorJid = config.operatorJid || '';
            this.qrWelcomeSent = Boolean(config.qrWelcomeSent);
            this.autoConnect = Boolean(config.autoConnect);
            this.assistantName = config.assistantName || 'Agent Pi';
            this.agentSignature = config.agentSignature !== undefined ? config.agentSignature : 'π';
            this.logMaxSizeMB = config.logMaxSizeMB || 5;
            this.logRetentionDays = config.logRetentionDays || 7;
            this.footerMode = config.footerMode === 'compact' ? 'compact' : 'full';
            this.markIncomingAsRead = config.markIncomingAsRead !== false;
            this.markIncomingAsReadDirty = false;

            if (recovered || migrateReplyGroups) {
                await this.saveConfig();
            }
        } catch {
            // File not found is fine
        }
    }

    private parseConfig(data: string): { config: any; recovered: boolean } {
        try {
            return { config: JSON.parse(data), recovered: false };
        } catch (error) {
            const objectEnd = this.findFirstJsonObjectEnd(data);
            if (objectEnd < 0) {
                throw error;
            }

            return {
                config: JSON.parse(data.slice(0, objectEnd + 1)),
                recovered: true
            };
        }
    }

    private findFirstJsonObjectEnd(data: string): number {
        let depth = 0;
        let inString = false;
        let escaped = false;

        for (let i = 0; i < data.length; i++) {
            const char = data[i];

            if (inString) {
                if (escaped) {
                    escaped = false;
                } else if (char === '\\') {
                    escaped = true;
                } else if (char === '"') {
                    inString = false;
                }
                continue;
            }

            if (char === '"') {
                inString = true;
                continue;
            }

            if (char === '{') {
                depth++;
            } else if (char === '}') {
                depth--;
                if (depth === 0) {
                    return i;
                }
            }
        }

        return -1;
    }

    public async saveConfig() {
        const tempPath = `${this.configPath}.${process.pid}.${Date.now()}.tmp`;
        try {
            this.hasAuthState = this.hasAuthState || await this.hasCredentialsFile();
            
            // Preserve external updateList changes by reading current config
            let externalUpdateList: Contact[] = [];
            let diskReplyGroups: Contact[] | undefined;
            let diskMarkIncomingAsRead: boolean | undefined;
            let diskStatus: string | undefined;
            try {
                const data = await readFile(this.configPath, 'utf-8');
                const config = JSON.parse(data);
                externalUpdateList = (config.updateList || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
                diskReplyGroups = Array.isArray(config.replyGroups)
                    ? (config.replyGroups || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[]
                    : undefined;
                diskMarkIncomingAsRead = typeof config.markIncomingAsRead === 'boolean' ? config.markIncomingAsRead : undefined;
                diskStatus = typeof config.status === 'string' ? config.status : undefined;
            } catch {
                // Ignore read errors, use in-memory list
            }

            // Multiple pi sessions share this config file. Each session's
            // in-memory allowList/allowedGroups may be stale (loaded before
            // another session added entries or edited fields). Merge the
            // on-disk lists back in before writing: keep entries that exist
            // only on disk, and keep on-disk field values (languages, alias…)
            // for entries this session did not touch.
            const mergeExternal = (inMemory: Contact[], disk: Contact[]): Contact[] => {
                const merged = new Map<string, Contact>();
                for (const contact of disk) {
                    merged.set(contact.number, { ...contact });
                }
                for (const contact of inMemory) {
                    const existing = merged.get(contact.number);
                    if (!existing) {
                        merged.set(contact.number, contact);
                        continue;
                    }
                    // Field-level merge: values set in memory win (an empty
                    // string is an explicit clear); undefined fields fall back
                    // to the on-disk value so stale sessions never wipe fields
                    // (languages, alias...) edited by another session.
                    const mergedContact: Contact = { number: contact.number };
                    for (const field of ['name', 'sendNumber', 'languages'] as const) {
                        mergedContact[field] = contact[field] !== undefined ? contact[field] : existing[field];
                    }
                    merged.set(contact.number, mergedContact);
                }
                return [...merged.values()];
            };
            let diskAllowList: Contact[] = [];
            let diskAllowedGroups: Contact[] = [];
            try {
                const data = await readFile(this.configPath, 'utf-8');
                const config = JSON.parse(data);
                diskAllowList = (config.allowList || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
                diskAllowedGroups = (config.allowedGroups || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
            } catch {
                // Ignore read errors, use in-memory lists
            }
            // A removal is authoritative for this session: filter out anything
            // the disk merge just brought back.
            const allowList = mergeExternal(this.allowList, diskAllowList)
                .filter((c) => !this.removedNumbers.has(c.number));
            const allowedGroups = mergeExternal(this.allowedGroups, diskAllowedGroups)
                .filter((c) => !this.removedNumbers.has(c.number));
            
            const config = {
                allowList,
                allowedGroups,
                ignoredNumbers: this.ignoredNumbers,
                updateList: externalUpdateList.length > 0 ? externalUpdateList : this.updateList,
                replyGroups: this.replyGroupsDirty ? this.replyGroups : (diskReplyGroups ?? this.replyGroups),
                // Only the session that owns the connection writes the status;
                // spectators preserve the on-disk value (see statusDirty).
                status: this.statusDirty ? this.status : (diskStatus ?? this.status),
                hasAuthState: this.hasAuthState,
                brandVisibility: this.brandVisibility,
                openaiKey: this.openaiKey,
                visionModel: this.visionModel,
                operatorJid: this.operatorJid,
                qrWelcomeSent: this.qrWelcomeSent,
                autoConnect: this.autoConnect,
                assistantName: this.assistantName,
                agentSignature: this.agentSignature,
                logMaxSizeMB: this.logMaxSizeMB,
                logRetentionDays: this.logRetentionDays,
                footerMode: this.footerMode,
                markIncomingAsRead: this.markIncomingAsReadDirty ? this.markIncomingAsRead : (diskMarkIncomingAsRead ?? this.markIncomingAsRead)
            };
            await mkdir(this.storagePaths.root, { recursive: true });
            const serialized = JSON.stringify(config, null, 2);
            await writeFile(tempPath, serialized);
            try {
                await rename(tempPath, this.configPath);
            } catch {
                // Windows EPERM: atomic rename failed (file locked). Fall back to direct write.
                await writeFile(this.configPath, serialized);
                await this.removeConfigTempFile(tempPath);
            }
        } catch (error) {
            await this.removeConfigTempFile(tempPath);
            fileLog(t('session.manager.failedSaveConfig') + ' ' + error);
        }
        this.replyGroupsDirty = false;
        this.markIncomingAsReadDirty = false;
        // Validate after save
        this.validateAndDeduplicateContacts();
    }

    private async cleanupStaleConfigTempFiles() {
        const configFileName = basename(this.configPath);
        let files: string[];

        try {
            files = await readdir(this.storagePaths.root);
        } catch {
            return;
        }

        await Promise.all(files
            .filter(fileName => fileName.startsWith(`${configFileName}.`) && fileName.endsWith('.tmp'))
            .map(fileName => this.removeConfigTempFile(join(this.storagePaths.root, fileName))));
    }

    private async removeConfigTempFile(tempPath: string) {
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                await rm(tempPath, { force: true });
                return;
            } catch {
                await new Promise(resolve => setTimeout(resolve, 25));
            }
        }
    }

    getAllowList(): Contact[] {
        return this.allowList.map(SessionManager.presentContact);
    }

    /** Internal (raw) values keep '' sentinels; readers get undefined. */
    private static presentContact(contact: Contact): Contact {
        return {
            number: contact.number,
            name: contact.name || undefined,
            sendNumber: contact.sendNumber || undefined,
            languages: contact.languages || undefined
        };
    }

    private rawAllowedContact(number: string): Contact | undefined {
        const raw = number.split('@')[0];
        const normalized = raw.startsWith('+') ? raw : `+${raw}`;
        return this.allowList.find(c => {
            const listNum = c.number.startsWith('+') ? c.number : `+${c.number}`;
            return listNum === normalized || c.number === raw || c.number === number;
        });
    }

    private rawAllowedGroup(groupJid: string): Contact | undefined {
        return this.allowedGroups.find(c => c.number === groupJid);
    }

    getAllowedContact(number: string): Contact | undefined {
        const raw = number.split('@')[0];
        const normalized = raw.startsWith('+') ? raw : `+${raw}`;
        return this.allowList.find(c => {
            const listNum = c.number.startsWith('+') ? c.number : `+${c.number}`;
            return listNum === normalized || c.number === raw || c.number === number;
        });
    }

    getAllowedGroups(): Contact[] {
        return this.allowedGroups.map(SessionManager.presentContact);
    }

    getAllowedGroup(groupJid: string): Contact | undefined {
        const group = this.allowedGroups.find(c => c.number === groupJid);
        return group ? SessionManager.presentContact(group) : undefined;
    }

    getIgnoredNumbers(): Contact[] {
        return this.ignoredNumbers;
    }

    async removeIgnoredNumber(number: string) {
        this.ignoredNumbers = this.ignoredNumbers.filter(c => c.number !== number);
        await this.saveConfig();
    }

    async addNumber(number: any, name?: string) {
        // Handle potential nested objects from legacy bugs
        let cleanNumber = number;
        while (cleanNumber && typeof cleanNumber === 'object' && cleanNumber.number) {
            cleanNumber = cleanNumber.number;
        }

        if (typeof cleanNumber !== 'string') {
            fileLog(t('session.manager.invalidNumber') + ' ' + cleanNumber);
            return;
        }

        const existing = this.allowList.find(c => c.number === cleanNumber);
        if (!existing) {
            if (SessionManager.isGroupJid(cleanNumber)) {
                await this.addAllowedGroup(cleanNumber, name);
                return;
            }
            this.allowList.push({ number: cleanNumber, name });
            this.removedNumbers.delete(cleanNumber);
            this.ignoredNumbers = this.ignoredNumbers.filter(c => c.number !== cleanNumber);
            await this.saveConfig();
            return;
        }

        if (name && !existing.name) {
            existing.name = name;
            await this.saveConfig();
        }
    }

    async removeNumber(number: string) {
        this.allowList = this.allowList.filter(c => c.number !== number);
        this.removedNumbers.add(number);
        await this.saveConfig();
    }

    async addAllowedGroup(groupJid: string, name?: string) {
        if (!SessionManager.isGroupJid(groupJid)) {
            fileLog(t('session.manager.invalidNumber') + ' ' + groupJid);
            return;
        }

        const existing = this.allowedGroups.find(c => c.number === groupJid);
        if (!existing) {
            this.allowedGroups.push({ number: groupJid, name });
            this.removedNumbers.delete(groupJid);
            this.ignoredNumbers = this.ignoredNumbers.filter(c => c.number !== groupJid);
            await this.saveConfig();
            return;
        }

        if (name && !existing.name) {
            existing.name = name;
            await this.saveConfig();
        }
    }

    async removeAllowedGroup(groupJid: string) {
        this.allowedGroups = this.allowedGroups.filter(c => c.number !== groupJid);
        this.removedNumbers.add(groupJid);
        await this.saveConfig();
    }

    async setAllowedContactAlias(number: string, alias: string) {
        const trimmedAlias = alias.trim();
        if (!trimmedAlias) {
            return;
        }

        const contact = this.rawAllowedContact(number);
        if (!contact) {
            return;
        }

        contact.name = trimmedAlias;
        await this.saveConfig();
    }

    async removeAllowedContactAlias(number: string) {
        const contact = this.rawAllowedContact(number);
        if (!contact || !contact.name) {
            return;
        }

        // Empty string = explicitly cleared (survives multi-session config merges).
        contact.name = '';
        await this.saveConfig();
    }

    async setContactSendNumber(number: string, sendNumber: string) {
        const contact = this.rawAllowedContact(number);
        if (!contact) return;
        contact.sendNumber = sendNumber.trim();
        await this.saveConfig();
    }

    async removeContactSendNumber(number: string) {
        const contact = this.rawAllowedContact(number);
        if (!contact) return;
        contact.sendNumber = '';
        await this.saveConfig();
    }

    async setContactLanguages(number: string, languages: string) {
        const contact = this.rawAllowedContact(number);
        if (!contact) return;
        const normalized = languages.trim().toLowerCase().replace(/\s+/g, '');
        // Empty string = explicitly cleared (survives multi-session config merges).
        contact.languages = normalized || '';
        await this.saveConfig();
    }

    getContactLanguages(number: string): string | undefined {
        return this.rawAllowedContact(number)?.languages;
    }

    async setAllowedGroupLanguages(groupJid: string, languages: string) {
        const group = this.allowedGroups.find(c => c.number === groupJid);
        if (!group) return;
        const normalized = languages.trim().toLowerCase().replace(/\s+/g, '');
        // Empty string = explicitly cleared (survives multi-session config merges).
        group.languages = normalized || '';
        await this.saveConfig();
    }

    getAllowedGroupLanguages(groupJid: string): string | undefined {
        return this.allowedGroups.find(c => c.number === groupJid)?.languages;
    }

    async setAllowedGroupAlias(groupJid: string, alias: string) {
        const trimmedAlias = alias.trim();
        if (!trimmedAlias) {
            return;
        }

        const group = this.rawAllowedGroup(groupJid);
        if (!group) {
            return;
        }

        group.name = trimmedAlias;
        await this.saveConfig();
    }

    async removeAllowedGroupAlias(groupJid: string) {
        const group = this.rawAllowedGroup(groupJid);
        if (!group || !group.name) {
            return;
        }

        group.name = '';
        await this.saveConfig();
    }

    isAllowed(number: string): boolean {
        const raw = number.split('@')[0];
        const normalized = raw.startsWith('+') ? raw : `+${raw}`;
        return this.allowList.some(c => {
            const listNum = c.number.startsWith('+') ? c.number : `+${c.number}`;
            return listNum === normalized || c.number === raw || c.number === number;
        });
    }

    isAllowedGroup(groupJid: string): boolean {
        return this.allowedGroups.some(c => c.number === groupJid);
    }

    getReplyGroups(): Contact[] {
        return this.replyGroups.map(SessionManager.presentContact);
    }

    isReplyEnabledGroup(groupJid: string): boolean {
        return this.replyGroups.some(c => c.number === groupJid);
    }

    private async reloadReplyGroups(): Promise<void> {
        try {
            const data = await readFile(this.configPath, 'utf-8');
            const config = JSON.parse(data);
            if (Array.isArray(config.replyGroups)) {
                this.replyGroups = (config.replyGroups || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
            }
        } catch {
            // Keep the in-memory list when the config cannot be reloaded.
        }
    }

    async addReplyGroup(groupJid: string, name?: string) {
        if (!SessionManager.isGroupJid(groupJid)) return;
        await this.reloadReplyGroups();
        const existing = this.replyGroups.find(c => c.number === groupJid);
        if (!existing) {
            this.replyGroups.push({ number: groupJid, name });
        } else if (name && !existing.name) {
            existing.name = name;
        } else {
            return;
        }
        this.replyGroupsDirty = true;
        await this.saveConfig();
    }

    async removeReplyGroup(groupJid: string) {
        await this.reloadReplyGroups();
        this.replyGroups = this.replyGroups.filter(c => c.number !== groupJid);
        this.replyGroupsDirty = true;
        await this.saveConfig();
    }

    isConversationAllowed(sender: string): boolean {
        return SessionManager.isGroupJid(sender)
            ? (this.isAllowedGroup(sender) || this.isReplyEnabledGroup(sender))
            : this.isAllowed(sender);
    }

    async trackIgnoredNumber(number: string, name?: string) {
        // Only track if not already allowed or ignored.
        if (!this.isConversationAllowed(number) &&
            !this.ignoredNumbers.find(c => c.number === number)) {
            this.ignoredNumbers.push({ number, name });
            await this.saveConfig();
        }
    }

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
            this.updateList = (config.updateList || []).map(SessionManager.cleanContact).filter(Boolean) as Contact[];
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

    private mergeContacts(primary: Contact[], secondary: Contact[]): Contact[] {
        const merged = [...primary];
        for (const contact of secondary) {
            const existing = merged.find(c => c.number === contact.number);
            if (!existing) {
                merged.push(contact);
            } else {
                if (!existing.name && contact.name) {
                    existing.name = contact.name;
                }
            }
        }
        return merged;
    }

    /**
     * Validate and deduplicate all contact lists.
     * Ensures no duplicate numbers across lists, and consistent aliases.
     * Returns warnings for any issues found.
     */
    validateAndDeduplicateContacts(): string[] {
        const warnings: string[] = [];
        const seen = new Map<string, { list: string; name?: string }>();

        // Check allowList
        for (const contact of this.allowList) {
            const key = contact.number;
            if (seen.has(key)) {
                warnings.push(`Duplicate number in allowList: ${contact.number} (alias: ${contact.name || 'none'})`);
            } else {
                seen.set(key, { list: 'allowList', name: contact.name });
            }
        }

        // Check allowedGroups
        for (const contact of this.allowedGroups) {
            const key = contact.number;
            if (seen.has(key)) {
                const prev = seen.get(key)!;
                warnings.push(`Number ${contact.number} exists in ${prev.list} (alias: ${prev.name || 'none'}) and allowedGroups (alias: ${contact.name || 'none'})`);
            } else {
                seen.set(key, { list: 'allowedGroups', name: contact.name });
            }
        }

        // Check ignoredNumbers
        for (const contact of this.ignoredNumbers) {
            const key = contact.number;
            if (seen.has(key)) {
                const prev = seen.get(key)!;
                warnings.push(`Number ${contact.number} exists in ${prev.list} (alias: ${prev.name || 'none'}) and ignoredNumbers (alias: ${contact.name || 'none'})`);
            } else {
                seen.set(key, { list: 'ignoredNumbers', name: contact.name });
            }
        }

        // Check updateList
        for (const contact of this.updateList) {
            const key = contact.number;
            if (seen.has(key)) {
                const prev = seen.get(key)!;
                warnings.push(`Number ${contact.number} exists in ${prev.list} (alias: ${prev.name || 'none'}) and updateList (alias: ${contact.name || 'none'})`);
            } else {
                seen.set(key, { list: 'updateList', name: contact.name });
            }
        }

        // Deduplicate within each list (keep first occurrence)
        this.allowList = this.deduplicateList(this.allowList);
        this.allowedGroups = this.deduplicateList(this.allowedGroups);
        this.ignoredNumbers = this.deduplicateList(this.ignoredNumbers);
        this.updateList = this.deduplicateList(this.updateList);
        this.replyGroups = this.deduplicateList(this.replyGroups);

        return warnings;
    }

    private deduplicateList(list: Contact[]): Contact[] {
        const seen = new Set<string>();
        return list.filter(contact => {
            if (seen.has(contact.number)) return false;
            seen.add(contact.number);
            return true;
        });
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

    private async syncAuthStateFromDisk() {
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

    private async hasCredentialsFile(): Promise<boolean> {
        try {
            await readFile(join(this.authStateDir, 'creds.json'));
            return true;
        } catch {
            return false;
        }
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
}
