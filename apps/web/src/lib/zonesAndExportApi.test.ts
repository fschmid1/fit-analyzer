import { afterEach, describe, expect, it } from "bun:test";
import {
	exportTrainerThread,
	fetchZones,
	resetZoneOverrides,
	updateZoneOverrides,
} from "./api";

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

function respondWith(response: () => Response) {
	globalThis.fetch = (async () => response()) as unknown as typeof fetch;
}

describe("zone responses", () => {
	it.each([
		["fetch", () => fetchZones()],
		["update", () => updateZoneOverrides({ powerZones: [] })],
		["reset", () => resetZoneOverrides()],
	])("restore the open end of the top zone (%s)", async (_name, load) => {
		const top = { name: "Z7", lower: 300, upper: Number.POSITIVE_INFINITY };
		const low = { name: "Z1", lower: 0, upper: 110 };
		respondWith(() =>
			Response.json({ powerZones: [low, top], hrZones: [top] }),
		);
		expect(await load()).toMatchObject({
			powerZones: [low, top],
			hrZones: [top],
		});
	});
});

describe("export filename", () => {
	const filename = async (disposition?: string) => {
		respondWith(
			() =>
				new Response("# Thread", {
					headers: disposition ? { "Content-Disposition": disposition } : {},
				}),
		);
		return (await exportTrainerThread("t1")).filename;
	};

	it("uses the encoded name and survives a percent sign", async () => {
		expect(
			await filename(
				`attachment; filename="90%_FTP.md"; filename*=UTF-8''${encodeURIComponent("90% FTP – Zürich.md")}`,
			),
		).toBe("90% FTP – Zürich.md");
	});

	it("falls back to the plain name, undecoded, then to the thread id", async () => {
		expect(await filename('attachment; filename="90%_FTP.md"')).toBe(
			"90%_FTP.md",
		);
		expect(
			await filename(
				`attachment; filename="plain.md"; filename*=UTF-8''90%.md`,
			),
		).toBe("plain.md");
		expect(await filename()).toBe("thread-t1.md");
	});
});
