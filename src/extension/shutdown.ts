import type { WhatsAppPiLogger } from "../services/bamer-whatsapp-pi.logger.js";
import { shutdownState } from "./jid-helpers.js";

/**
 * SIGINT/SIGTERM handlers, installed once per process: the WhatsApp socket
 * must be stopped cleanly instead of being killed mid-write.
 */
export function installGracefulShutdownHandlers(logger: WhatsAppPiLogger) {
	
		shutdownState.__whatsappPiShutdown ??= { installed: false };
		if (shutdownState.__whatsappPiShutdown.installed) {
			return;
		}

		shutdownState.__whatsappPiShutdown.installed = true;

		const shutdown = async (reason: string) => {
			try {
				await shutdownState.__whatsappPiShutdown?.stop?.();
			} catch (error) {
				logger.error(
					`[WhatsApp-Pi] Graceful shutdown failed during ${reason}:`,
					error,
				);
			}
		};

		process.once("SIGINT", () => {
			void shutdown("SIGINT");
		});
		process.once("SIGTERM", () => {
			void shutdown("SIGTERM");
		});
	
}
