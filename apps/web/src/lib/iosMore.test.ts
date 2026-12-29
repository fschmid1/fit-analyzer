import type { IgpsportSyncResult } from "@fit-analyzer/shared";
import { expect, it } from "bun:test";
import { gradientColor, gradientSegments } from "./geo";
import { checkIosFixture } from "./iosFixture";
import { routeStats } from "./routeStats";
import { describeIgpsportSync, describeSyncResult } from "./syncMessage";

const bands = new Map([
	[gradientColor(0), "easy"],
	[gradientColor(4), "moderate"],
	[gradientColor(8), "hard"],
	[gradientColor(12), "steep"],
]);

const coordinates = Array.from(
	{ length: 60 },
	(_, i): [number, number, number] => [
		47.9 + i * 0.0011,
		7.8 + Math.sin(i / 6) * 0.01,
		Math.round((300 + 90 * Math.sin(i / 5) + i * 2) * 10) / 10,
	],
);

const syncs = [
	{ imported: 0, updated: 0 },
	{ imported: 3, updated: 1, skipped: 2, failed: 0 },
	{ imported: 3, updated: 0, failed: 2 },
	{ imported: 0, updated: 0, rateLimited: true },
	{ imported: 5, updated: 0, rateLimited: true },
] as Parameters<typeof describeSyncResult>[0][];

const nothing: IgpsportSyncResult = {
	created: 0,
	updated: 0,
	removed: 0,
	unchanged: 0,
	unsupported: [],
	errors: [],
};
const igpsport: IgpsportSyncResult[] = [
	nothing,
	{
		...nothing,
		created: 2,
		removed: 1,
		unchanged: 4,
		unsupported: ["Easy spin"],
	},
	{ ...nothing, unchanged: 1, errors: ["A: 500", "B: 500"] },
];

function described<T>(
	results: T[],
	describe: (result: T) => { type: string; message: string },
) {
	return results.map((result) => {
		const { type, message } = describe(result);
		return { result, message, isProblem: type === "error" };
	});
}

const { points, ...stats } = routeStats(coordinates);
const fixture = {
	route: {
		coordinates,
		...stats,
		segments: gradientSegments(points).map(({ color, positions }) => ({
			grade: bands.get(color),
			points: positions.length,
		})),
	},
	syncs: described(syncs, describeSyncResult),
	igpsport: described(igpsport, describeIgpsportSync),
};

it("matches the route maths and sync messages ported to the iOS app", async () => {
	expect(await checkIosFixture("moreParity.json", fixture, "\t")).toBeNull();
});
