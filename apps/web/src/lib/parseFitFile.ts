import type { ParsedActivity } from "@fit-analyzer/shared";
import type { FitWorkerResult } from "./fitWorker";

/** Parse a FIT file off the main thread. */
export async function parseFitFile(file: File): Promise<ParsedActivity> {
	const buffer = await file.arrayBuffer();
	const worker = new Worker(new URL("./fitWorker.ts", import.meta.url), {
		type: "module",
	});
	try {
		return await new Promise((resolve, reject) => {
			worker.onmessage = ({ data }: MessageEvent<FitWorkerResult>) => {
				if (data.ok) resolve(data.activity);
				else reject(new Error(data.error));
			};
			worker.onerror = () =>
				reject(
					new Error(
						"The FIT parser failed to load. Reload the page and retry.",
					),
				);
			worker.postMessage(buffer, [buffer]);
		});
	} finally {
		worker.terminate();
	}
}
