import { describe, expect, it } from "bun:test";
import {
	DEFAULT_COACH_MODEL,
	resolveCoachModel,
} from "./coachModelResolution.js";

function lookupReturning(ids: string[]) {
	let calls = 0;
	const lookup = async () => {
		calls++;
		return ids.map((id) => ({ id }));
	};
	return { lookup, calls: () => calls };
}

describe("resolveCoachModel", () => {
	it("keeps a statically listed model without asking the provider", async () => {
		const { lookup, calls } = lookupReturning([]);
		expect(await resolveCoachModel("z-ai/glm-5.2", lookup)).toBe(
			"z-ai/glm-5.2",
		);
		expect(calls()).toBe(0);
	});

	it("keeps a dynamic Ollama model that is not in the static list", async () => {
		// glm-5.2 is exposed dynamically by Ollama Cloud but is not curated in
		// AVAILABLE_MODELS. A cold cache must not swap it for the default model.
		const { lookup } = lookupReturning(["glm-5.2", "kimi-k3"]);
		expect(await resolveCoachModel("glm-5.2", lookup)).toBe("glm-5.2");
	});

	it("trims the stored id before resolving it", async () => {
		const { lookup } = lookupReturning(["glm-5.2"]);
		expect(await resolveCoachModel("  glm-5.2  ", lookup)).toBe("glm-5.2");
	});

	it("falls back to the default for an unknown model", async () => {
		const { lookup } = lookupReturning(["glm-5.2"]);
		expect(await resolveCoachModel("not-a-model", lookup)).toBe(
			DEFAULT_COACH_MODEL,
		);
	});

	it("falls back to the default when the provider list is empty", async () => {
		const { lookup } = lookupReturning([]);
		expect(await resolveCoachModel("glm-5.2", lookup)).toBe(
			DEFAULT_COACH_MODEL,
		);
	});

	it("falls back to the default when nothing is stored", async () => {
		const { lookup, calls } = lookupReturning([]);
		expect(await resolveCoachModel(null, lookup)).toBe(DEFAULT_COACH_MODEL);
		expect(await resolveCoachModel("   ", lookup)).toBe(DEFAULT_COACH_MODEL);
		expect(calls()).toBe(0);
	});
});
