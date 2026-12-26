import { describe, expect, it, vi } from 'vitest';
import { showWrappingSelect } from '../../src/ui/wrapping-select.ts';

const theme = {
    fg: (_style: string, text: string) => text,
    bold: (text: string) => text
};

/** Captures the component built by showWrappingSelect through ctx.custom. */
const openDialog = async (options: string[]) => {
    let component: any;
    let resolveDone: (value: string | undefined) => void = () => {};
    const ctx = {
        custom: vi.fn((factory: any) => new Promise<string | undefined>((resolve) => {
            resolveDone = resolve;
            component = factory(null, theme, null, (value: string | undefined) => resolve(value));
        }))
    };
    const promise = showWrappingSelect(ctx as any, 'Pick one', options);
    await Promise.resolve();
    return { component, ctx, promise, done: (value?: string) => resolveDone(value) };
};

describe('showWrappingSelect', () => {
    it('routes the selection through ui.custom and resolves the option', async () => {
        const { component, ctx, promise } = await openDialog(['Alpha', 'Beta']);

        expect(ctx.custom).toHaveBeenCalledOnce();
        expect(component.__options).toEqual(['Alpha', 'Beta']);

        component.__selectIndex(1);
        await expect(promise).resolves.toBe('Beta');
    });

    it('renders the title, a blank line and the list', async () => {
        const { component } = await openDialog(['Alpha', 'Beta']);

        const lines = component.render(40);

        expect(lines[0]).toBe('Pick one');
        expect(lines[1]).toBe('');
        expect(lines.length).toBeGreaterThan(2);
    });

    it('forwards keys, invalidation and disposal to the list', async () => {
        const { component } = await openDialog(['Alpha', 'Beta']);

        expect(() => component.handleInput('\u001b[B')).not.toThrow();
        expect(() => component.invalidate()).not.toThrow();
        expect(() => component.dispose()).not.toThrow();
    });

    it('cancels with undefined on the cancel key', async () => {
        const { component, promise } = await openDialog(['Alpha', 'Beta']);

        component.handleInput('\x1b');

        await expect(promise).resolves.toBeUndefined();
    });

    it('renders a long list with its scroll information', async () => {
        const options = Array.from({ length: 20 }, (_, i) => `Option ${i}`);
        const { component } = await openDialog(options);

        const lines = component.render(20);

        expect(lines.length).toBeGreaterThan(2);
        // Move the cursor so the selected-row theme runs too.
        component.handleInput('\u001b[B');
        expect(component.render(20).length).toBeGreaterThan(2);
    });

    it('ignores an out-of-range index but still confirms', async () => {
        const { component, promise } = await openDialog(['Alpha']);

        component.__selectIndex(9);

        await expect(promise).resolves.toBe('Alpha');
    });
});
