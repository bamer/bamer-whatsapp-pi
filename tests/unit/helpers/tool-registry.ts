import { vi } from 'vitest';

/**
 * Minimal `pi` double that captures registered tools, so a single
 * `registerXTools(deps)` call can be exercised directly without loading the
 * whole extension.
 */
export const createToolRegistry = (deps: Record<string, unknown> = {}) => {
    const tools = new Map<string, any>();
    const pi = {
        registerTool: vi.fn((tool: { name: string }) => tools.set(tool.name, tool)),
        ...deps
    };
    return { pi, tools };
};

/** Reads the JSON payload of a tool result. */
export const parseContent = (result: any) => JSON.parse(result.content[0].text);
