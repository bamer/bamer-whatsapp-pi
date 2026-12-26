import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { RecentsService } from "../services/recents.service.js";
import type { SessionManager } from "../services/session.manager.js";
import type { WhatsAppPiLogger } from "../services/bamer-whatsapp-pi.logger.js";
import type { IncomingMediaService } from "../services/incoming-media.service.js";
import type { WhatsAppService } from "../services/whatsapp.service.js";
import type { MenuHandler } from "../ui/menu.handler.js";

/**
 * Shared runtime dependencies of the extension modules. The default export
 * builds them once; every register* function destructures what it needs.
 */
export interface ExtensionDeps {
	pi: ExtensionAPI;
	sessionManager: SessionManager;
	whatsappService: WhatsAppService;
	recentsService: RecentsService;
	logger: WhatsAppPiLogger;
	incomingMediaService: IncomingMediaService;
	menuHandler: MenuHandler;
	/** Only these conversations may trigger an assistant turn or a reply. */
	isReplyEnabledConversation: (jid: string) => Promise<boolean>;
	/** Recent-store sender number for a recipient JID. */
	toRecentSenderNumber: (recipientJid: string) => string;
	applyFooterStatus: (ctx: ExtensionContext, status: string) => void;
	refreshFooterStatus: () => void;
	getCtx: () => ExtensionContext | undefined;
	setCtx: (ctx: ExtensionContext) => void;
	/** JID the send_wa_message tool last answered, to suppress the auto-reply. */
	getToolSentToJid: () => string | null;
	setToolSentToJid: (jid: string | null) => void;
}
