import { WhatsAppServiceEvents } from './whatsapp.service.events.js';
import type { BaileysGroupMetadata } from './whatsapp.service.types.js';
import { fileLog } from './whatsapp.service.types.js';

export abstract class WhatsAppServiceGroups extends WhatsAppServiceEvents {
    /** Store a group metadata snapshot into the caches (subject + sender-key cache). */
    protected applyGroupMetadata(metadata: BaileysGroupMetadata) {
        if (!metadata?.id) return;
        if (metadata.subject) {
            const previous = this.groupSubjects.get(metadata.id);
            if (previous !== metadata.subject) {
                this.groupSubjects.set(metadata.id, metadata.subject);
                this.syncStoredGroupAlias(metadata.id, metadata.subject, previous);
            }
        }
        this.groupMetadataCache.set(metadata.id, {
            data: metadata as { id: string; subject: string; participants: Array<{ id: string }> },
            timestamp: Date.now(),
        });
    }

    /**
     * Keep the locally stored group alias in sync with the real WhatsApp subject:
     * only overwrite when the alias was empty or equals the previous subject
     * (i.e. it was never a manually-set custom alias).
     */
    protected syncStoredGroupAlias(groupJid: string, subject: string, previousSubject?: string) {
        try {
            const stored = this.sessionManager.getAllowedGroup(groupJid);
            if (!stored) return;
            if (!stored.name || stored.name === previousSubject) {
                void this.sessionManager.setAllowedGroupAlias(groupJid, subject);
            }
        } catch (error) {
            // Alias sync must never break group metadata handling, but a failing
            // alias is worth knowing about: it shows up as a wrong group name.
            this.logSwallowed('sync-group-alias', error);
        }
    }

    protected async handleGroupUpdates(updates: Partial<BaileysGroupMetadata>[]) {
        for (const update of updates) {
            if (!update?.id) continue;
            // groups.update delivers partial metadata; refetch the full snapshot
            // so the sender-key cache stays complete (per Baileys documentation).
            const refreshed = await this.refreshGroupMetadata(update.id);
            if (!refreshed && update.subject) {
                this.applyGroupMetadata({ id: update.id, subject: update.subject });
            }
        }
    }

    /** Refetch full metadata for one group and refresh caches. Returns the subject when known. */
    protected async refreshGroupMetadata(jid: string): Promise<string | undefined> {
        const socket = this.getActiveSocket();
        if (!socket || !jid.endsWith('@g.us')) return undefined;
        try {
            const metadata = await socket.groupMetadata(jid);
            this.applyGroupMetadata(metadata as BaileysGroupMetadata);
            return metadata?.subject;
        } catch (error) {
            if (this.verboseMode) {
                fileLog(`[WhatsApp-Pi] Failed to refresh group metadata for ${jid}: ${error instanceof Error ? error.message : String(error)}`);
            }
            return undefined;
        }
    }

    /** Fetch all groups the account participates in and sync names + metadata cache. */
    public async refreshGroupSubjects(): Promise<void> {
        const socket = this.getActiveSocket();
        if (!socket) return;
        try {
            const groups = await socket.groupFetchAllParticipating();
            const values = Object.values(groups ?? {}) as BaileysGroupMetadata[];
            for (const group of values) {
                this.applyGroupMetadata(group);
            }
            if (this.verboseMode) {
                fileLog(`[WhatsApp-Pi] Synced ${values.length} group names from WhatsApp`);
            }
        } catch (error) {
            if (this.verboseMode) {
                fileLog(`[WhatsApp-Pi] Failed to sync group names: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
    }

    /** Fetch fresh metadata for one group (used when allowing a group from the UI). */
    public async fetchGroupSubject(jid: string): Promise<string | undefined> {
        return this.refreshGroupMetadata(jid);
    }

    /** Real WhatsApp group name (subject) when known. */
    public getGroupSubject(jid: string): string | undefined {
        return this.groupSubjects.get(jid);
    }

    /** Record an outgoing message so Baileys can resend it on retry requests. */
    public recordSentMessage(remoteJid: string, messageId: string | undefined, content: unknown) {
        if (!messageId) return;
        this.recentSentMessages.set(`${remoteJid}|${messageId}`, content);
        // Keep the store bounded — retries only concern recent messages.
        if (this.recentSentMessages.size > 200) {
            const firstKey = this.recentSentMessages.keys().next().value;
            if (firstKey !== undefined) this.recentSentMessages.delete(firstKey);
        }
    }

    /** True when this message was sent by this extension itself (echo skip). */
    public wasSentByExtension(remoteJid: string | undefined, messageId: string | undefined): boolean {
        if (!messageId) return false;
        if (this.extensionSentIds.has(messageId)) return true;
        return remoteJid !== undefined && this.extensionSentIds.has(`${remoteJid}|${messageId}`);
    }

    protected rememberExtensionSent(remoteJid: string, messageId: string | undefined) {
        if (!messageId) return;
        this.extensionSentIds.add(messageId);
        this.extensionSentIds.add(`${remoteJid}|${messageId}`);
        // Bounded: echoes only arrive within seconds of the send.
        if (this.extensionSentIds.size > 400) {
            const it = this.extensionSentIds.values();
            for (let i = 0; i < 200; i++) {
                const v = it.next().value;
                if (v === undefined) break;
                this.extensionSentIds.delete(v);
            }
        }
    }

    /**
     * Pre-loads group metadata into the cache for Baileys' cachedGroupMetadata.
     * This ensures Baileys can resolve group participants for Signal
     * sender-key encryption, preventing "No sessions" errors.
     */
    public async prepareGroupSession(jid: string, forceRefresh = false): Promise<void> {
        if (!jid.endsWith('@g.us')) return;
        const now = Date.now();
        const cached = this.groupMetadataCache.get(jid);
        // Refresh if not cached, stale (>5 min), or forced
        if (cached && !forceRefresh && (now - cached.timestamp) < 5 * 60 * 1000) {
            fileLog(`Group metadata cache HIT for ${jid} (${cached.data.participants?.length ?? 0} participants, age ${Math.round((now - cached.timestamp) / 1000)}s)`);
            return;
        }
        const socket = this.getActiveSocket();
        if (!socket) return;
        try {
            fileLog(`Fetching group metadata for ${jid}...`);
            const metadata = await socket.groupMetadata(jid);
            this.groupMetadataCache.set(jid, { data: metadata, timestamp: now });
            const participantJids = metadata.participants?.map((p: any) => p.id || p.jid).filter(Boolean) ?? [];
            fileLog(`Cached group metadata for ${jid} (${participantJids.length} participants: ${participantJids.join(', ')})`)
        } catch (error) {
            fileLog(`FAILED to fetch group metadata for ${jid}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}
