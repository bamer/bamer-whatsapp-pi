import { defineConfig } from 'vitest/config';

function resolveLocalJsImports() {
    return {
        name: 'resolve-local-js-imports',
        async resolveId(source: string, importer: string | undefined) {
            if (!importer || !source.startsWith('.') || !source.endsWith('.js')) {
                return null;
            }

            const tsSource = `${source.slice(0, -3)}.ts`;
            const resolved = await this.resolve(tsSource, importer, { skipSelf: true });
            return resolved?.id ?? null;
        }
    };
}

export default defineConfig({
    plugins: [resolveLocalJsImports()],
    test: {
        // Baileys ships as ESM; without inlining, Vitest loads it natively and
        // vi.mock('baileys') never reaches the service modules.
        server: {
            deps: {
                inline: ['baileys']
            }
        },
        coverage: {
            // Production code only: test files and their doubles are not
            // part of the shipped coverage target.
            include: ['src/**/*.ts', 'bamer-whatsapp-pi.ts'],
            exclude: ['tests/**', '**/*.d.ts'],
            // Project rule: keep the shipped code above 98% covered — on
            // every metric. Current: ~99.9% statements/lines, ~99.5%
            // branches, 100% functions. The few remaining branch gaps are
            // provably unreachable defensive guards (`?? ""` / `|| []`
            // behind truthiness checks); they must not grow.
            thresholds: {
                lines: 98,
                statements: 98,
                branches: 98,
                functions: 98
            }
        }
    }
});
