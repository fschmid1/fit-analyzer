import { describe, expect, it } from "bun:test";
import type { CheckinKind, CheckinSubject } from "@fit-analyzer/shared";
import { createTestDb } from "./testDb.js";
import { createCoachCheckinRepo } from "./coachCheckinRepo.js";
import { createProactiveSettingsRepo } from "./proactiveSettings.js";
import { createProactivePush } from "./proactivePush.js";
import type { NtfyMessage } from "./ntfy.js";

function setup(
	options: { now?: Date; topic?: string; baseUrl?: string | null } = {},
) {
	const db = createTestDb();
	const checkinRepo = createCoachCheckinRepo(db);
	const settingsRepo = createProactiveSettingsRepo(db);
	settingsRepo.update(
		"u1",
		{
			enabled: true,
			push: true,
			quietStart: "22:00",
			quietEnd: "07:00",
			maxPushesPerDay: 2,
		},
		new Date("2026-12-16T08:00:00.000Z"),
	);
	const sent: Array<{ topic: string; message: NtfyMessage }> = [];
	let sendImpl: (topic: string, message: NtfyMessage) => Promise<void> = async (
		topic,
		message,
	) => {
		sent.push({ topic, message });
	};
	let clock = options.now ?? new Date("2026-12-16T12:00:00.000Z");
	let topic = options.topic ?? "topic";
	const push = createProactivePush({
		checkinRepo,
		settingsRepo,
		getTimezone: () => "UTC",
		getTopic: () => topic,
		sendNtfy: async (t, m) => sendImpl(t, m),
		now: () => clock,
		baseUrl:
			options.baseUrl === undefined ? "https://app.test" : options.baseUrl,
	});
	const add = (
		id: string,
		overrides: {
			kind?: CheckinKind;
			title?: string;
			body?: string;
			subject?: CheckinSubject;
			status?: "unread" | "read" | "dismissed";
			createdAt?: string;
			pushStatus?: "none" | "pending";
		} = {},
	) =>
		checkinRepo.insert({
			id,
			userId: "u1",
			triggerId: `trigger-${id}`,
			kind: overrides.kind ?? "ride_debrief",
			title: overrides.title ?? `Title ${id}`,
			body: overrides.body ?? `Body ${id}`,
			subject: overrides.subject ?? { type: "ride", rideKey: `strava:${id}` },
			status: overrides.status ?? "unread",
			pushStatus: overrides.pushStatus ?? "pending",
			createdAt: overrides.createdAt ?? "2026-12-16T11:00:00.000Z",
		});
	return {
		db,
		checkinRepo,
		settingsRepo,
		push,
		sent,
		add,
		setNow: (next: Date) => {
			clock = next;
		},
		setTopic: (next: string) => {
			topic = next;
		},
		setSendImpl: (next: typeof sendImpl) => {
			sendImpl = next;
		},
	};
}

describe("proactivePush", () => {
	it("defers eligible check-ins during quiet hours", async () => {
		const h = setup({ now: new Date("2026-12-16T23:00:00.000Z") });
		h.add("a");
		await h.push.flushPendingPushes("u1");
		expect(h.sent).toHaveLength(0);
		expect(h.checkinRepo.getById("u1", "a")?.pushStatus).toBe("pending");
	});

	it("skips stale, read, dismissed, disabled, no-topic and kind-disabled rows", async () => {
		const h = setup();
		h.add("stale", { createdAt: "2026-12-15T20:00:00.000Z" });
		h.add("read", { status: "read" });
		h.add("dismissed", { status: "dismissed" });
		h.add("kind", { kind: "readiness" });
		h.settingsRepo.update(
			"u1",
			{ kinds: { readiness: false } },
			new Date("2026-12-16T12:00:00.000Z"),
		);
		await h.push.flushPendingPushes("u1");
		expect(h.sent).toHaveLength(0);
		expect(h.checkinRepo.getById("u1", "stale")?.pushError).toBe("stale");
		expect(h.checkinRepo.getById("u1", "read")?.pushError).toBe("read");
		expect(h.checkinRepo.getById("u1", "dismissed")?.pushError).toBe(
			"dismissed",
		);
		expect(h.checkinRepo.getById("u1", "kind")?.pushError).toBe(
			"kind_disabled",
		);

		const noTopic = setup({ topic: "" });
		noTopic.add("a");
		await noTopic.push.flushPendingPushes("u1");
		expect(noTopic.checkinRepo.getById("u1", "a")?.pushError).toBe("no_topic");

		const disabled = setup();
		disabled.add("a");
		disabled.settingsRepo.update(
			"u1",
			{ push: false },
			new Date("2026-12-16T12:00:00.000Z"),
		);
		await disabled.push.flushPendingPushes("u1");
		expect(disabled.checkinRepo.getById("u1", "a")?.pushError).toBe(
			"push_disabled",
		);
	});

	it("sends a single push with a click deep link and a generic readiness body", async () => {
		const h = setup();
		h.add("ready", {
			kind: "readiness",
			title: "Readiness · Threshold",
			body: "Sleep was 5h 10m and RHR is high. Cut it to two reps.",
			subject: { type: "date", date: "2026-12-16" },
		});
		await h.push.flushPendingPushes("u1");
		expect(h.sent).toHaveLength(1);
		const message = h.sent[0]?.message;
		if (!message) throw new Error("expected a push");
		expect(message.title).toBe("Readiness · Threshold");
		expect(message.body).toContain("Today's readiness check-in is ready");
		expect(message.body).not.toContain("5h 10m");
		expect(message.tags).toBe("sleep,heart");
		expect(message.clickUrl).toBe("https://app.test/inbox?checkin=ready");
		expect(h.checkinRepo.getById("u1", "ready")?.pushStatus).toBe("sent");
	});

	it("bundles multiple eligible check-ins into one digest", async () => {
		const h = setup();
		h.add("a", {
			title: "Ride debrief · Threshold",
			createdAt: "2026-12-16T10:00:00.000Z",
		});
		h.add("b", {
			title: "Missed session · Endurance",
			subject: { type: "date", date: "2026-12-15" },
			createdAt: "2026-12-16T11:00:00.000Z",
		});
		await h.push.flushPendingPushes("u1");
		expect(h.sent).toHaveLength(1);
		const message = h.sent[0]?.message;
		if (!message) throw new Error("expected a push");
		expect(message.title).toBe("2 coach updates");
		expect(message.body).toContain("- Ride debrief · Threshold");
		expect(message.body).toContain("- Missed session · Endurance");
		expect(message.clickUrl).toBe("https://app.test/inbox");
		expect(h.checkinRepo.getById("u1", "a")?.pushStatus).toBe("sent");
		expect(h.checkinRepo.getById("u1", "b")?.pushStatus).toBe("sent");
	});

	it("applies the daily cap oldest first and skips extras", async () => {
		const h = setup();
		h.settingsRepo.update(
			"u1",
			{ maxPushesPerDay: 1 },
			new Date("2026-12-16T12:00:00.000Z"),
		);
		h.add("older", { createdAt: "2026-12-16T10:00:00.000Z" });
		h.add("newer", { createdAt: "2026-12-16T11:00:00.000Z" });
		await h.push.flushPendingPushes("u1");
		expect(h.sent).toHaveLength(1);
		expect(h.sent[0]?.message.title).toBe("Title older");
		expect(h.checkinRepo.getById("u1", "older")?.pushStatus).toBe("sent");
		expect(h.checkinRepo.getById("u1", "newer")?.pushStatus).toBe("skipped");
		expect(h.checkinRepo.getById("u1", "newer")?.pushError).toBe("daily_cap");

		h.add("later", { createdAt: "2026-12-16T11:30:00.000Z" });
		await h.push.flushPendingPushes("u1");
		expect(h.sent).toHaveLength(1);
		expect(h.checkinRepo.getById("u1", "later")?.pushStatus).toBe("skipped");
	});

	it("serializes concurrent flushes so only one send happens", async () => {
		const h = setup();
		h.add("a");
		let release: () => void = () => {};
		let sends = 0;
		h.setSendImpl(async () => {
			sends++;
			await new Promise<void>((resolve) => {
				release = resolve;
			});
		});
		const first = h.push.flushPendingPushes("u1");
		const second = h.push.flushPendingPushes("u1");
		expect(second).toBe(first);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(sends).toBe(1);
		release();
		await first;
		expect(h.checkinRepo.getById("u1", "a")?.pushStatus).toBe("sent");
	});

	it("reruns a flush requested while a send is in flight", async () => {
		const h = setup();
		h.add("a");
		let releaseFirst: () => void = () => {};
		let sends = 0;
		h.setSendImpl(async () => {
			sends++;
			if (sends === 1) {
				await new Promise<void>((resolve) => {
					releaseFirst = resolve;
				});
			}
		});
		const first = h.push.flushPendingPushes("u1");
		await new Promise((resolve) => setTimeout(resolve, 0));
		h.add("b", { createdAt: "2026-12-16T11:30:00.000Z" });
		const second = h.push.flushPendingPushes("u1");
		expect(second).toBe(first);
		releaseFirst();
		await first;
		expect(sends).toBe(2);
		expect(h.checkinRepo.getById("u1", "a")?.pushStatus).toBe("sent");
		expect(h.checkinRepo.getById("u1", "b")?.pushStatus).toBe("sent");
	});

	it("marks transport failures as error and recovers interrupted sends", async () => {
		const h = setup();
		h.add("a");
		h.setSendImpl(async () => {
			throw new Error("ntfy down");
		});
		await h.push.flushPendingPushes("u1");
		expect(h.checkinRepo.getById("u1", "a")?.pushStatus).toBe("error");
		expect(h.checkinRepo.getById("u1", "a")?.pushError).toContain("ntfy down");

		h.add("b");
		h.checkinRepo.claimPendingPush("u1", ["b"]);
		expect(h.push.recoverSendingPushes()).toBe(1);
		expect(h.checkinRepo.getById("u1", "b")?.pushStatus).toBe("error");
	});

	it("opens the iOS app when the athlete chose it", async () => {
		// The app's links do not need the address of the web app.
		const h = setup({ baseUrl: null });
		h.settingsRepo.update("u1", { pushOpens: "app", maxPushesPerDay: 5 });
		h.add("a");
		await h.push.flushPendingPushes("u1");
		h.add("b");
		h.add("c");
		await h.push.flushPendingPushes("u1");
		expect(h.sent.map((push) => push.message.clickUrl)).toEqual([
			"fitanalyzer://checkin/a",
			"fitanalyzer://inbox",
		]);
	});

	it("omits the click header when APP_BASE_URL is absent", async () => {
		const h = setup({ baseUrl: null });
		h.add("a");
		await h.push.flushPendingPushes("u1");
		expect(h.sent[0]?.message.clickUrl).toBeUndefined();
	});
});
