import { Hono } from "hono";
import type {
	CreateTrainingNoteBody,
	UpdateTrainingNoteBody,
} from "@fit-analyzer/shared";
import { getUserId } from "../lib/getUserId.js";
import {
	trainingNotesRepo,
	type TrainingNotesRepo,
} from "../lib/trainingNotesRepo.js";
import { todayInTrainingTimezone } from "../lib/trainingToday.js";
import {
	planRefreshLogRepo,
	type PlanRefreshLogRepo,
} from "../lib/planRefreshLogRepo.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value: unknown): value is string {
	return (
		typeof value === "string" &&
		DATE_RE.test(value) &&
		!Number.isNaN(Date.parse(`${value}T00:00:00Z`))
	);
}

function parseUntilDate(
	raw: unknown,
): { ok: true; value: string | null | undefined } | { ok: false } {
	if (raw === undefined) return { ok: true, value: undefined };
	if (raw === null) return { ok: true, value: null };
	if (isValidDate(raw)) return { ok: true, value: raw };
	return { ok: false };
}

export interface TrainingStateRouteDeps {
	notesRepo?: TrainingNotesRepo;
	refreshLogRepo?: PlanRefreshLogRepo;
	todayForUser?: (userId: string) => string;
}

export function createTrainingStateRoutes(deps: TrainingStateRouteDeps = {}) {
	const notesRepo = deps.notesRepo ?? trainingNotesRepo;
	const refreshLogRepo = deps.refreshLogRepo ?? planRefreshLogRepo;
	const todayForUser = deps.todayForUser ?? todayInTrainingTimezone;
	const trainingState = new Hono();

	// GET /api/training-state/notes — every Training note for the athlete.
	trainingState.get("/notes", (c) => {
		let userId: string;
		try {
			userId = getUserId(c);
		} catch {
			return c.json({ error: "Unauthorized" }, 401);
		}
		return c.json({ notes: notesRepo.list(userId) });
	});

	// POST /api/training-state/notes — athlete hand-written constraint or feedback.
	trainingState.post("/notes", async (c) => {
		let userId: string;
		try {
			userId = getUserId(c);
		} catch {
			return c.json({ error: "Unauthorized" }, 401);
		}

		let body: CreateTrainingNoteBody | null;
		try {
			body = await c.req.json<CreateTrainingNoteBody>();
		} catch {
			body = null;
		}
		if (!body || typeof body !== "object") {
			return c.json({ error: "Invalid request body" }, 400);
		}
		if (body.type !== "constraint" && body.type !== "feedback") {
			return c.json(
				{
					error:
						"type must be 'constraint' or 'feedback' (narrative is written by the coach)",
				},
				400,
			);
		}
		if (typeof body.text !== "string" || !body.text.trim()) {
			return c.json({ error: "text is required" }, 400);
		}
		const untilDate = parseUntilDate(body.untilDate);
		if (!untilDate.ok) {
			return c.json({ error: "untilDate must be YYYY-MM-DD or null" }, 400);
		}

		const note = notesRepo.create(userId, {
			type: body.type,
			text: body.text,
			untilDate: untilDate.value ?? null,
			author: "athlete",
			writtenDate: todayForUser(userId),
		});
		return c.json({ note }, 201);
	});

	// PATCH /api/training-state/notes/:id — edit a constraint or feedback by hand.
	trainingState.patch("/notes/:id", async (c) => {
		let userId: string;
		try {
			userId = getUserId(c);
		} catch {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const { id } = c.req.param();
		const existing = notesRepo.getById(userId, id);
		if (!existing) return c.json({ error: "Training note not found" }, 404);
		if (existing.type === "narrative") {
			return c.json({ error: "Narrative notes are written by the coach" }, 400);
		}

		let body: UpdateTrainingNoteBody | null;
		try {
			body = await c.req.json<UpdateTrainingNoteBody>();
		} catch {
			body = null;
		}
		if (!body || typeof body !== "object") {
			return c.json({ error: "Invalid request body" }, 400);
		}
		if (body.text === undefined && body.untilDate === undefined) {
			return c.json({ error: "text or untilDate is required" }, 400);
		}
		if (
			body.text !== undefined &&
			(typeof body.text !== "string" || !body.text.trim())
		) {
			return c.json({ error: "text must be a non-empty string" }, 400);
		}
		const untilDate = parseUntilDate(body.untilDate);
		if (!untilDate.ok) {
			return c.json({ error: "untilDate must be YYYY-MM-DD or null" }, 400);
		}

		const note = notesRepo.update(userId, id, {
			text: body.text,
			untilDate: untilDate.value,
			// Hand-written notes are marked athlete-authored and the coach never
			// overwrites them.
			author: "athlete",
		});
		return c.json({ note });
	});

	// DELETE /api/training-state/notes/:id — the athlete can delete any note.
	trainingState.delete("/notes/:id", (c) => {
		let userId: string;
		try {
			userId = getUserId(c);
		} catch {
			return c.json({ error: "Unauthorized" }, 401);
		}
		const { id } = c.req.param();
		const deleted = notesRepo.delete(userId, id);
		if (!deleted) return c.json({ error: "Training note not found" }, 404);
		return c.json({ ok: true });
	});

	// GET /api/training-state/refresh-log — past Plan refreshes, one per Plan week.
	trainingState.get("/refresh-log", (c) => {
		let userId: string;
		try {
			userId = getUserId(c);
		} catch {
			return c.json({ error: "Unauthorized" }, 401);
		}
		return c.json({ entries: refreshLogRepo.list(userId) });
	});

	return trainingState;
}

const trainingState = createTrainingStateRoutes();

export { trainingState };
