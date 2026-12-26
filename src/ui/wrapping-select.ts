import type { Component } from "@earendil-works/pi-tui";
import {
	SelectList,
	type SelectItem,
	type SelectListTheme,
} from "@earendil-works/pi-tui";

/** Structural theme type (avoids cross-version pi-tui class identity issues). */
interface SelectThemeLike {
	fg(style: string, text: string): string;
	bold(text: string): string;
}

/** Structural host context — only ui.custom is needed. */
interface CustomHost {
	custom(factory: (tui: unknown, theme: SelectThemeLike, keybindings: unknown, done: (result: string | undefined) => void) => Component & { dispose?(): void }): Promise<string | undefined>;
}

/** Minimal theme adapter for the wrapping select dialog. */
function dialogTheme(theme: SelectThemeLike): SelectListTheme {
	// Shared closures: pi-tui only invokes selectedText and scrollInfo here
	// (label-only items never carry descriptions), but the theme interface
	// requires all five keys.
	const accent = (text: string) => theme.fg("accent", text);
	const muted = (text: string) => theme.fg("muted", text);
	return {
		selectedPrefix: muted,
		selectedText: accent,
		description: muted,
		scrollInfo: muted,
		noMatch: muted,
	};
}

/**
 * Drop-in replacement for ctx.ui.select built on pi-tui's SelectList,
 * which wraps navigation: Up at the top of the list jumps to the last
 * entry and Down at the bottom jumps back to the first. The core
 * ExtensionSelectorComponent used by ctx.ui.select clamps instead and
 * blocks at both ends.
 */
export function showWrappingSelect(
	ctx: CustomHost,
	title: string,
	options: string[],
): Promise<string | undefined> {
	return ctx.custom((_tui, theme, _keybindings, done) => {
		const items: SelectItem[] = options.map((option) => ({
			value: option,
			label: option,
		}));
		const list = new SelectList(items, Math.min(items.length, 12), dialogTheme(theme));
		list.onSelect = (item) => done(item.value);
		list.onCancel = () => done(undefined);

		return {
			render(width: number): string[] {
				const lines: string[] = [];
				lines.push(theme.fg("accent", theme.bold(title)));
				lines.push("");
				lines.push(...list.render(width));
				return lines;
			},
			handleInput(data: string): void {
				list.handleInput(data);
			},
			invalidate(): void {
				list.invalidate();
			},
			dispose(): void {
				// nothing to clean up; SelectList holds no resources
			},
			/** Test hook: option labels in order (used by menu test utils). */
			__options: options,
			/** Test hook: jump to an option index and confirm, bypassing keys. */
			__selectIndex(index: number): void {
				if (index >= 0 && index < items.length) list.setSelectedIndex(index);
				list.handleInput('\r');
			},
		};
	});
}
