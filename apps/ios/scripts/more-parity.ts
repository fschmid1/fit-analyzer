// Writes FitCoreTests/Fixtures/moreParity.json from the web app's functions.
// From the repository root: bun apps/ios/scripts/more-parity.ts
const W = process.cwd() + "/apps/web/src/";
const { haversineMeters, gradientSegments } = await import(W + "lib/geo.ts");
const { describeSyncResult, describeIgpsportSync } = await import(W + "lib/syncMessage.ts");
// computeStats is private to a component that needs a browser, so its own text is run.
const src = await Bun.file(W + "components/EventRouteMap.tsx").text();
const body = src.slice(src.indexOf("function computeStats"), src.indexOf("function formatDistance"));
const js = new Bun.Transpiler({ loader: "ts" }).transformSync(body + "\nexport { computeStats };").replace(/export\s*{[^}]*};?/, "");
const computeStats = new Function("haversineMeters", js + "\nreturn computeStats;")(haversineMeters);
const names: any = { "#22c55e": "easy", "#eab308": "moderate", "#f97316": "steep", "#ef4444": "severe" };
const coordinates = Array.from({ length: 60 }, (_, i) => [47.9 + i * 0.0011, 7.8 + Math.sin(i / 6) * 0.01, Math.round((300 + 90 * Math.sin(i / 5) + i * 2) * 10) / 10]);
const s = computeStats(coordinates);
const segs = gradientSegments(s.points).map((x: any) => ({ grade: names[x.color], points: x.positions.length }));
const syncs = [{ imported: 0, updated: 0 }, { imported: 3, updated: 1, skipped: 2, failed: 0 }, { imported: 3, updated: 0, failed: 2 }, { imported: 0, updated: 0, rateLimited: true }, { imported: 5, updated: 0, rateLimited: true }];
const igp = [{ created: 0, updated: 0, removed: 0, unchanged: 0, unsupported: [], errors: [] }, { created: 2, updated: 0, removed: 1, unchanged: 4, unsupported: ["Easy spin"], errors: [] }, { created: 0, updated: 0, removed: 0, unchanged: 1, unsupported: [], errors: ["A: 500", "B: 500"] }];
const out = { route: { coordinates, distanceM: s.distanceM, minEle: s.minEle, maxEle: s.maxEle, gainM: s.gainM, segments: segs },
 syncs: syncs.map((r) => ({ result: r, message: describeSyncResult(r as any).message, isProblem: describeSyncResult(r as any).type === "error" })),
 igpsport: igp.map((r) => ({ result: r, message: describeIgpsportSync(r as any).message, isProblem: describeIgpsportSync(r as any).type === "error" })) };
await Bun.write("apps/ios/Packages/FitCore/Tests/FitCoreTests/Fixtures/moreParity.json", JSON.stringify(out, null, "\t") + "\n");
