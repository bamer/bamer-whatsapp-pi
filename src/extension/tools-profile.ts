/** Contact/group profile photo tool. */
import type { ExtensionDeps } from "./deps.js";
import { Type } from "@sinclair/typebox";
import { saveProfilePicture } from "../ui/menu/photo.helper.js";

export function registerProfileTool(deps: ExtensionDeps) {
	const {
	pi,
	sessionManager,
	whatsappService,
	} = deps;
	pi.registerTool({
		name: "get_wa_photo",
		label: "Get WhatsApp Photo",
		description:
			"Fetch the WhatsApp profile picture (avatar) of a contact or a group and save it locally. Give either 'jid' (5511999998888@s.whatsapp.net or 120363012345@g.us) or 'name' (contact/group name). Returns the saved file path plus the image itself.",
		promptSnippet:
			"get_wa_photo(jid or name) - Get the WhatsApp avatar of a contact or group; returns a local file path and the image.",
		parameters: Type.Object({
			jid: Type.Optional(
				Type.String({ description: "WhatsApp JID of the contact or group" }),
			),
			name: Type.Optional(
				Type.String({ description: "Contact or group name (case-insensitive)" }),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			const resolveJid = (): string | undefined => {
				const raw = params.jid?.trim();
				if (raw) {
					if (raw.includes("@")) return raw;
					const digits = raw.replace(/\D/g, "");
					return digits ? `+${digits}@s.whatsapp.net` : undefined;
				}
				const needle = params.name?.trim().toLowerCase();
				if (!needle) return undefined;
				const matches = (value: string | undefined) =>
					(value ?? "").toLowerCase().includes(needle);
				const group = sessionManager
					.getAllowedGroups()
					.find((g) => matches(g.name) || matches(g.number));
				if (group) return group.number;
				const allowed = sessionManager
					.getAllowList()
					.find((c) => matches(c.name) || matches(c.number));
				if (allowed) {
					const digits = allowed.number.replace(/\D/g, "");
					return digits ? `+${digits}@s.whatsapp.net` : allowed.number;
				}
				const synced = whatsappService
					.getContactsService()
					.getAllContacts()
					.find(
						(c) =>
							matches(c.name) ||
							matches(c.notify) ||
							matches(c.phoneNumber) ||
							matches(c.id),
					);
				return synced?.id;
			};

			const jid = resolveJid();
			if (!jid) {
				return {
					isError: true,
					details: undefined,
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({
								success: false,
								error:
									"No contact or group matches. Provide a 'jid' or a 'name'.",
							}),
						},
					],
				};
			}

			const picture = await whatsappService
				.getContactsService()
				.fetchProfilePicture(jid);
			if (!picture) {
				return {
					isError: true,
					details: undefined,
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({
								success: false,
								jid,
								error: "WhatsApp has no photo for this contact or group.",
							}),
						},
					],
				};
			}

			const path = await saveProfilePicture(jid, picture);
			const contact = whatsappService
				.getContactsService()
				.getContact(jid);
			return {
				isError: false,
				details: { jid, path, url: picture.url, mimeType: picture.mimeType },
				content: [
					{
						type: "text" as const,
						text: JSON.stringify({
							success: true,
							jid,
							name: contact?.name || contact?.notify,
							path,
							url: picture.url,
							mimeType: picture.mimeType,
						}),
					},
					{
						type: "image" as const,
						data: picture.base64,
						mimeType: picture.mimeType,
					},
				],
			};
		},
	});

	// Register list_wa_conversations tool (LLM-callable, read-only)
}
