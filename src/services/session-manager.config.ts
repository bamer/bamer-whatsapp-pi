import { readdir, rm } from 'fs/promises';
import { basename, join } from 'path';

export function parseConfig(data: string): { config: any; recovered: boolean } {
    try {
        return { config: JSON.parse(data), recovered: false };
    } catch (error) {
        const objectEnd = findFirstJsonObjectEnd(data);
        if (objectEnd < 0) {
            throw error;
        }
        return {
            config: JSON.parse(data.slice(0, objectEnd + 1)),
            recovered: true
        };
    }
}

export function findFirstJsonObjectEnd(data: string): number {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = 0; i < data.length; i++) {
        const char = data[i];

        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (char === '\\') {
                escaped = true;
            } else if (char === '"') {
                inString = false;
            }
            continue;
        }

        if (char === '"') {
            inString = true;
            continue;
        }

        if (char === '{') {
            depth++;
        } else if (char === '}') {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }

    return -1;
}

export async function cleanupStaleConfigTempFiles(root: string, configPath: string) {
    const configFileName = basename(configPath);
    let files: string[];
    try {
        files = await readdir(root);
    } catch {
        return;
    }
    await Promise.all(files
        .filter(fileName => fileName.startsWith(`${configFileName}.`) && fileName.endsWith('.tmp'))
        .map(fileName => removeConfigTempFile(join(root, fileName))));
}

export async function removeConfigTempFile(tempPath: string) {
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            await rm(tempPath, { force: true });
            return;
        } catch {
            await new Promise(resolve => setTimeout(resolve, 25));
        }
    }
}
