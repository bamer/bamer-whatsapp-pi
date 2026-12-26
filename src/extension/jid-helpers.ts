// Extension context/run-mode helpers and JID formatting shared by the
// extension modules.

// --- Extension Context Mode Helpers ---
// Determines if Pi is running in an interactive mode where long-lived connections
// (WhatsApp, Telegram) should be established. Passive modes (json, print) are for
// one-shot commands and should not start background services.

/** Pi runtime execution modes. */
export type ExtensionRunMode = "tui" | "rpc" | "json" | "print";

/** Check if a value is a valid Pi run mode. */
export function isExtensionRunMode(value: unknown): value is ExtensionRunMode {
	return (
		value === "tui" || value === "rpc" || value === "json" || value === "print"
	);
}

/**
 * Extract the Pi run mode from an extension context.
 * Returns undefined if mode cannot be determined.
 */
export function getExtensionRunMode(ctx: unknown): ExtensionRunMode | undefined {
	if (typeof ctx !== "object" || ctx === null) return undefined;
	const mode = (ctx as { mode?: unknown }).mode;
	return isExtensionRunMode(mode) ? mode : undefined;
}

/**
 * Check if Pi is running in a passive (non-interactive) mode.
 * Passive modes: "json", "print" — used for one-shot commands, scripting, CI.
 * In these modes, extensions should NOT start background connections/polling.
 */
export function isPassiveRunMode(ctx: unknown): boolean {
	const mode = getExtensionRunMode(ctx);
	return mode === "json" || mode === "print";
}

/**
 * Check if WhatsApp/Telegram polling should start in the current context.
 * Returns true for interactive modes ("tui", "rpc"), false for passive modes.
 * Use this to guard auto-connect logic on extension startup.
 */
export function shouldStartPolling(ctx: unknown): boolean {
	return !isPassiveRunMode(ctx);
}

/**
 * Parse a WhatsApp JID into its user / device / server parts (Baileys v7 LID-aware).
 * Handles both `number:device@server` and LID participant forms like `num.0:12@lid`.
 */
export function parseJid(jid: string): {
	user: string;
	device?: number;
	server: string;
	isLid: boolean;
} {
	if (!jid || !jid.includes("@")) {
		return { user: jid ?? "", server: "", isLid: false };
	}
	const [local = "", server = ""] = jid.split("@");
	const [main = "", deviceRaw] = local.split(":");
	const parts = main.split(".");
	const user = parts[0] || "";
	// Baileys jidDecode: the device is the segment after ':' (e.g. `num:44@s.whatsapp.net`).
	// Some LID JIDs also carry a `.N` suffix (`num.0:12@lid`) — used as fallback only.
	let device: number | undefined =
		deviceRaw !== undefined ? Number.parseInt(deviceRaw, 10) : undefined;
	if (device === undefined || !Number.isFinite(device)) {
		device = undefined;
		const tail =
			parts.length > 1 ?
				Number.parseInt(parts[parts.length - 1]!, 10)
			:	Number.NaN;
		if (Number.isFinite(tail)) device = tail;
	}
	return { user, device, server, isLid: server.includes("lid") };
}

/**
 * Human-readable label for a message sent by the account owner (fromMe=true).
 * Baileys puts the sending device in the JID: 0 is the primary phone, other
 * numbers are linked devices (this extension session included).
 */
export function describeSelfDevice(
	device: number | undefined,
	selfDevice: number | undefined,
): string {
	if (device === undefined) return "you";
	if (selfDevice !== undefined && device === selfDevice) {
		return "you, from this assistant (extension)";
	}
	if (device === 0) return "you, from your phone";
	return `you, from your linked device #${device}`;
}

export const shutdownState = globalThis as typeof globalThis & {
	__whatsappPiShutdown?: {
		installed: boolean;
		stop?: () => Promise<void>;
	};
};