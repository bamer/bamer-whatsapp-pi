import { readFile, writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { fileLog } from './storage-path.js';

export interface SyncedContact {
	id: string;
	lid?: string;
	phoneNumber?: string;
	name?: string;
	notify?: string;
	status?: string;
	imgUrl?: string | null;
	source?: 'addressbook' | 'group' | 'other';
}

/**
 * Classify a JID: only real phone-number users (@s.whatsapp.net) count as
 * personal (addressbook) contacts. Newsletters/channels (@newsletter), LID
 * contacts (@lid, Baileys v7 internal addressing) and broadcast lists are
 * tagged 'other' so they never appear in the personal contact list.
 */
function classifyJidSource(jid: string): 'addressbook' | 'other' {
	if (jid.endsWith('@s.whatsapp.net')) return 'addressbook';
	return 'other';
}

export interface ProfilePicture {
	/** Public CDN URL of the picture. */
	url: string;
	/** Base64-encoded image bytes. */
	base64: string;
	mimeType: string;
}

/** WhatsApp sometimes stores 'changed'/'removed' in imgUrl — keep real URLs only. */
function sanitizeImgUrl(value: unknown): string | undefined {
	return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : undefined;
}

export class ContactsService {
	private contacts = new Map<string, SyncedContact>();
	private dirty = false;
	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	private socket?: { profilePictureUrl?(jid: string, type?: 'preview' | 'image'): Promise<string | undefined> };

	constructor(private readonly contactsPath: string) {}

	/** Attach event listeners to a Baileys socket. */
	attach(
		socket: {
			ev: {
				on(event: 'contacts.upsert', handler: (contacts: any[]) => void | Promise<void>): void;
				on(event: 'contacts.update', handler: (contacts: any[]) => void | Promise<void>): void;
				on(event: 'messaging-history.set', handler: (event: any) => void | Promise<void>): void;
			};
			profilePictureUrl?(jid: string, type?: 'preview' | 'image'): Promise<string | undefined>;
		},
	) {
		this.socket = socket;
		socket.ev.on('contacts.upsert', (contacts) => {
			for (const c of contacts) {
				if (!c?.id) continue;
				const existing = this.contacts.get(c.id) as SyncedContact | undefined;
				const hasName = !!(c.name || c.notify);
				const jidSource = classifyJidSource(c.id);
				const source = jidSource === 'other' ? (existing?.source || 'other') : (hasName ? 'addressbook' : (existing?.source || 'addressbook'));
				this.contacts.set(c.id, { ...(existing ?? {}), ...c, imgUrl: sanitizeImgUrl(c.imgUrl), source });
			}
			fileLog(`[Contacts] upsert: ${contacts.length} contacts (total: ${this.contacts.size})`);
			this.scheduleSave();
		});

		socket.ev.on('messaging-history.set', (event) => {
			const contacts = event?.contacts as any[] | undefined;
			if (!contacts?.length) return;
			for (const c of contacts) {
				if (!c?.id) continue;
				const existing = this.contacts.get(c.id) as SyncedContact | undefined;
				this.contacts.set(c.id, { ...(existing ?? {}), ...c, source: classifyJidSource(c.id) === 'other' ? (existing?.source || 'other') : 'addressbook' });
			}
			fileLog(`[Contacts] messaging-history.set: ${contacts.length} personal contacts (total: ${this.contacts.size})`);
			this.scheduleSave();
		});

		socket.ev.on('contacts.update', (contacts) => {
			for (const c of contacts) {
				if (!c?.id) continue;
				const existing = this.contacts.get(c.id) as SyncedContact | undefined;
				const hasName = !!(c.name || c.notify);
				const jidSource = classifyJidSource(c.id);
				const source = jidSource === 'other' ? (existing?.source || 'other') : (hasName ? 'addressbook' : (existing?.source || 'addressbook'));
				this.contacts.set(c.id, { ...(existing ?? {}), ...c, imgUrl: sanitizeImgUrl(c.imgUrl), source });
			}
			fileLog(`[Contacts] update: ${contacts.length} contacts (total: ${this.contacts.size})`);
			this.scheduleSave();
		});
	}

	/** Load contacts from disk. */
	async load(): Promise<void> {
		try {
			const data = await readFile(this.contactsPath, 'utf-8');
			const parsed = JSON.parse(data) as Record<string, SyncedContact>;
			this.contacts = new Map(Object.entries(parsed));
			// One-time cleanup: demote non-personal JIDs (newsletters, LIDs, broadcasts)
			// that were previously mis-tagged as 'addressbook'.
			let demoted = 0;
			let cleaned = 0;
			for (const [id, c] of this.contacts) {
				const imgUrl = sanitizeImgUrl(c.imgUrl);
				if (imgUrl !== c.imgUrl) {
					this.contacts.set(id, { ...c, imgUrl });
					cleaned++;
				}
				if (c.source === 'addressbook' && classifyJidSource(id) === 'other') {
					this.contacts.set(id, { ...c, source: 'other' });
					demoted++;
				}
			}
			if (demoted > 0 || cleaned > 0) this.scheduleSave();
			fileLog(`[Contacts] loaded ${this.contacts.size} contacts from disk (demoted ${demoted} non-personal)`);
		} catch {
			fileLog('[Contacts] no contacts file yet — starting fresh');
		}
	}

	/** Get all synced contacts, sorted by name. */
	getAllContacts(): SyncedContact[] {
		return [...this.contacts.values()].sort((a, b) => {
			const nameA = a.name || a.notify || a.id;
			const nameB = b.name || b.notify || b.id;
			return nameA.localeCompare(nameB, undefined, { sensitivity: 'base' });
		});
	}

	/** Get a single contact by JID. */
	getContact(jid: string): SyncedContact | undefined {
		return this.contacts.get(jid);
	}

	/** Get count. */
	getCount(): number {
		return this.contacts.size;
	}

	/** Get contacts filtered by source, sorted by name. */
	getContactsBySource(source: 'addressbook' | 'group' | 'other'): SyncedContact[] {
		return this.getAllContacts().filter((c) => c.source === source);
	}

	/** Get count by source. */
	getCountBySource(source: 'addressbook' | 'group' | 'other'): number {
		let count = 0;
		for (const c of this.contacts.values()) {
			if (c.source === source) count++;
		}
		return count;
	}

	/** Re-classify: upgrade contacts with a name/notify to 'addressbook' (personal). */
	reclassifyContacts(): { upgraded: number; total: number } {
		let upgraded = 0;
		for (const [id, c] of this.contacts) {
			if ((c.name || c.notify) && c.source !== 'addressbook' && classifyJidSource(id) === 'addressbook') {
				this.contacts.set(id, { ...c, source: 'addressbook' });
				upgraded++;
			}
		}
		fileLog(`[Contacts] reclassified ${upgraded} contacts to addressbook (total: ${this.contacts.size})`);
		this.scheduleSave();
		return { upgraded, total: this.contacts.size };
	}

	/** Fetch all contacts from group participants via groupFetchAllParticipating. */
	async fetchContactsFromGroups(socket: {
		groupFetchAllParticipating(): Promise<Record<string, { id: string; subject: string; participants: Array<{ id: string; phoneNumber?: string }> }>>;
	}): Promise<{ groups: number; contacts: number }> {
		const groups = await socket.groupFetchAllParticipating();
		const groupCount = Object.keys(groups).length;
		let newCount = 0;

		for (const [, meta] of Object.entries(groups)) {
			for (const p of meta.participants) {
				if (!p?.id) continue;
				const existing = this.contacts.get(p.id);
				if (!existing) {
					this.contacts.set(p.id, {
						id: p.id,
						phoneNumber: p.phoneNumber,
						source: 'group',
					});
					newCount++;
				} else if (p.phoneNumber && !existing.phoneNumber) {
					this.contacts.set(p.id, { ...existing, phoneNumber: p.phoneNumber, source: existing.source || 'group' });
				}
			}
		}

		fileLog(`[Contacts] Fetched ${newCount} new contacts from ${groupCount} groups (total: ${this.contacts.size})`);
		this.scheduleSave();
		return { groups: groupCount, contacts: newCount };
	}

	/** Fetch profile picture URL for a contact. */
	async getProfilePictureUrl(
		socket: { profilePictureUrl?(jid: string, type?: 'preview' | 'image'): Promise<string | undefined> },
		jid: string,
	): Promise<string | undefined> {
		try {
			return await socket.profilePictureUrl?.(jid, 'image');
		} catch {
			return undefined;
		}
	}

	/**
	 * Fetch the avatar of a contact or a group as image bytes.
	 * Works for group JIDs too: WhatsApp answers the profile-picture query
	 * with the group icon.
	 */
	async fetchProfilePicture(jid: string): Promise<ProfilePicture | null> {
		const socket = this.socket;
		if (!socket?.profilePictureUrl) return null;

		let url: string | undefined;
		for (const type of ['image', 'preview'] as const) {
			try {
				url = await socket.profilePictureUrl(jid, type);
			} catch {
				url = undefined;
			}
			if (url) break;
		}
		if (!url) return null;

		try {
			const response = await fetch(url, {
				headers: { 'User-Agent': 'bamer-whatsapp-pi/1.0' },
			});
			if (!response.ok) return null;
			const buffer = Buffer.from(await response.arrayBuffer());
			if (buffer.length === 0) return null;
			const contentType = response.headers.get('content-type')?.split(';')[0]?.trim();
			const mimeType =
				contentType && contentType.startsWith('image/') ? contentType : 'image/jpeg';
			return { url, base64: buffer.toString('base64'), mimeType };
		} catch {
			return null;
		}
	}

	private scheduleSave(): void {
		this.dirty = true;
		if (this.saveTimer) return;
		this.saveTimer = setTimeout(() => {
			this.saveTimer = null;
			void this.save();
		}, 2000);
	}

	private async save(): Promise<void> {
		if (!this.dirty) return;
		this.dirty = false;
		try {
			const dir = join(this.contactsPath, '..');
			await mkdir(dir, { recursive: true });
			const obj: Record<string, SyncedContact> = {};
			for (const [jid, contact] of this.contacts) {
				obj[jid] = contact;
			}
			await writeFile(this.contactsPath, JSON.stringify(obj, null, 2), 'utf-8');
			fileLog(`[Contacts] saved ${this.contacts.size} contacts to disk`);
		} catch (err) {
			fileLog(`[Contacts] save error: ${err}`);
		}
	}
}
