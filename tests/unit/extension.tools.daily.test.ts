import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerDailyTools } from '../../src/extension/tools-daily.ts';
import { createToolRegistry, parseContent } from './helpers/tool-registry.ts';

const weatherPayload = {
    current_condition: [{
        temp_C: '28',
        FeelsLikeC: '31',
        weatherDesc: [{ value: 'Partly cloudy' }],
        humidity: '70',
        windspeedKmph: '6'
    }],
    nearest_area: [{ areaName: [{ value: 'Vientiane' }] }]
};

const stubFetch = (implementation: (...args: any[]) => Promise<any>) => {
    const fetchMock = vi.fn(implementation);
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
};

describe('get_weather tool', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it('registers the weather tool', () => {
        const registry = createToolRegistry();
        registerDailyTools(registry as any);
        expect(registry.tools.has('get_weather')).toBe(true);
        expect(registry.tools.has('get_pinup_of_the_day')).toBe(true);
    });

    it('returns the current conditions for a location', async () => {
        const fetchMock = stubFetch(async () => ({
            ok: true,
            json: async () => weatherPayload
        }));
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_weather').execute('tc', { location: 'Vientiane' });

        expect(fetchMock).toHaveBeenCalledWith('https://wttr.in/Vientiane?format=j1');
        expect(result.isError).toBe(false);
        expect(parseContent(result)).toEqual({
            success: true,
            location: 'Vientiane',
            temperature: '28°C',
            feelsLike: '31°C',
            description: 'Partly cloudy',
            humidity: '70%',
            windSpeed: '6 km/h'
        });
    });

    it('falls back to the requested location when nearest_area is missing', async () => {
        stubFetch(async () => ({ ok: true, json: async () => ({ current_condition: weatherPayload.current_condition }) }));
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_weather').execute('tc', { location: 'Paris' });

        expect(parseContent(result).location).toBe('Paris');
        expect(parseContent(result).description).toBe('Partly cloudy');
    });

    it('reports an unknown description when weatherDesc is empty', async () => {
        stubFetch(async () => ({
            ok: true,
            json: async () => ({ current_condition: [{ temp_C: '10', FeelsLikeC: '9', humidity: '50', windspeedKmph: '1' }] })
        }));
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_weather').execute('tc', { location: 'X' });

        expect(parseContent(result).description).toBe('Unknown');
    });

    it('fails when wttr.in answers with an error status', async () => {
        stubFetch(async () => ({ ok: false, status: 503 }));
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_weather').execute('tc', { location: 'X' });

        expect(result.isError).toBe(true);
        expect(parseContent(result)).toEqual({ success: false, error: 'wttr.in returned 503' });
    });

    it('fails when the payload carries no current condition', async () => {
        stubFetch(async () => ({ ok: true, json: async () => ({}) }));
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_weather').execute('tc', { location: 'X' });

        expect(parseContent(result)).toEqual({ success: false, error: 'No weather data available' });
    });

    it('reports a thrown error and a non-Error rejection', async () => {
        stubFetch(async () => { throw new Error('network down'); });
        const registry = createToolRegistry();
        registerDailyTools(registry as any);
        expect(parseContent(await registry.tools.get('get_weather').execute('tc', { location: 'X' })))
            .toEqual({ success: false, error: 'network down' });

        stubFetch(async () => { throw 'plain string'; });
        expect(parseContent(await registry.tools.get('get_weather').execute('tc', { location: 'X' })))
            .toEqual({ success: false, error: 'plain string' });
    });
});

describe('get_pinup_of_the_day tool', () => {
    const bridgeResponse = (body: unknown) => ({ ok: true, json: async () => body });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it('navigates, scrapes the image list and upgrades the resolution', async () => {
        const fetchMock = stubFetch(async () => bridgeResponse({ ok: true }));
        fetchMock.mockResolvedValueOnce(bridgeResponse({ ok: true, result: undefined }));
        fetchMock.mockResolvedValueOnce(bridgeResponse({
            ok: true,
            result: ['https://cdni.pornpics.com/460/aa/bb/xx.jpg', 'https://cdni.pornpics.com/460/cc/dd/yy.jpg']
        }));
        vi.spyOn(Math, 'random').mockReturnValue(0);
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_pinup_of_the_day').execute('tc', {});

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(result.isError).toBe(false);
        const parsed = parseContent(result);
        expect(parsed.success).toBe(true);
        expect(parsed.imageUrl).toBe('https://cdni.pornpics.com/1280/aa/bb/xx.jpg');
        expect(parsed.caption).toContain('Pin-up of the day');
    });

    it('fails when the page exposes no image', async () => {
        stubFetch(async () => bridgeResponse({ ok: true }));
        (globalThis.fetch as any)
            .mockResolvedValueOnce(bridgeResponse({ ok: true, result: undefined }))
            .mockResolvedValueOnce(bridgeResponse({ ok: true, result: [] }));
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_pinup_of_the_day').execute('tc', {});

        expect(parseContent(result)).toEqual({ success: false, error: 'no images found on page' });
    });

    it('reports a non-Error bridge failure', async () => {
        stubFetch(async () => { throw 'bridge down'; });
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_pinup_of_the_day').execute('tc', {});

        expect(parseContent(result)).toEqual({ success: false, error: 'bridge down' });
    });

    it('fails when the evaluate result is not a list', async () => {
        stubFetch(async () => bridgeResponse({ ok: true }));
        (globalThis.fetch as any)
            .mockResolvedValueOnce(bridgeResponse({ ok: true, result: undefined }))
            .mockResolvedValueOnce(bridgeResponse({ ok: true, result: 'not-a-list' }));
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_pinup_of_the_day').execute('tc', {});

        expect(parseContent(result).error).toBe('no images found on page');
    });

    it('surfaces a bridge error message', async () => {
        stubFetch(async () => bridgeResponse({ ok: false, error: 'bridge down' }));
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_pinup_of_the_day').execute('tc', {});

        expect(parseContent(result)).toEqual({ success: false, error: 'bridge down' });
    });

    it('falls back to a generic bridge error when none is given', async () => {
        stubFetch(async () => bridgeResponse({ ok: false }));
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_pinup_of_the_day').execute('tc', {});

        expect(parseContent(result).error).toBe('bridge command failed');
    });

    it('reports a failing fetch', async () => {
        stubFetch(async () => { throw new Error('ECONNREFUSED'); });
        const registry = createToolRegistry();
        registerDailyTools(registry as any);

        const result = await registry.tools.get('get_pinup_of_the_day').execute('tc', {});

        expect(parseContent(result)).toEqual({ success: false, error: 'ECONNREFUSED' });
    });
});
