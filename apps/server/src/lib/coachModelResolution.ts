import { AVAILABLE_MODELS } from "@fit-analyzer/shared";

/**
 * The coach model a user gets before they choose one. It lives in the static
 * list so its provider is known without a network call.
 */
export const DEFAULT_COACH_MODEL = "moonshotai/kimi-k2.6";

export type OllamaModelLookup = () => Promise<ReadonlyArray<{ id: string }>>;

/**
 * Decide which model id a saved coach-model preference resolves to.
 *
 * Static models are known synchronously. Anything else may be an Ollama Cloud
 * model the account exposes dynamically, so ask the lookup — which fetches when
 * the cache is cold — instead of reading the cache synchronously. A cold cache
 * would otherwise discard a valid choice and silently swap in the default
 * model (and its provider) on the first run after a restart.
 */
export async function resolveCoachModel(
	value: string | null | undefined,
	loadOllamaModels: OllamaModelLookup,
): Promise<string> {
	if (!value) return DEFAULT_COACH_MODEL;
	const id = value.trim();
	if (!id) return DEFAULT_COACH_MODEL;
	if (AVAILABLE_MODELS.some((m) => m.id === id)) return id;
	const ollamaModels = await loadOllamaModels();
	if (ollamaModels.some((m) => m.id === id)) return id;
	return DEFAULT_COACH_MODEL;
}
