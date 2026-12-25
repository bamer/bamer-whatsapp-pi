// Default (English) translation keys and strings.
import { fallbackPart1 } from './en-part1.js';
import { fallbackPart2 } from './en-part2.js';

export const fallback = { ...fallbackPart1, ...fallbackPart2 } as const;
