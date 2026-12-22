import { useId, type ReactNode } from "react";

interface SettingsToggleProps {
	label: string;
	description?: ReactNode;
	checked: boolean;
	onChange: (next: boolean) => void;
	disabled?: boolean;
}

/** Accessible labelled row with a switch, shared by settings cards. */
export function SettingsToggle({
	label,
	description,
	checked,
	onChange,
	disabled,
}: SettingsToggleProps) {
	const labelId = useId();
	return (
		<div className="flex items-center justify-between gap-4 rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#101114]/70 px-4 py-3">
			<div id={labelId}>
				<p className="text-sm font-medium text-[#f3f4f6]">{label}</p>
				{description && (
					<p className="mt-0.5 text-xs text-[#9ca1ab]">{description}</p>
				)}
			</div>
			<button
				type="button"
				role="switch"
				aria-checked={checked}
				aria-labelledby={labelId}
				disabled={disabled}
				onClick={() => onChange(!checked)}
				className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 ${
					disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
				} ${checked ? "bg-emerald-500/70" : "bg-[#272a31]"}`}
			>
				<span
					className={`inline-block h-4 w-4 rounded-full bg-white transition-transform duration-200 ${
						checked ? "translate-x-6" : "translate-x-1"
					}`}
				/>
			</button>
		</div>
	);
}
