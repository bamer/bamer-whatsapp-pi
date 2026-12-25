import { fallback } from './i18n/en.js';
import { ptBR } from './i18n/pt.js';
import { es } from './i18n/es.js';
import { fr } from './i18n/fr.js';

type Locale = "pt-BR" | "es" | "fr";
type Key = keyof typeof fallback;
type Params = Record<string, string | number | undefined>;

let currentLocale: string | undefined;

const translations: Record<Locale, Partial<Record<Key, string>>> = {
    "pt-BR": ptBR,
    es,
    fr,
};



function getLocaleOverride(): string | undefined {
    const envLocale = process.env.WHATSAPP_PI_LOCALE?.trim();
    if (envLocale) {
        return envLocale;
    }

    const argPrefix = '--bamer-whatsapp-pi-locale=';
    const legacyArgPrefix = '--whatsapp-pi-locale=';
    const explicitArg = process.argv.find(
        arg => arg.startsWith(argPrefix) || arg.startsWith(legacyArgPrefix)
    );
    if (explicitArg) {
        const prefix = explicitArg.startsWith(argPrefix) ? argPrefix : legacyArgPrefix;
        return explicitArg.slice(prefix.length).trim() || undefined;
    }

    const argIndex = (() => {
        const i = process.argv.indexOf('--bamer-whatsapp-pi-locale');
        return i >= 0 ? i : process.argv.indexOf('--whatsapp-pi-locale');
    })();
    if (argIndex >= 0) {
        return process.argv[argIndex + 1]?.trim() || undefined;
    }

    return undefined;
}

function format(template: string | undefined, params: Params = {}): string {
    const value = template ?? '';
    return value.replace(/\{(\w+)\}/g, (_match, key) => String(params[key] ?? `{${key}}`));
}

export function t(key: Key, params?: Params): string {
    const locale = currentLocale as Locale | undefined;
    const template = locale ? translations[locale]?.[key] : undefined;
    return format(template ?? fallback[key], params);
}

export function resetI18n(): void {
    currentLocale = undefined;
}

export function initI18n(_pi: unknown): void {
    const forcedLocale = getLocaleOverride();
    if (forcedLocale) {
        currentLocale = forcedLocale;
    }
}
