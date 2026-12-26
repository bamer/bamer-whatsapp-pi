/** Daily tools: weather (wttr.in) and pin-up of the day. */
import type { ExtensionDeps } from "./deps.js";
import { Type } from "@sinclair/typebox";

export function registerDailyTools(deps: ExtensionDeps) {
	const {
	pi,
	} = deps;
	// =========================================================================
	// Daily tools: weather, pin-up, saying of the day
	// =========================================================================

	// --- Weather tool (wttr.in free API) ---
	pi.registerTool({
		name: "get_weather",
		label: "Get Weather",
		description:
			"Get the current weather for a location. Uses wttr.in free API. Pass a city name or location.",
		promptSnippet:
			"get_weather(location) - Get weather for a location. Example: get_weather('Vientiane')",
		parameters: Type.Object({
			location: Type.String({
				description:
					"City name or location (e.g. 'Vientiane', 'Paris', 'Bangkok')",
			}),
		}),
		async execute(_toolCallId, params) {
			try {
				const location = encodeURIComponent(params.location);
				const response = await fetch(`https://wttr.in/${location}?format=j1`);
				if (!response.ok)
					throw new Error(`wttr.in returned ${response.status}`);
				const data = await response.json();

				const current = data.current_condition?.[0];
				if (!current) throw new Error("No weather data available");

				const tempC = current.temp_C;
				const feelsLikeC = current.FeelsLikeC;
				const desc = current.weatherDesc?.[0]?.value || "Unknown";
				const humidity = current.humidity;
				const windSpeed = current.windspeedKmph;

				return {
					isError: false,
					details: undefined,
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({
								success: true,
								location:
									data.nearest_area?.[0]?.areaName?.[0]?.value ||
									params.location,
								temperature: `${tempC}°C`,
								feelsLike: `${feelsLikeC}°C`,
								description: desc,
								humidity: `${humidity}%`,
								windSpeed: `${windSpeed} km/h`,
							}),
						},
					],
				};
			} catch (error) {
				return {
					isError: true,
					details: undefined,
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({
								success: false,
								error: error instanceof Error ? error.message : String(error),
							}),
						},
					],
				};
			}
		},
	});

	// --- Pin-up of the day tool ---
	pi.registerTool({
		name: "get_pinup_of_the_day",
		label: "Pin-up of the Day",
		description: "Get a random pin-up/glamour photo of the day.",
		promptSnippet: "get_pinup_of_the_day() - Get a random pin-up photo",
		parameters: Type.Object({}),
		async execute(_toolCallId) {
			// Scrape pornpics.com via the local pi-chrome bridge (real Chrome profile).
			const bridge = "http://127.0.0.1:17318/command";
			const cmd = async (
				action: string,
				params: Record<string, unknown>,
				timeoutMs = 20000,
			) => {
				const res = await fetch(bridge, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ action, params, timeoutMs }),
				});
				const json = (await res.json()) as {
					ok: boolean;
					result?: unknown;
					error?: string;
				};
				if (!json.ok) throw new Error(json.error || "bridge command failed");
				return json.result;
			};
			try {
				// Rotate the search query daily so the photo pool changes every day.
				const queries = [
					"skinny+petite+asian",
					"skinny+teen",
					"anal+petite+asian",
					"petite+chinese+beauty",
					"asian+beauty",
					"petite+asian+double",
					"skinny+brunette+beauty",
					"petite+deep",
					"petite+asian+facial",
					"petite+asian+full",
				];
				const dayIdx = Math.floor(Date.now() / 86400000) % queries.length;
				await cmd(
					"page.navigate",
					{ url: `https://www.pornpics.com/?q=${queries[dayIdx]}` },
					30000,
				);
				const urls = (await cmd(
					"page.evaluate",
					{
						expression:
							"Array.from(document.querySelectorAll('img'))" +
							".map(i => i.currentSrc || i.src || i.dataset.src)" +
							".filter(s => s && s.includes('cdni.pornpics.com'))",
					},
					15000,
				)) as string[];
				if (!Array.isArray(urls) || urls.length === 0)
					throw new Error("no images found on page");
				const pick = urls[Math.floor(Math.random() * urls.length)].replace(
					"/460/",
					"/1280/",
				);
				return {
					isError: false,
					details: undefined,
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({
								success: true,
								imageUrl: pick,
								caption: "Pin-up of the day 📸",
							}),
						},
					],
				};
			} catch (error) {
				return {
					isError: true,
					details: undefined,
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({
								success: false,
								error: error instanceof Error ? error.message : String(error),
							}),
						},
					],
				};
			}
		},
	});

}
