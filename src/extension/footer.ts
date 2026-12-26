import { t } from "../i18n.js";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { SessionManager } from "../services/session.manager.js";
import type { WhatsAppService } from "../services/whatsapp.service.js";

export interface FooterController {
	applyFooterStatus: (ctx: ExtensionContext, status: string) => void;
	refreshFooterStatus: () => void;
	setCtx: (ctx: ExtensionContext) => void;
	getCtx: () => ExtensionContext | undefined;
}

/** Footer status (full or compact mode, with the connecting spinner). */
export function createFooterController(
	sessionManager: SessionManager,
	whatsappService: WhatsAppService,
): FooterController {
	let _ctx: ExtensionContext | undefined;

	const formatFooterStatus = (status: string) => {
		if (status !== t("service.whatsapp.connected")) {
			return status;
		}

		const allowedChats = new Set([
			...sessionManager.getAllowList().map(c => c.number),
			...sessionManager.getAllowedGroups().map(c => c.number),
			...sessionManager.getReplyGroups().map(c => c.number),
		]).size;
		if (allowedChats === 0) {
			return `${status} - No chats`;
		}

		return `${status} to ${allowedChats} chat${allowedChats === 1 ? "" : "s"}`;
	};

	// Compact footer: 💬 WhatsApp logo + status icon (⚡ connected, 🔴 down, spinner connecting)
	const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
	let spinnerInterval: ReturnType<typeof setInterval> | undefined;
	let spinnerFrame = 0;

	const stopSpinner = () => {
		if (spinnerInterval) {
			clearInterval(spinnerInterval);
			spinnerInterval = undefined;
		}
	};

	const isSpinnerStatus = (status: string) =>
		status === t("service.whatsapp.connecting") ||
		status === t("service.whatsapp.reconnecting") ||
		status === t("service.whatsapp.typeToConnect") ||
		status === "| WhatsApp: Auto-connecting...";

	const applyFooterStatus = (ctx: ExtensionContext, status: string) => {
		if (sessionManager.getFooterMode() === "compact") {
			if (isSpinnerStatus(status)) {
				if (!spinnerInterval) {
					spinnerInterval = setInterval(() => {
						spinnerFrame = (spinnerFrame + 1) % SPINNER_FRAMES.length;
						ctx.ui.setStatus(
							"whatsapp",
							`💬 ${SPINNER_FRAMES[spinnerFrame]}`,
						);
					}, 120);
				}
				ctx.ui.setStatus("whatsapp", `💬 ${SPINNER_FRAMES[spinnerFrame]}`);
				return;
			}
			stopSpinner();
			ctx.ui.setStatus(
				"whatsapp",
				status === t("service.whatsapp.connected") ? "💬 ⚡" : "💬 🔴",
			);
			return;
		}
		stopSpinner();
		ctx.ui.setStatus("whatsapp", formatFooterStatus(status));
	};

	const refreshFooterStatus = () => {
		if (!_ctx) return;
		applyFooterStatus(
			_ctx,
			whatsappService.getStatus() === "connected" ?
				t("service.whatsapp.connected")
			:	t("service.whatsapp.disconnected"),
		);
	};


	return {
		applyFooterStatus,
		refreshFooterStatus,
		setCtx: (ctx) => { _ctx = ctx; },
		getCtx: () => _ctx,
	};
}
