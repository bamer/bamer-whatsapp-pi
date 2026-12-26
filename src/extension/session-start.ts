/** session_start: verbose mode, services init, state restore and auto-connect. */
import type { ExtensionDeps } from "./deps.js";
import { installGracefulShutdownHandlers } from "./shutdown.js";
import { configureLogSink } from "../services/log-sink.js";
import { t } from "../i18n.js";
import { SessionManager } from "../services/session.manager.js";
import { shouldStartPolling, shutdownState } from "./jid-helpers.js";
import { readFileSync } from "fs";
import { attributeIncomingMessage } from "../services/recents.service.js";

export function registerSessionStart(deps: ExtensionDeps) {
	const {
	pi,
	sessionManager,
	whatsappService,
	recentsService,
	logger,
	applyFooterStatus,
	} = deps;
	// Initial status setup
	pi.on("session_start", async (_event, ctx) => {
		deps.setCtx(ctx);
		// Check verbose mode
		const isVerboseFlagSet = process.argv.includes("--verbose");

		const isVerbose = isVerboseFlagSet;

		whatsappService.setVerboseMode(isVerbose);
		logger.setVerbose(isVerbose);

		if (isVerbose) {
			logger.log(
				"[WhatsApp-Pi] Verbose mode enabled - Baileys trace logs will be shown",
			);
		}
		applyFooterStatus(ctx, t("service.whatsapp.disconnected"));
		whatsappService.setStatusCallback((status) => {
			applyFooterStatus(ctx, status);
		});

		// Set up group binding if configured
		const boundGroupJid = (pi.getFlag("whatsapp-group") as string) || "";
		if (boundGroupJid) {
			whatsappService.setGroupBinding(boundGroupJid);
			sessionManager.setGroupJidForAuth(boundGroupJid);
			logger.log(`[WhatsApp-Pi] Group-only mode: bound to ${boundGroupJid}`);
		}

		await sessionManager.ensureInitialized();
		await recentsService.ensureInitialized();
		// Apply the user's rotation policy to the shared log sink before any
		// further writes, so logMaxSizeMB actually bounds whatsapp-pi.log.
		configureLogSink({
			maxSizeMB: sessionManager.getLogMaxSizeMB(),
			retentionDays: sessionManager.getLogRetentionDays(),
		});
		installGracefulShutdownHandlers(logger);
		shutdownState.__whatsappPiShutdown = {
			installed: shutdownState.__whatsappPiShutdown?.installed ?? false,
			stop: async () => {
				await whatsappService.stop();
			},
		};
		whatsappService.setIncomingMessageRecorder(async (message) => {
			const isGroup = message.remoteJid.endsWith("@g.us");
			const senderNumber =
				isGroup ? message.remoteJid : `+${message.remoteJid.split("@")[0]}`;
			// Messages written from the operator's own phone (same WhatsApp
			// account as this extension) arrive with fromMe=true: they are
			// OUTGOING (the operator replied), never an incoming answer.
			const attribution = attributeIncomingMessage({
				fromMe: message.fromMe,
				isGroup,
				pushName: message.pushName,
				groupSubject: whatsappService.getGroupSubject(message.remoteJid),
			});
			await recentsService.recordMessage({
				messageId: message.id,
				senderNumber,
				senderName: attribution.senderName,
				text: message.text || "",
				direction: attribution.direction,
				timestamp: message.timestamp,
				reactionEmoji: message.reactionEmoji,
				reactionTargetId: message.reactionTargetId,
				reactionTargetSender: message.reactionTargetSender,
			});
		});

		const savedStateEntry = [...ctx.sessionManager.getEntries()]
			.reverse()
			.find(
				(entry) =>
					entry.type === "custom" && entry.customType === "whatsapp-state",
			);
		const isWhatsappPiOn =
			pi.getFlag("bamer-whatsapp-pi-online") === true ||
			pi.getFlag("whatsapp-pi-online") === true ||
			sessionManager.getAutoConnect();
		const registered = await sessionManager.isRegistered();

		// The on-disk config is authoritative once it exists: replaying the
		// session entry's lists over it resurrected contacts the user had
		// removed (and test fixtures) on every restart.
		const configIsAuthoritative = sessionManager.hasPersistedConfig();

		if (savedStateEntry && !configIsAuthoritative) {
			const data = (savedStateEntry as { data?: any }).data;
			if (data.status) {
				const restoredStatus =
					data.status === "connected" && !(isWhatsappPiOn && registered) ?
						"disconnected"
					:	data.status;
				// Restore for display only: this session has no socket yet.
				// Writing through setStatus() would flag statusDirty=true and
				// overwrite the live connection status held by another pi
				// instance (spectator sessions killed 'connected' on startup).
				sessionManager.markStatusUnowned(restoredStatus);
			}
			if (Array.isArray(data.allowList)) {
				for (const n of data.allowList) {
					const num = typeof n === "string" ? n : n.number;
					const name = typeof n === "string" ? undefined : n.name;
					if (SessionManager.isGroupJid(num)) {
						await sessionManager.addAllowedGroup(num, name);
					} else {
						await sessionManager.addNumber(num, name);
					}
				}
			}
			if (Array.isArray(data.replyGroups)) {
				for (const g of data.replyGroups) {
					const groupJid = typeof g === "string" ? g : g.number;
					const name = typeof g === "string" ? undefined : g.name;
					await sessionManager.addReplyGroup(groupJid, name);
				}
			}
			if (Array.isArray(data.allowedGroups)) {
				for (const g of data.allowedGroups) {
					const groupJid = typeof g === "string" ? g : g.number;
					const name = typeof g === "string" ? undefined : g.name;
					await sessionManager.addAllowedGroup(groupJid, name);
				}
			}
		}

		if (isWhatsappPiOn && registered && shouldStartPolling(ctx)) {
			// A previous runtime of THIS process may have parked a live socket
			// during a reload/new/resume/fork. Adopt it rather than reconnecting,
			// which would drop the healthy connection.
			if (whatsappService.adoptDetachedSocket()) {
				logger.log("[WhatsApp-Pi] Adopted live WhatsApp socket from previous runtime");
				applyFooterStatus(ctx, t("service.whatsapp.connected"));
				return;
			}
			// Instance lock: skip auto-connect if another live pi instance holds the WhatsApp connection.
			let lockHeld = false;
			try {
				const lock = JSON.parse(readFileSync(sessionManager.getConnectionLockPath(), "utf8")) as { pid?: number };
				if (lock.pid && lock.pid !== process.pid && process.kill(lock.pid, 0)) {
					lockHeld = true;
				}
			} catch {
				// No lock or stale (dead PID) → not held.
			}
			if (lockHeld) {
				logger.log("[WhatsApp-Pi] Connection held by another pi instance — skipping auto-connect");
				applyFooterStatus(ctx, "| WhatsApp: held by another instance");
			} else {
				applyFooterStatus(ctx, "| WhatsApp: Auto-connecting...");

			// Retry logic (max 3 attempts, 3s delay)
			let attempts = 0;
			const maxAttempts = 4; // Initial + 3 retries

			const tryConnect = async () => {
				attempts++;
				try {
					await whatsappService.start({ allowPairingOnAuthFailure: false });
				} catch {
					if (attempts < maxAttempts) {
						ctx.ui.notify(
							`WhatsApp: Connection attempt ${attempts} failed. Retrying...`,
							"warning",
						);
						setTimeout(tryConnect, 3000);
					} else {
						ctx.ui.notify(
							"WhatsApp: Auto-connect failed after multiple attempts.",
							"error",
						);
							applyFooterStatus(ctx, "|  WhatsApp: Connection Failed");
					}
				}
			};

			await tryConnect();
		}
		} else if (isWhatsappPiOn) {
			ctx.ui.notify(
				"WhatsApp: Auto-connect requested, but no saved WhatsApp credentials were found. Use Connect WhatsApp once to scan the QR code.",
				"warning",
			);
		} else {
			ctx.ui.notify(
				"WhatsApp: Use Connect / Reconnect WhatsApp. QR code will appear only if pairing is needed.",
				"info",
			);
		}

		ctx.ui.notify(
			"WhatsApp: Session reset via /new is now fully supported.",
			"info",
		);
	});
}
