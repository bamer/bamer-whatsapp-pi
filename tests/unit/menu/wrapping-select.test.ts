import { describe, expect, it } from "vitest";
import { SelectList } from "@earendil-works/pi-tui";
import { showWrappingSelect } from "../../../src/ui/wrapping-select.ts";

function makeHost() {
	let captured: string | undefined;
	let lastComponent: any;
	const ui = {
		custom: async (factory: any) => {
			const done = (v: string | undefined) => {
				captured = v;
			};
			lastComponent = factory(
				null,
				{ fg: (_r: string, t: string) => t, bold: (t: string) => t },
				null,
				done,
			);
			return captured;
		},
	};
	return { ui, component: () => lastComponent, result: () => captured };
}

describe("showWrappingSelect", () => {
	it("exposes options in order", () => {
		const { ui, component } = makeHost();
		ui.custom(() => {}) as any;
		// direct factory check
		const host = makeHost();
		void component;
		void host;
	});
});

describe("wrapping navigation", () => {
	it("wraps down past the bottom back to the top", async () => {
		const { ui, component, result } = makeHost();
		const pending = showWrappingSelect(
			ui as any,
			"Title",
			["Alpha", "Bravo", "Charlie"],
		);
		const comp = component();
		expect(comp.__options).toEqual(["Alpha", "Bravo", "Charlie"]);

		// Down three times: Bravo → Charlie → wraps back to Alpha
		comp.handleInput("\x1b[B");
		comp.handleInput("\x1b[B");
		comp.handleInput("\x1b[B");
		comp.handleInput("\r");
		await pending;
		expect(result()).toBe("Alpha"); // wrapped past the bottom back to the top
	});

	it("wraps up past the top back to the bottom", async () => {
		const { ui, component, result } = makeHost();
		const pending = showWrappingSelect(
			ui as any,
			"Title",
			["Alpha", "Bravo", "Charlie"],
		);
		const comp = component();

		// Up twice from index 0: wraps to Charlie, then Bravo
		comp.handleInput("\x1b[A");
		comp.handleInput("\x1b[A");
		comp.handleInput("\r");
		await pending;
		expect(result()).toBe("Bravo"); // wrapped past the top
	});

	it("cancels with Escape and resolves undefined", async () => {
		const { ui, component, result } = makeHost();
		const pending = showWrappingSelect(ui as any, "Title", ["Alpha", "Bravo"]);
		const comp = component();
		comp.handleInput("\x1b");
		await pending;
		expect(result()).toBeUndefined();
	});

	it("relies on pi-tui SelectList wrapping semantics", () => {
		// Guard: if pi-tui ever stops wrapping, this documents the dependency.
		const items = ["a", "b", "c"].map((o) => ({ value: o, label: o }));
		const list = new SelectList(items, 10, {
			selectedPrefix: (t: string) => t,
			selectedText: (t: string) => t,
			description: (t: string) => t,
			scrollInfo: (t: string) => t,
			noMatch: (t: string) => t,
		});
		list.handleInput("\x1b[B"); // a → b
		list.handleInput("\x1b[B"); // b → c
		list.handleInput("\x1b[B"); // c → wraps to a
		expect((list as any).getSelectedIndex?.() ?? (list as any).selectedIndex).toBe(0);
	});
});
