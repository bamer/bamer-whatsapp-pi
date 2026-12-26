import { describe, expect, it } from 'vitest';
import { registerSayingTool } from '../../src/extension/tools-saying.ts';
import { createToolRegistry, parseContent } from './helpers/tool-registry.ts';

const loadSaying = async () => {
    const registry = createToolRegistry();
    registerSayingTool(registry as any);
    return registry.tools.get('get_saying_of_the_day').execute('tc', {});
};

describe('get_saying_of_the_day tool', () => {
    it('returns a saying with its French caption', async () => {
        const result = await loadSaying();

        expect(result.isError).toBe(false);
        const parsed = parseContent(result);
        expect(parsed.success).toBe(true);
        expect(parsed.caption).toBe('Dicton du jour 💬');
        expect(typeof parsed.saying).toBe('string');
        expect(parsed.saying.length).toBeGreaterThan(10);
    });

    it('rotates deterministically within the same day', async () => {
        const first = parseContent(await loadSaying());
        const second = parseContent(await loadSaying());

        expect(second.saying).toBe(first.saying);
    });
});
