/** /whatsapp command, presence on agent_start, auto-reply on message_end, shutdown. */
import type { ExtensionDeps } from "./deps.js";
import { t } from "../i18n.js";

export function registerEvents(deps: ExtensionDeps) {
	const {
	pi,
	sessionManager,
	whatsappService,
	recentsService,
	logger,
	menuHandler,
	isReplyEnabledConversation,
	toRecentSenderNumber,
	refreshFooterStatus,
	} = deps;
	// Register commands
	pi.registerCommand("whatsapp", {
		description: t("command.whatsapp.description"),
		handler: async (args, ctx) => {
			deps.setCtx(ctx);
			await menuHandler.handleCommand(ctx);

			// Persist state after changes
			pi.appendEntry("whatsapp-state", {
				status: sessionManager.getStatus(),
				allowList: sessionManager.getAllowList(),
				allowedGroups: sessionManager.getAllowedGroups(),
        replyGroups: sessionManager.getReplyGroups(),
			});
			refreshFooterStatus();
		},
	});

	// Handle outgoing messages (Agent -> WhatsApp)
	pi.on("agent_start", async (_event, _ctx) => {
		if (sessionManager.getStatus() !== "connected") return;
		const lastJid = whatsappService.getLastRemoteJid();
		if (lastJid && await isReplyEnabledConversation(lastJid)) {
			await whatsappService.sendPresence(
				whatsappService.resolveOutboundRecipientJid(lastJid),
				"composing",
			);
		}
	});

	pi.on("message_end", async (event, ctx) => {
		if (sessionManager.getStatus() !== "connected") return;

		const { message } = event;
		// Only reply if it's the assistant and we have a valid target
		if (message.role === "assistant") {
			const lastJid = whatsappService.getLastRemoteJid();
			const text = message.content
				.filter((c) => c.type === "text")
				.map((c) => c.text)
				.join("\n");
			const outboundJid =
				lastJid ? whatsappService.resolveOutboundRecipientJid(lastJid) : null;

			// Skip if send_wa_message tool already sent a reply to this JID
			if (deps.getToolSentToJid() === outboundJid) {
				deps.setToolSentToJid(null);
				return;
			}

			// Only auto-reply to Reply-enabled Contacts or Groups.
			const isUpdateTarget =
				outboundJid &&
				(await isReplyEnabledConversation(outboundJid));

			if (!isUpdateTarget) {
				return; // Don't auto-reply to contacts not in updateList
			}

			if (outboundJid && text) {
				// Fire-and-forget: don't block conversation
				recentsService
					.recordMessage({
						messageId: `pending-${Date.now()}`,
						senderNumber: toRecentSenderNumber(outboundJid),
						text,
						direction: "outgoing",
						timestamp: Date.now(),
					})
					.catch(() => {});

				whatsappService
					.sendMessage(outboundJid, text)
					.then((result) => {
						if (result.success) {
							ctx.ui.notify(`[message_end] SENT to ${outboundJid}`, "info");
						} else {
							ctx.ui.notify(
								`[message_end] FAILED to ${outboundJid}: ${result.error}`,
								"error",
							);
						}
					})
					.catch((err) => {
						ctx.ui.notify(
							`[message_end] ERROR sending to ${outboundJid}: ${err}`,
							"error",
						);
					});
			}
		}
	});

	pi.on("session_shutdown", async (event) => {
		// 'reload', 'new', 'resume' and 'fork' tear down the extension runtime
		// while the process keeps running: the socket must survive so the live
		// WhatsApp connection is not dropped every time pi reloads.
		const reason = (event as { reason?: string } | undefined)?.reason;
		if (reason && reason !== "quit") {
			logger.log(
				`[WhatsApp-Pi] Session shutdown (${reason}): keeping WhatsApp connection alive`,
			);
			whatsappService.detachRuntimeOnly();
			return;
		}
		logger.log(
			"[WhatsApp-Pi] Session shutdown detected. Stopping WhatsApp service...",
		);
		await whatsappService.stop();
	});
}
