import { readFile } from 'fs/promises';
import { t } from '../i18n.js';
import { SessionManagerCore, type Contact } from './session-manager.base.js';
import { fileLog } from './storage-path.js';

export abstract class SessionManagerLists extends SessionManagerCore {
    protected static presentContact(contact: Contact): Contact {
        return {
            number: contact.number,
            name: contact.name || undefined,
            sendNumber: contact.sendNumber || undefined,
            languages: contact.languages || undefined
        };
    }

    getAllowList(): Contact[] {
        return this.allowList.map(SessionManagerLists.presentContact);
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
        return this.allowedGroups.map(SessionManagerLists.presentContact);
    }

    getAllowedGroup(groupJid: string): Contact | undefined {
        const group = this.allowedGroups.find(c => c.number === groupJid);
        return group ? SessionManagerLists.presentContact(group) : undefined;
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
            if (SessionManagerCore.isGroupJid(cleanNumber)) {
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
        if (!SessionManagerCore.isGroupJid(groupJid)) {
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
        return this.replyGroups.map(SessionManagerLists.presentContact);
    }

    isReplyEnabledGroup(groupJid: string): boolean {
        return this.replyGroups.some(c => c.number === groupJid);
    }

    private async reloadReplyGroups(): Promise<void> {
        try {
            const data = await readFile(this.configPath, 'utf-8');
            const config = JSON.parse(data);
            if (Array.isArray(config.replyGroups)) {
                this.replyGroups = (config.replyGroups || []).map(SessionManagerCore.cleanContact).filter(Boolean) as Contact[];
            }
        } catch {
            // Keep the in-memory list when the config cannot be reloaded.
        }
    }

    async addReplyGroup(groupJid: string, name?: string) {
        if (!SessionManagerCore.isGroupJid(groupJid)) return;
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
        return SessionManagerCore.isGroupJid(sender)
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

}
