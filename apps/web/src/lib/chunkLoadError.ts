/**
 * Whether an error is a failed lazy import. Browsers word it differently, and
 * Vite adds its own message for a stylesheet that will not preload.
 */
export function isChunkLoadError(error: Error): boolean {
	return /dynamically imported module|importing a module script failed|unable to preload css|not a valid javascript mime type/i.test(
		error.message,
	);
}
