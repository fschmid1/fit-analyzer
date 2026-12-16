/**
 * How the managed block reads in the app.
 *
 * Strava receives the block wrapped in markers so the merge can find it again
 * without touching athlete text; those marker lines are wire format, not
 * content, so the card hides them and shows what the athlete will actually
 * read on the ride.
 */

const START_MARKER = "[fit-analyzer]";
const END_MARKER = "[/fit-analyzer]";

/** The block's content with the marker lines (and the blank lines they leave) removed. */
export function displayDescriptionBlock(text: string): string {
	const lines = text
		.split(/\r?\n/)
		.filter(
			(line) => line.trim() !== START_MARKER && line.trim() !== END_MARKER,
		);

	while (lines.length > 0 && lines[0].trim() === "") lines.shift();
	while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();

	return lines.join("\n");
}
