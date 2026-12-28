import { useCallback, useState } from "react";

/**
 * An editable copy of a saved value. Until the athlete edits it, the field
 * follows `saved`; an unsaved edit survives any change to `saved`.
 */
export function useDraft<T>(saved: T) {
	const [edit, setEdit] = useState<{ value: T } | null>(null);
	const set = useCallback((value: T) => setEdit({ value }), []);
	/** Drop the edit once `submitted` is stored, unless it changed meanwhile. */
	const settle = useCallback(
		(submitted: T) =>
			setEdit((current) => (current?.value === submitted ? null : current)),
		[],
	);
	return { value: edit ? edit.value : saved, set, settle };
}
