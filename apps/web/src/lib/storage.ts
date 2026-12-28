const HISTORY_VARIANT_KEY = "fit-analyzer:historyVariant";

// --- Activity history layout ---

export function saveHistoryVariant(variant: string): void {
	try {
		localStorage.setItem(HISTORY_VARIANT_KEY, variant);
	} catch {
		// ignore
	}
}

export function loadHistoryVariant(): string | null {
	try {
		return localStorage.getItem(HISTORY_VARIANT_KEY);
	} catch {
		return null;
	}
}
