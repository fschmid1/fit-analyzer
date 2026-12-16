import { describe, expect, it } from "bun:test";
import {
	createStravaDescriptionWiring,
	type StravaDescriptionWiringDeps,
} from "./stravaDescriptionWiring.js";

function setup(options: {
	enabled?: boolean;
	linked?: boolean;
	changed?: boolean;
	enqueueThrows?: boolean;
	missing?: boolean;
}) {
	const enqueued: { userId: string; activityId: string }[] = [];
	const pending: { userId: string; activityId: string }[] = [];
	const queue = {
		enqueue: (userId: string, activityId: string) => {
			if (options.enqueueThrows) throw new Error("queue down");
			enqueued.push({ userId, activityId });
		},
	} as unknown as StravaDescriptionWiringDeps["queue"];

	const wiring = createStravaDescriptionWiring({
		queue,
		markPending: (userId, activityId) => {
			pending.push({ userId, activityId });
			if (options.missing) return null;
			return {
				linked: options.linked ?? true,
				changed: options.changed ?? true,
			};
		},
		isEnabled: () => options.enabled ?? true,
	});
	return { wiring, enqueued, pending };
}

describe("stravaDescriptionWiring", () => {
	it("marks the render pending and enqueues a linked ride when opted in", () => {
		const { wiring, enqueued, pending } = setup({
			enabled: true,
			linked: true,
		});
		wiring.enqueue("user-1", "local-1");
		expect(pending).toEqual([{ userId: "user-1", activityId: "local-1" }]);
		expect(enqueued).toEqual([{ userId: "user-1", activityId: "local-1" }]);
	});

	it("does nothing when automatic descriptions are off", () => {
		const { wiring, enqueued, pending } = setup({
			enabled: false,
			linked: true,
		});
		wiring.enqueue("user-1", "local-1");
		expect(pending).toHaveLength(0);
		expect(enqueued).toHaveLength(0);
	});

	it("enqueues a ride Strava has not been matched to yet", () => {
		// The publish resolves the Strava side by start time and duration.
		const { wiring, enqueued, pending } = setup({
			enabled: true,
			linked: false,
		});
		wiring.enqueue("user-1", "local-1");
		expect(pending).toEqual([{ userId: "user-1", activityId: "local-1" }]);
		expect(enqueued).toEqual([{ userId: "user-1", activityId: "local-1" }]);
	});

	it("does nothing when the activity is gone", () => {
		const { wiring, enqueued, pending } = setup({ missing: true });
		wiring.enqueue("user-1", "local-1");
		expect(pending).toHaveLength(1);
		expect(enqueued).toHaveLength(0);
	});

	it("does not enqueue a re-import whose render did not change", () => {
		const { wiring, enqueued, pending } = setup({
			enabled: true,
			linked: true,
			changed: false,
		});
		wiring.enqueue("user-1", "local-1");
		expect(pending).toHaveLength(1);
		expect(enqueued).toHaveLength(0);
	});

	it("never throws into the import path", () => {
		const { wiring } = setup({
			enabled: true,
			linked: true,
			enqueueThrows: true,
		});
		expect(() => wiring.enqueue("user-1", "local-1")).not.toThrow();
	});
});
