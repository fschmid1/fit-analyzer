/**
 * Orders settings reads and writes that overlap. Every response is a full
 * snapshot, so an older one must not replace a newer one:
 * - a read that overlapped a write is fetched again;
 * - a write's response is dropped once a later write has been applied.
 */
export function createSettingsSync<T>(
	fetchAll: () => Promise<T>,
	apply: (settings: T) => void,
) {
	let epoch = 0;
	let writesStarted = 0;
	let lastApplied = 0;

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

		async write(send: () => Promise<T>): Promise<T> {
			const seq = ++writesStarted;
			epoch++;
			try {
				const settings = await send();
				if (seq > lastApplied) {
					lastApplied = seq;
					apply(settings);
				}
				return settings;
			} finally {
				epoch++;
			}
		},
	};
}
