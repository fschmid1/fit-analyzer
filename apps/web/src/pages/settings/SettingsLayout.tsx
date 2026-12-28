import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useMediaQuery } from "../../lib/useMediaQuery";
import { SETTINGS_DOMAINS, SETTINGS_GROUPS } from "./domains";
import type { LedState, SettingsDomainId } from "./integrationsStatus";
import { useDomainLeds } from "./integrationsStatus";
import { selectSection, toggleSection } from "./openSections";
import { SettingsPaneHeader, SettingsRail } from "./SettingsRail";

function StatusChip({ state }: { state: LedState }) {
	const cls =
		state === "ok"
			? "text-emerald-300 bg-emerald-500/10 border-emerald-500/25"
			: state === "attention"
				? "text-amber-300 bg-amber-500/10 border-amber-500/20"
				: state === "off"
					? "text-[#9ca1ab] bg-white/0 border-[rgba(255,255,255,0.12)]"
					: "text-[#484c55] border-[rgba(255,255,255,0.10)]";
	const label =
		state === "ok"
			? "Connected"
			: state === "attention"
				? "Action needed"
				: state === "off"
					? "Off"
					: "—";
	return (
		<span
			className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium shrink-0 ${cls}`}
		>
			<span
				aria-hidden="true"
				className={`w-1.5 h-1.5 rounded-full ${
					state === "ok"
						? "bg-emerald-400"
						: state === "attention"
							? "bg-amber-400"
							: "bg-current opacity-60"
				}`}
			/>
			{label}
		</span>
	);
}

/**
 * Wide screens get a rail and one section at a time, narrow ones a list of
 * rows that expand in place. Both are one tree in which every open section
 * keeps its position, so crossing the breakpoint (rotating a tablet, resizing
 * the window) never discards a draft or a key that is shown only once.
 */
export function SettingsLayout({
	initialDomain,
	renderDomain,
}: {
	/** The domain that is open at first. */
	initialDomain: SettingsDomainId;
	renderDomain: (id: SettingsDomainId) => React.ReactNode;
}) {
	const isWide = useMediaQuery("(min-width: 80rem)");
	/** Mounted sections, most recently opened last; that one fills the pane. */
	const [open, setOpen] = useState<SettingsDomainId[]>([initialDomain]);
	const leds = useDomainLeds();
	const active = open.at(-1) ?? initialDomain;

	// The rows can all be closed; the pane always shows one section.
	if (isWide && open.length === 0) setOpen([initialDomain]);

	return (
		<div className={isWide ? "flex flex-row gap-4 items-start" : undefined}>
			{isWide && (
				<SettingsRail
					active={active}
					onSelect={(id) => setOpen(selectSection(open, id))}
				/>
			)}
			<div
				className={
					isWide
						? "flex-1 min-w-0 rounded-2xl border border-[rgba(255,255,255,0.10)] bg-[#1a1b20]/80 p-5"
						: "flex flex-col gap-8 max-w-3xl"
				}
			>
				{isWide && <SettingsPaneHeader active={active} />}
				{SETTINGS_GROUPS.map((group) => {
					const domains = SETTINGS_DOMAINS.filter((d) => d.group === group);
					return (
						<section
							key={group}
							aria-label={group}
							hidden={isWide && !domains.some((d) => d.id === active)}
						>
							{!isWide && (
								<div className="flex items-center gap-3 mb-1">
									<h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#8a8f99]">
										{group}
									</h3>
									<span
										aria-hidden="true"
										className="flex-1 h-px bg-[rgba(106,166,255,0.12)]"
									/>
								</div>
							)}
							<ul
								className={
									isWide
										? undefined
										: "divide-y divide-[rgba(255,255,255,0.06)]"
								}
							>
								{domains.map((d) => {
									const isOpen = open.includes(d.id);
									return (
										<li key={d.id} hidden={isWide && d.id !== active}>
											{!isWide && (
												<button
													type="button"
													aria-expanded={isOpen}
													onClick={() => setOpen(toggleSection(open, d.id))}
													className="w-full flex items-center gap-4 py-3.5 text-left group cursor-pointer"
												>
													<span className="min-w-0 flex-1">
														<span className="block text-sm font-medium text-[#f3f4f6] group-hover:text-[#e8eaee]">
															{d.name}
														</span>
														<span className="block text-xs text-[#6f747e] mt-0.5">
															{d.blurb}
														</span>
													</span>
													{group === "Integrations" ? (
														<StatusChip state={leds[d.id]} />
													) : null}
													<ChevronDown
														aria-hidden="true"
														className={`w-4 h-4 text-[#8a8f99] shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`}
													/>
												</button>
											)}
											{isOpen && (
												<div className={isWide ? undefined : "pb-4 pr-2"}>
													{renderDomain(d.id)}
												</div>
											)}
										</li>
									);
								})}
							</ul>
						</section>
					);
				})}
			</div>
		</div>
	);
}
