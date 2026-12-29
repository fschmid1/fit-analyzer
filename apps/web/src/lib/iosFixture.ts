const FOLDER = `${import.meta.dir}/../../../ios/Packages/FitCore/Tests/FitCoreTests/Fixtures`;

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
	if ((await file.exists()) && (await file.text()) === text) return null;
	return `The iOS fixture ${name} is out of date. Run \`UPDATE_IOS_FIXTURES=1 bun test --isolate apps/web/src/lib/ios\`, then make the Swift tests in apps/ios/Packages/FitCore pass again.`;
}
