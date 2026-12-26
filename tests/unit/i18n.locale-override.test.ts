import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('i18n locale override', () => {
    const ORIGINAL_ARGV = process.argv;

    beforeEach(() => {
        vi.resetModules();
        delete process.env.WHATSAPP_PI_LOCALE;
    });

    afterEach(() => {
        process.argv = ORIGINAL_ARGV;
        delete process.env.WHATSAPP_PI_LOCALE;
        vi.resetModules();
    });

    const load = async () => {
        const mod = await import('../../src/i18n.ts');
        return mod as any;
    };

    it('honors the --whatsapp-pi-locale=<locale> argument', async () => {
        process.argv = ['node', 'pi', '--whatsapp-pi-locale=fr'];
        const i18n = await load();
        i18n.initI18n({});
        expect(i18n.t('service.whatsapp.connected')).toContain('Connecté');
    });

    it('honors the separated --whatsapp-pi_locale <locale> argument form', async () => {
        process.argv = ['node', 'pi', '--whatsapp-pi-locale', 'fr'];
        const i18n = await load();
        i18n.initI18n({});
        expect(i18n.t('service.whatsapp.connected')).toContain('Connecté');
    });

    it('ignores an empty value after the = separator and keeps the default locale', async () => {
        process.argv = ['node', 'pi', '--whatsapp-pi-locale='];
        const i18n = await load();
        i18n.initI18n({});
        // Empty override -> default (en).
        expect(i18n.t('service.whatsapp.connected')).toBe('| WhatsApp: Connected');
    });

    it('keeps English when no override is present', async () => {
        process.argv = ['node', 'pi'];
        const i18n = await load();
        i18n.initI18n({});
        expect(i18n.t('service.whatsapp.connected')).toBe('| WhatsApp: Connected');
    });

    it('honors the WHATSAPP_PI_LOCALE environment variable', async () => {
        process.env.WHATSAPP_PI_LOCALE = ' fr ';
        const i18n = await load();
        i18n.initI18n({});
        expect(i18n.t('service.whatsapp.connected')).toContain('Connecté');
    });

    it('honors the --bamer-whatsapp-pi-locale=<locale> argument', async () => {
        process.argv = ['node', 'pi', '--bamer-whatsapp-pi-locale=fr'];
        const i18n = await load();
        i18n.initI18n({});
        expect(i18n.t('service.whatsapp.connected')).toContain('Connecté');
    });

    it('honors the separated --bamer-whatsapp-pi-locale <locale> argument form', async () => {
        process.argv = ['node', 'pi', '--bamer-whatsapp-pi-locale', 'fr'];
        const i18n = await load();
        i18n.initI18n({});
        expect(i18n.t('service.whatsapp.connected')).toContain('Connecté');
    });

    it('keeps the default locale when the argument carries no value', async () => {
        process.argv = ['node', 'pi', '--bamer-whatsapp-pi-locale'];
        const i18n = await load();
        i18n.initI18n({});
        expect(i18n.t('service.whatsapp.connected')).toBe('| WhatsApp: Connected');
    });

    it('renders unknown keys empty and missing params literally', async () => {
        process.argv = ['node', 'pi'];
        const i18n = await load();
        i18n.initI18n({});

        expect(i18n.t('no.such.key' as any)).toBe('');
        expect(i18n.t('menu.allowedGroups.enterAlias' as any)).toContain('{groupJid}');
    });
});
