const FOLDER = `${import.meta.dir}/../../../ios/Packages/FitCore/Tests/FitCoreTests/Fixtures`;

/**
 * Whether two JSON values are the same, apart from the last digits of numbers:
 * `Math.sin` and the like round differently on macOS and Linux.
 */
export function isSameJson(a: unknown, b: unknown): boolean {
	if (typeof a === "number" && typeof b === "number") {
		return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
	}
	if (typeof a !== "object" || typeof b !== "object" || !a || !b) {
		return a === b;
	}
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	const left = a as Record<string, unknown>;
	const right = b as Record<string, unknown>;
	const keys = Object.keys(left);
	return (
		keys.length === Object.keys(right).length &&
		keys.every((key) => key in right && isSameJson(left[key], right[key]))
	);
}

/**
 * For tests: compares what the web app's functions return with the fixture the
 * Swift port in FitCore is tested against, and says what to do when they
 * differ. With UPDATE_IOS_FIXTURES=1 it writes the fixture instead.
 */
export async function checkIosFixture(
	name: string,
	content: unknown,
	indent?: string,
): Promise<string | null> {
	const text = `${JSON.stringify(content, null, indent)}\n`;
	const file = Bun.file(`${FOLDER}/${name}`);
	if (process.env.UPDATE_IOS_FIXTURES === "1") {
		await Bun.write(file, text);
		return null;
	}
	if (
		(await file.exists()) &&
		isSameJson(await file.json(), JSON.parse(text))
	) {
		return null;
	}
	return `The iOS fixture ${name} is out of date. Run \`UPDATE_IOS_FIXTURES=1 bun test --isolate apps/web/src/lib/ios\`, then make the Swift tests in apps/ios/Packages/FitCore pass again.`;
}
