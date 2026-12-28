import { type ParsedActivity, parseFit } from "@fit-analyzer/shared";

export type FitWorkerResult =
	| { ok: true; activity: ParsedActivity }
	| { ok: false; error: string };

self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
	let result: FitWorkerResult;
	try {
		result = { ok: true, activity: parseFit(event.data) };
	} catch (err) {
		result = {
			ok: false,
			error: err instanceof Error ? err.message : "Failed to parse FIT file",
		};
	}
	self.postMessage(result);
};
