import type { SettingsDomainId } from "./integrationsStatus";

type OpenSections = readonly SettingsDomainId[];

/** Expand or collapse a row; other rows stay as they are. */
export function toggleSection(
	open: OpenSections,
	id: SettingsDomainId,
): SettingsDomainId[] {
	return open.includes(id) ? open.filter((o) => o !== id) : [...open, id];
}

/**
 * Show `id` in the pane instead of the current section. Sections opened as rows
 * earlier stay open, so their drafts are still there on a narrow screen.
 */
export function selectSection(
	open: OpenSections,
	id: SettingsDomainId,
): SettingsDomainId[] {
	if (open.at(-1) === id) return [...open];
	return [...open.slice(0, -1).filter((o) => o !== id), id];
}
