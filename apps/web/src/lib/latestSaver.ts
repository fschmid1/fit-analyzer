/**
 * Saves one ride's edits in order, one request at a time. Edits made while a
 * request is in flight collapse into the newest one, so a slow early save can
 * never overwrite a later edit.
 */
export function createLatestSaver<T>(
	save: (value: T) => Promise<void>,
	onResult: (error: Error | null) => void,
): (value: T) => void {
	let pending: { value: T } | null = null;
	let running = false;

	const drain = async () => {
		running = true;
		while (pending) {
			const { value } = pending;
			pending = null;
			try {
				await save(value);
				onResult(null);
			} catch (err) {
				onResult(err instanceof Error ? err : new Error(String(err)));
			}
		}
		running = false;
	};

	return (value) => {
		pending = { value };
		if (!running) void drain();
	};
}
