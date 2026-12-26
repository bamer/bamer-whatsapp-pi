/** Injects incoming WhatsApp messages as assistant prompts. */
import type { ExtensionDeps } from "./deps.js";
import { extractIncomingText } from "../services/incoming-message.resolver.js";
import { resolveContactLanguages } from "../services/language.helper.js";
import { describeSelfDevice, parseJid } from "./jid-helpers.js";

export function registerIncomingHandler(deps: ExtensionDeps) {
	const {
		pi,
		sessionManager,
		whatsappService,
		logger,
		incomingMediaService,
		isReplyEnabledConversation,
	} = deps;
	// Handle incoming messages by injecting them as user prompts
	whatsappService.setMessageCallback(async (m) => {
		const msg = m.messages?.[0];
		if (!msg?.message) return;

		const remoteJid = msg.key.remoteJid;
		const isGroup = remoteJid?.endsWith("@g.us") || false;
		const participantJid = msg.key.participant || "";
		const participantAlt = (msg.key as { participantAlt?: string } | undefined)
			?.participantAlt;
		const sender = remoteJid?.split("@")[0] || "unknown";
		const pushName = msg.pushName || "WhatsApp User";

		// Preserve the read-receipt preference; typing is enabled only for reply-enabled chats.
		if (sessionManager.getMarkIncomingAsRead?.() !== false && remoteJid && msg.key.id) {
			whatsappService.markRead(remoteJid, msg.key.id, msg.key.fromMe);
		}

		// Reset tool-sent flag for this new incoming message
		deps.setToolSentToJid(null);

		const resolved = extractIncomingText(msg.message);
		if (resolved.kind === "system") {
			logger.log(`[WhatsApp-Pi] ${pushName} (${sender}): ${resolved.text}`);
			return;
		}

		const { text, imageBuffer, imageMimeType, savedMediaPath } =
			await incomingMediaService.process(resolved, pushName);

		// Media indicator for outgoing messages
		const mediaIndicator =
			resolved.kind === "image" ? "📷 Photo"
			: resolved.kind === "video" ? "🎥 Video"
			: resolved.kind === "audio" ? "🎤 Audio"
			: resolved.kind === "document" ? "📄 Document"
			: resolved.kind === "contact" ? "👤 Contact"
			: resolved.kind === "location" ? "📍 Location"
			: resolved.kind === "reaction" ? "❤️ Reaction"
			: "";

		// Format message header: clear direction (sent vs received)
		const operatorJid = whatsappService.getOperatorJid();
		const operatorNumber = operatorJid ? operatorJid.split("@")[0] : "";
		const isOperator = !isGroup && operatorNumber && sender === operatorNumber;

		const isFromMe = msg.key.fromMe === true;

		/** Look up a contact name from contactsService or config lists. */
		const lookupName = (jidNumber: string): string => {
			const clean = jidNumber.startsWith("+") ? jidNumber : `+${jidNumber}`;
			// Check contacts service first
			try {
				const cs = whatsappService.getContactsService();
				const contact = cs.getContact(clean);
				if (contact?.name || contact?.notify)
					return contact.name || contact.notify!;
			} catch {
				/* contacts not ready */
			}
			// Check allowList / updateList
			const all = [
				...sessionManager.getAllowList(),
				...sessionManager.getUpdateList(),
			];
			const found = all.find(
				(c) => c.number === clean || c.number === jidNumber,
			);
			if (found?.name) return found.name;
			return jidNumber; // fallback
		};

		/** Look up a group name: real WhatsApp subject first, stored alias as fallback. */
		const lookupGroupName = (groupJid: string): string => {
			const subject = whatsappService.getGroupSubject(groupJid);
			if (subject) return subject;
			const g = [
				...sessionManager.getAllowedGroups(),
				...sessionManager.getReplyGroups(),
			].find((c) => c.number === groupJid);
			return g?.name || groupJid;
		};

		/** Device index of this extension's own linked-device session (when connected). */
		const selfDevice = parseJid(
			whatsappService.getSocket()?.user?.id ?? "",
		).device;
		const participantInfo = parseJid(participantJid);
		const altInfo = parseJid(participantAlt ?? "");

		/**
		 * Clear sender identity: for own messages, which device sent it (phone,
		 * linked device, or this extension); for others, their PN (resolved from
		 * LID when available) plus the device that sent it.
		 */
		const describeSender = (): string => {
			if (isFromMe) {
				if (sentByExtension) return "assistant (extension)";
				return describeSelfDevice(participantInfo.device, selfDevice);
			}
			const pn =
				altInfo.user ? `+${altInfo.user}`
				: participantInfo.isLid ? `${participantInfo.user}@lid`
				: `+${participantInfo.user || sender}`;
			return participantInfo.device === undefined ?
					pn
				:	`${pn} · device #${participantInfo.device}`;
		};

		// Outgoing echoes carry no pushName for extension-sent messages; fall back
		// to the assistant name from settings so it reads "Carl sent to ..." instead
		// of "WhatsApp User sent to ...".
		const fromMeName = msg.pushName || sessionManager.getAssistantName();
		const groupLabel =
			isGroup ? `${lookupGroupName(remoteJid ?? "")} (group)` : "";

		// True when THIS extension sent the message (echo skip + [assistant] label).
		const sentByExtension = whatsappService.wasSentByExtension(remoteJid, msg.key?.id);

		// Language hint: per-contact stored field first, then script detection
		// (e.g. Lao/Thai Unicode) so the assistant answers in the right language.
		const languagesHint = resolveContactLanguages(
			isGroup ? undefined : sessionManager.getContactLanguages(sender),
			text,
		);
		const groupLanguages = isGroup ?
			resolveContactLanguages(
				sessionManager.getAllowedGroupLanguages(remoteJid ?? ""),
				text,
			)
		: undefined;
		const languagesTag = languagesHint ? ` [speaks: ${languagesHint}]` : "";
		const groupLanguagesTag = groupLanguages ? ` [group language: ${groupLanguages}]` : "";

		const messageHeaderBase =
			isFromMe ?
				`${fromMeName} [${describeSender()}] sent to ${isGroup ? groupLabel : `${lookupName(sender)} (DM)`}${mediaIndicator ? ` ${mediaIndicator}` : ""}:`
			: isOperator ? `[Operator] ${pushName} (${sender}):`
			: isGroup ?
				`Message from ${pushName} (${describeSender()}) in group ${groupLabel}${groupLanguagesTag}:`
			:	`Direct message from ${pushName} (${sender})${languagesTag}:`;

		const rawTimestamp = Number(msg.messageTimestamp);
		const timestampMs = Number.isFinite(rawTimestamp) && rawTimestamp > 0
			? (rawTimestamp < 1_000_000_000_000 ? rawTimestamp * 1000 : rawTimestamp)
			: Date.now();
		const receivedAt = new Date(timestampMs);
		const pad2 = (value: number) => String(value).padStart(2, "0");
		const timestampTag = `[${pad2(receivedAt.getDate())}/${pad2(receivedAt.getMonth() + 1)}/${receivedAt.getFullYear()} ${pad2(receivedAt.getHours())}:${pad2(receivedAt.getMinutes())}]`;
		const messageHeader = `${timestampTag} ${messageHeaderBase}`;
		logger.log(`[WhatsApp-Pi] ${messageHeader} ${text}`);

		// Outgoing echoes are shown in the chat for awareness. Messages sent by
		// THIS extension (tools/cron) are display-only echoes: the assistant just
		// produced them, re-running on its own output is useless — no turn for
		// DMs or groups. Messages Ben writes from his phone to an ALLOWED group
		// remain a legitimate assistant prompt (shared account).
		if (isFromMe && !isOperator) {
			// Echo entry ONLY for display-only messages. Ben's own messages to
			// an allowed group fall through to sendUserMessage below (real
			// assistant prompt) — adding an echo entry there displayed the
			// message twice in the transcript.
			if (!isGroup || sentByExtension) {
				pi.appendEntry("whatsapp-echo", {
					content: `${messageHeader} ${text}`,
				});
				return;
			}
		}

		if (!await isReplyEnabledConversation(remoteJid ?? "")) {
			if (savedMediaPath && imageMimeType) {
				pi.appendEntry("whatsapp-photo", { path: savedMediaPath, mimeType: imageMimeType });
			}
			pi.appendEntry("whatsapp-echo", { content: `${messageHeader} ${text}` });
			logger.log(`[WhatsApp-Pi] Display only: history-only conversation ${remoteJid}`);
			return;
		}

		// Only a reply-enabled conversation makes the contact see us typing.
		if (remoteJid) {
			whatsappService.sendPresence(remoteJid, "composing");
		}

		// Use a standard delivery for ALL messages to ensure TUI consistency
		if (imageBuffer && imageMimeType) {
			pi.sendUserMessage(
				[
					{ type: "text", text: `${messageHeader} ${text}` },
					{
						type: "image",
						data: imageBuffer.toString("base64"),
						mimeType: imageMimeType,
					},
				],
				{ deliverAs: "followUp" },
			);
		} else {
			pi.sendUserMessage(`${messageHeader} ${text}`, { deliverAs: "followUp" });
		}

		// Handle commands
		if (text.trim().toLowerCase().startsWith("/compact")) {
			logger.log(`[WhatsApp-Pi] Session compact requested by ${pushName}.`);

			const ctx = deps.getCtx();
			if (ctx) {
				ctx.compact();
				whatsappService
					.sendMessage(remoteJid!, "Session compacted successfully! ✅")
					.catch(() => {});
			}
			return;
		}

		if (text.trim().toLowerCase().startsWith("/abort")) {
			logger.log(`[WhatsApp-Pi] Abort requested by ${pushName}.`);
			const ctx = deps.getCtx();
			if (ctx) {
				ctx.abort();
				whatsappService.sendMessage(remoteJid!, "Aborted! ✅").catch(() => {});
			}
			return;
		}
	});
}
