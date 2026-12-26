import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { readFileSync } from "fs";
import { Image, Text } from "@earendil-works/pi-tui";
import { initI18n } from "./src/i18n.js";
import { AudioService } from "./src/services/audio.service.js";
import { IncomingMediaService } from "./src/services/incoming-media.service.js";
import { RecentsService } from "./src/services/recents.service.js";
import { SessionManager } from "./src/services/session.manager.js";
import { WhatsAppPiLogger } from "./src/services/bamer-whatsapp-pi.logger.js";
import { WhatsAppService } from "./src/services/whatsapp.service.js";
import { MenuHandler } from "./src/ui/menu.handler.js";
import type { ExtensionDeps } from "./src/extension/deps.js";
import { createFooterController } from "./src/extension/footer.js";
import { registerEvents } from "./src/extension/events.js";
import { registerIncomingHandler } from "./src/extension/incoming-handler.js";
import { registerProfileTool } from "./src/extension/tools-profile.js";
import { registerRecentsTools } from "./src/extension/tools-recents.js";
import { registerGroupTools } from "./src/extension/tools-groups.js";
import { registerSendTools } from "./src/extension/tools-send.js";
import { registerSessionStart } from "./src/extension/session-start.js";
import { registerDailyTools } from "./src/extension/tools-daily.js";
import { registerSayingTool } from "./src/extension/tools-saying.js";

export default function (pi: ExtensionAPI) {
	initI18n(pi);

	// Register verbose flag
	pi.registerFlag("verbose", {
		description: "Enable verbose mode (show Baileys trace logs)",
		type: "boolean",
		default: false,
	});

	pi.registerFlag("bamer-whatsapp-pi-online", {
		description: "Enable WhatsApp-Pi on startup",
		type: "boolean",
		default: false,
	});

	pi.registerFlag("whatsapp-group", {
		description:
			"Bind this agent to a specific WhatsApp group JID (e.g. 120363012345@g.us). When set, only messages from this group are processed.",
		type: "string",
		default: "",
	});

	// Render outgoing echoes (Ben's own replies) as plain muted text so they are
	// visible in the chat without looking like an incoming message that needs a reply.
	pi.registerMessageRenderer("whatsapp-echo", (message, _options, theme) => {
		const text =
			typeof message.content === "string" ?
				message.content
			:	message.content
					.filter((c) => c.type === "text")
					.map((c) => c.text)
					.join("\n");
		return new Text(theme.fg("muted", text), 0, 0);
	});

	// Same muted rendering for appended echo entries (appendEntry path).
	// Entries are TUI-only: displayed immediately, never trigger a turn,
	// never enter LLM context (the assistant already knows what it sent).
	pi.registerEntryRenderer("whatsapp-echo", (entry, _opts, theme) => {
		const data = entry.data as { content?: string };
		return new Text(theme.fg("muted", data?.content ?? ""), 0, 0);
	});

	// Photos fetched from the menus are displayed in the TRANSCRIPT (never in
	// an overlay: kitty/iterm2 escape sequences printed over the editor corrupt
	// the TUI). This is the same rendering path pi uses for tool-result images.
	// Entries are TUI-only: displayed immediately, never trigger a turn.
	pi.registerEntryRenderer("whatsapp-photo", (entry, _opts, theme) => {
		const data = entry.data as { path?: string; mimeType?: string };
		try {
			const base64 = readFileSync(data.path ?? "", "base64");
			return new Image(
				base64,
				data.mimeType ?? "image/jpeg",
				{ fallbackColor: (text) => theme.fg("muted", text) },
				{ maxWidthCells: 48, filename: (data.path ?? "").split("/").pop() },
			);
		} catch {
			return new Text(theme.fg("muted", `📷 ${data.path ?? "photo"}`), 0, 0);
		}
	});

	const sessionManager = new SessionManager();
	const whatsappService = new WhatsAppService(sessionManager);
	const recentsService = new RecentsService(sessionManager);
	const logger = new WhatsAppPiLogger(false);
	const audioService = new AudioService(logger);
	const incomingMediaService = new IncomingMediaService(audioService, logger);
	const menuHandler = new MenuHandler(
		pi,
		whatsappService,
		sessionManager,
		recentsService,
	);
	const footer = createFooterController(sessionManager, whatsappService);

	/** Only these conversations may trigger an assistant turn or an automatic reply. */
	const isReplyEnabledConversation = async (jid: string): Promise<boolean> => {
		const operatorJid = whatsappService.getOperatorJid();
		if (operatorJid && jid === whatsappService.resolveOutboundRecipientJid(operatorJid)) {
			return true;
		}
		return SessionManager.isGroupJid(jid)
			? sessionManager.isReplyEnabledGroup(jid)
			: sessionManager.isAllowedUpdateTarget(jid);
	};

	const toRecentSenderNumber = (recipientJid: string): string => {
		if (recipientJid.endsWith("@g.us")) {
			return recipientJid;
		}

		return `+${recipientJid.split("@")[0]}`;
	};

	// Track whether send_wa_message tool already sent a reply this turn
	let toolSentToJid: string | null = null;

	const deps: ExtensionDeps = {
		pi,
		sessionManager,
		whatsappService,
		recentsService,
		logger,
		incomingMediaService,
		menuHandler,
		isReplyEnabledConversation,
		toRecentSenderNumber,
		applyFooterStatus: footer.applyFooterStatus,
		refreshFooterStatus: footer.refreshFooterStatus,
		getCtx: footer.getCtx,
		setCtx: footer.setCtx,
		getToolSentToJid: () => toolSentToJid,
		setToolSentToJid: (jid) => { toolSentToJid = jid; },
	};

	registerSessionStart(deps);
	registerIncomingHandler(deps);
	registerSendTools(deps);
	registerGroupTools(deps);
	registerProfileTool(deps);
	registerRecentsTools(deps);
	registerDailyTools(deps);
	registerSayingTool(deps);
	registerEvents(deps);
}
