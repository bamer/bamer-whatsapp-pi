import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

/**
 * Every `new SessionManager()` must be pointed at a throwaway directory.
 *
 * The default constructor resolves the real storage root under $HOME, so a test
 * that forgets the argument writes its fixtures (allow lists, status, config)
 * into the live WhatsApp-Pi installation — which is exactly how production
 * config.json ended up containing test numbers like +1234567890.
 */
const created: string[] = [];

/** Create a temp storage root that is removed by the caller's afterEach hook. */
export function makeTempStorageRoot(prefix = "bamer-whatsapp-pi-test-"): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	created.push(dir);
	return dir;
}

/** Remove every temp root created through makeTempStorageRoot(). */
export function cleanupTempStorageRoots(): void {
	while (created.length > 0) {
		const dir = created.pop()!;
		try {
			rmSync(dir, { recursive: true, force: true });
		} catch {
			// Cleanup is best-effort.
		}
	}
}
