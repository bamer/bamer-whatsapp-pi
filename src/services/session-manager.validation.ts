import type { Contact } from './session-manager.base.js';

export function mergeContacts(primary: Contact[], secondary: Contact[]): Contact[] {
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

export function validateContacts(
    lists: { allowList: Contact[]; allowedGroups: Contact[]; ignoredNumbers: Contact[]; updateList: Contact[]; replyGroups: Contact[] }
): { warnings: string[]; deduplicated: typeof lists } {
    const warnings: string[] = [];
    const seen = new Map<string, { list: string; name?: string }>();
        // Check allowList
        for (const contact of lists.allowList) {
            const key = contact.number;
            if (seen.has(key)) {
                warnings.push(`Duplicate number in allowList: ${contact.number} (alias: ${contact.name || 'none'})`);
            } else {
                seen.set(key, { list: 'allowList', name: contact.name });
            }
        }

        // Check allowedGroups
        for (const contact of lists.allowedGroups) {
            const key = contact.number;
            if (seen.has(key)) {
                const prev = seen.get(key)!;
                warnings.push(`Number ${contact.number} exists in ${prev.list} (alias: ${prev.name || 'none'}) and allowedGroups (alias: ${contact.name || 'none'})`);
            } else {
                seen.set(key, { list: 'allowedGroups', name: contact.name });
            }
        }

        // Check ignoredNumbers
        for (const contact of lists.ignoredNumbers) {
            const key = contact.number;
            if (seen.has(key)) {
                const prev = seen.get(key)!;
                warnings.push(`Number ${contact.number} exists in ${prev.list} (alias: ${prev.name || 'none'}) and ignoredNumbers (alias: ${contact.name || 'none'})`);
            } else {
                seen.set(key, { list: 'ignoredNumbers', name: contact.name });
            }
        }

        // Check updateList
        for (const contact of lists.updateList) {
            const key = contact.number;
            if (seen.has(key)) {
                const prev = seen.get(key)!;
                warnings.push(`Number ${contact.number} exists in ${prev.list} (alias: ${prev.name || 'none'}) and updateList (alias: ${contact.name || 'none'})`);
            } else {
                seen.set(key, { list: 'updateList', name: contact.name });
            }
        }

    const dedupe = (list: Contact[]) => {
        const seenNumbers = new Set<string>();
        return list.filter(contact => {
            if (seenNumbers.has(contact.number)) return false;
            seenNumbers.add(contact.number);
            return true;
        });
    };
    return {
        warnings,
        deduplicated: {
            allowList: dedupe(lists.allowList),
            allowedGroups: dedupe(lists.allowedGroups),
            ignoredNumbers: dedupe(lists.ignoredNumbers),
            updateList: dedupe(lists.updateList),
            replyGroups: dedupe(lists.replyGroups)
        }
    };
}
