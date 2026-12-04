import { logLine } from './log-sink.js';

/**
 * Thin facade over the shared size-capped log sink.
 *
 * The sink (log-sink.ts) owns rotation for the single active file
 * `whatsapp-pi.log`; keeping a second rotating family here is what let the
 * active file grow unbounded while logMaxSizeMB looked configured.
 */
export class WhatsAppPiLogger {
    constructor(
        private verbose = false,
        _logMaxSizeMB = 5,
        _logRetentionDays = 7
    ) {}

    updateConfig(_logMaxSizeMB: number, _logRetentionDays: number) {
        // Rotation policy lives in the sink; nothing per-instance to update.
    }

    setVerbose(enabled: boolean) {
        this.verbose = enabled;
    }

    private writeToFile(level: string, message: string, args: unknown[]) {
        const extra = args.length ? ' ' + args.map(a => String(a)).join(' ') : '';
        logLine(`[${new Date().toISOString()}] [${level}] ${message}${extra}`);
    }

    info(message: string, ...args: unknown[]) {
        this.writeToFile('INFO', message, args);
    }

    log(message: string, ...args: unknown[]) {
        this.writeToFile('LOG', message, args);
    }

    warn(message: string, ...args: unknown[]) {
        this.writeToFile('WARN', message, args);
    }

    error(message: string, ...args: unknown[]) {
        this.writeToFile('ERROR', message, args);
    }
}
