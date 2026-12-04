import {
	appendFileSync,
	mkdirSync,
	readdirSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from "fs";
import { homedir } from "os";
import { join } from "path";

/**
 * Single size-capped log sink shared by every writer in the extension.
 *
 * Historically three independent `appendFileSync(LOG_FILE, ...)` call sites
 * (storage-path.fileLog, message.sender, whatsapp.service) appended to the
 * active log with no rotation, while WhatsAppPiLogger rotated a *different*
 * file family. The active file therefore grew
 * without bound (1.3 GB observed) and the logMaxSizeMB setting had no effect.
 *
 * The directory is resolved locally from homedir() instead of importing
 * storage-path, because storage-path imports this module for fileLog.
 */

const DEFAULT_MAX_SIZE_MB = 5;
const DEFAULT_RETENTION_DAYS = 7;
const MAX_ROTATED_FILES = 10;
const ACTIVE_NAME = "bamer-whatsapp-pi.log";

let maxSizeMB = DEFAULT_MAX_SIZE_MB;
let retentionDays = DEFAULT_RETENTION_DAYS;
/** Cached byte size of the active file; -1 means "stat lazily on next write". */
let currentSize = -1;
/** Monotonic counter so several rotations in one millisecond cannot collide. */
let rotationSeq = 0;

function logDir(): string {
	return join(homedir(), ".pi", "agent", "extensions", "bamer-whatsapp-pi");
}

export function getActiveLogPath(): string {
	return join(logDir(), "bamer-whatsapp-pi.log");
}

/** Apply the configured rotation policy (called when the config is loaded/changed). */
export function configureLogSink(options: {
	maxSizeMB?: number;
	retentionDays?: number;
}): void {
	if (typeof options.maxSizeMB === "number" && Number.isFinite(options.maxSizeMB)) {
		maxSizeMB = Math.max(1, options.maxSizeMB);
	}
	if (
		typeof options.retentionDays === "number" &&
		Number.isFinite(options.retentionDays)
	) {
		retentionDays = Math.max(1, options.retentionDays);
	}
	currentSize = -1;
}

/** Archived files only — the active log file is excluded. */
function rotatedFiles(): string[] {
	try {
		return readdirSync(logDir())
			.filter((f) => f !== ACTIVE_NAME && /^bamer-whatsapp-pi-.*\.log$/.test(f))
			.map((f) => join(logDir(), f))
			.sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
	} catch {
		return [];
	}
}

function pruneArchives(): void {
	const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
	for (const file of rotatedFiles()) {
		try {
			if (statSync(file).mtimeMs < cutoff) unlinkSync(file);
		} catch {
			// Pruning is best-effort.
		}
	}
	const remaining = rotatedFiles();
	while (remaining.length > MAX_ROTATED_FILES) {
		try {
			unlinkSync(remaining.shift()!);
		} catch {
			// Pruning is best-effort.
		}
	}
}

function archiveName(): string {
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	rotationSeq = (rotationSeq + 1) % 10000;
	return `bamer-whatsapp-pi-${stamp}-${rotationSeq}.log`;
}

/** Move the active file aside, then leave a fresh empty one in its place. */
function rotate(): void {
	const active = getActiveLogPath();
	try {
		renameSync(active, join(logDir(), archiveName()));
	} catch {
		// Rename failed: keep the counter so the next write retries rotation.
		return;
	}
	try {
		writeFileSync(active, "");
	} catch {
		// Best-effort: the next append recreates it anyway.
	}
	currentSize = 0;
	pruneArchives();
}

/**
 * Append one already-formatted line to the active log file, rotating it once
 * it reaches the configured size ceiling.
 */
export function logLine(line: string): void {
	if (!line.endsWith("\n")) line += "\n";
	try {
		mkdirSync(logDir(), { recursive: true });
		const active = getActiveLogPath();
		if (currentSize < 0) {
			try {
				currentSize = statSync(active).size;
			} catch {
				currentSize = 0;
			}
		}
		if (currentSize >= maxSizeMB * 1024 * 1024) {
			rotate();
		}
		appendFileSync(active, line);
		currentSize += Buffer.byteLength(line, "utf8");
		// One line can cross the ceiling: roll the file now so the next append
		// starts clean instead of leaving the active file permanently oversize.
		if (currentSize >= maxSizeMB * 1024 * 1024) {
			rotate();
		}
	} catch {
		// File logging is best-effort and must never break message handling.
	}
}

/** Format + append: `[ISO] prefix message`. */
export function logWith(prefix: string, message: string): void {
	logLine(`[${new Date().toISOString()}] ${prefix}${message}`);
}

/** Test hook: reset the cached policy and size so a test starts clean. */
export function __resetLogSinkForTests(): void {
	maxSizeMB = DEFAULT_MAX_SIZE_MB;
	retentionDays = DEFAULT_RETENTION_DAYS;
	currentSize = -1;
	rotationSeq = 0;
}
