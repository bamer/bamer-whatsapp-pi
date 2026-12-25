import { fileLog } from './storage-path.js';
import { mkdir, readFile, rename, writeFile } from 'fs/promises';
import { join } from 'path';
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
import { cleanupStaleConfigTempFiles, parseConfig, removeConfigTempFile } from './session-manager.config.js';
import { mergeContacts, validateContacts } from './session-manager.validation.js';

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

export class SessionManagerCore {
    protected readonly storagePaths: StoragePaths;
    protected authStateDir: string;
    protected readonly configPath: string;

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

    protected status: SessionStatus = 'logged-out';
    // Tracks whether THIS session has real authority over the connection
    // status (it started the socket or explicitly stopped it). A spectator
    // session (started while another pi holds the connection) must never
    // write its stale in-memory status back to config.json — that was
    // overwriting 'connected' with 'disconnected' on every new session.
    protected statusDirty = false;
    /**
     * Numbers/groups this session explicitly removed. saveConfig() merges the
     * on-disk lists back in so concurrent sessions do not lose each other's
     * additions — but that merge resurrects anything deleted, making removal
     * impossible. Removals are recorded here and filtered out after the merge.
     */
    protected removedNumbers = new Set<string>();
    protected allowList: Contact[] = [];
    protected allowedGroups: Contact[] = [];
    protected ignoredNumbers: Contact[] = [];
    protected updateList: Contact[] = [];
    protected replyGroups: Contact[] = [];
    protected replyGroupsDirty = false;
    protected whatsappContacts: WhatsAppContact[] = [];
    protected autoConnect = false;
    protected assistantName = 'Agent Pi';
    protected agentSignature = 'π';
    protected logMaxSizeMB = 5;
    protected logRetentionDays = 7;
    protected footerMode: 'full' | 'compact' = 'full';
    protected markIncomingAsRead = true;
    protected markIncomingAsReadDirty = false;

    getFooterMode(): 'full' | 'compact' {
        return this.footerMode;
    }

    async setFooterMode(mode: 'full' | 'compact'): Promise<void> {
        this.footerMode = mode;
        await this.saveConfig();
    }
    protected hasAuthState = false;
    protected brandVisibility = true;
    protected openaiKey: string = '';
    protected visionModel: string = 'gpt-4o';
    protected operatorJid: string = '';
    protected qrWelcomeSent = false;
    protected configLoaded = false;
    /**
     * True once loadConfig() actually read a config file. When the on-disk
     * config is authoritative, the session entry must not replay its old
     * allow lists over it (a contact removed in the menu would come back on
     * every restart).
     */
    protected configReadFromDisk = false;

    constructor(baseDir = getDefaultStorageRoot(), legacyBaseDir = baseDir === getDefaultStorageRoot() ? getDefaultLegacyStorageRoot() : baseDir) {
        this.storagePaths = createStoragePaths(baseDir, legacyBaseDir);
        this.authStateDir = this.storagePaths.authStateDir;
        this.configPath = this.storagePaths.configPath;
    }
    protected async ensureStorageDirectories() {
        await ensureStorageRoots({
            root: this.storagePaths.root,
            authStateDir: this.authStateDir,
            recentsDir: this.storagePaths.recentsDir,
            logDir: this.storagePaths.logDir
        });
    }

    protected async migrateLegacyStorageIfNeeded() {
        await migrateLegacyStorage({
            root: this.storagePaths.root,
            legacyRoot: this.storagePaths.legacyRoot
        });
    }

    public async ensureInitialized() {
        try {
            await this.ensureStorageDirectories();
            await this.migrateLegacyStorageIfNeeded();
            await cleanupStaleConfigTempFiles(this.storagePaths.root, this.configPath);
            if (!this.configLoaded) {
                await this.loadConfig();
                this.configLoaded = true;
            }
            await this.syncAuthStateFromDisk();
        } catch {
            // Initialization is best-effort; callers can continue with defaults.
        }
    }

    protected async loadConfig() {
        try {
            const data = await readFile(this.configPath, 'utf-8');
            this.configReadFromDisk = true;
            const { config, recovered } = parseConfig(data);
            

            const loadedAllowList = (config.allowList || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[];
            const loadedAllowedGroups = (config.allowedGroups || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[];
            const migratedGroups = loadedAllowList.filter(c => SessionManagerCore.isGroupJid(c.number));
            this.allowList = loadedAllowList.filter(c => !SessionManagerCore.isGroupJid(c.number));
            this.allowedGroups = this.mergeContacts(loadedAllowedGroups, migratedGroups);
            this.ignoredNumbers = (config.ignoredNumbers || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[];
            this.updateList = (config.updateList || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[];
            const migrateReplyGroups = !Array.isArray(config.replyGroups);
            this.replyGroups = migrateReplyGroups
                ? loadedAllowedGroups.filter(c => c.number !== '33783420742-1540048029@g.us') // FAMILLE: history only
                : (config.replyGroups || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[];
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
                externalUpdateList = (config.updateList || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[];
                diskReplyGroups = Array.isArray(config.replyGroups)
                    ? (config.replyGroups || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[]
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
                diskAllowList = (config.allowList || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[];
                diskAllowedGroups = (config.allowedGroups || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[];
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
                await removeConfigTempFile(tempPath);
            }
        } catch (error) {
            await removeConfigTempFile(tempPath);
            fileLog(t('session.manager.failedSaveConfig') + ' ' + error);
        }
        this.replyGroupsDirty = false;
        this.markIncomingAsReadDirty = false;
        // Validate after save
        this.validateAndDeduplicateContacts();
    }
    /** Internal (raw) values keep '' sentinels; readers get undefined. */

    protected mergeContacts(primary: Contact[], secondary: Contact[]): Contact[] {
        return mergeContacts(primary, secondary);
    }

    /**
     * Validate and deduplicate all contact lists.
     * Ensures no duplicate numbers across lists, and consistent aliases.
     * Returns warnings for any issues found.
     */
    validateAndDeduplicateContacts(): string[] {
        const { warnings, deduplicated } = validateContacts({
            allowList: this.allowList,
            allowedGroups: this.allowedGroups,
            ignoredNumbers: this.ignoredNumbers,
            updateList: this.updateList,
            replyGroups: this.replyGroups
        });
        this.allowList = deduplicated.allowList;
        this.allowedGroups = deduplicated.allowedGroups;
        this.ignoredNumbers = deduplicated.ignoredNumbers;
        this.updateList = deduplicated.updateList;
        this.replyGroups = deduplicated.replyGroups;
        return warnings;
    }


    protected async syncAuthStateFromDisk(): Promise<void> { /* overridden by SessionManager */ }
    protected async hasCredentialsFile(): Promise<boolean> { return false; }
}
