/**
 * Orders settings reads and writes that overlap. Every response is a full
 * snapshot, so an older one must not replace a newer one:
 * - a read that overlapped a write is fetched again;
 * - writes are sent one at a time, so the last change made is the last stored
 *   and every response includes the changes before it.
 */
export function createSettingsSync<T>(
	fetchAll: () => Promise<T>,
	apply: (settings: T) => void,
) {
	let epoch = 0;
	let lastWrite: Promise<unknown> = Promise.resolve();

	return {
		async load(): Promise<void> {
			for (;;) {
				const startedAt = epoch;
				const settings = await fetchAll();
				if (startedAt === epoch) {
					apply(settings);
					return;
				}
			}
		},

		write(send: () => Promise<T>): Promise<T> {
			epoch++;
			const write = lastWrite.then(async () => {
				try {
					const settings = await send();
					apply(settings);
					return settings;
				} finally {
					epoch++;
				}
			});
			// A failed write is its caller's to report; the next one still runs.
			lastWrite = write.catch(() => {});
			return write;
		},
	};
}
