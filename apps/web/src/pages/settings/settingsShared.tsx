import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { AnimatedButton } from "../../components/AnimatedButton";

export interface SettingsNotification {
	type: "success" | "error";
	message: string;
	/** Keep it until the next action instead of dismissing it after 5 seconds. */
	sticky?: boolean;
}

const NOTIFICATION_DISMISS_MS = 5000;

/** A success/error notification that dismisses itself after 5s. */
export function useAutoNotification() {
	const [notification, setNotification] = useState<SettingsNotification | null>(
		null,
	);

	useEffect(() => {
		if (!notification || notification.sticky) return;
		const id = setTimeout(() => setNotification(null), NOTIFICATION_DISMISS_MS);
		return () => clearTimeout(id);
	}, [notification]);

	return [notification, setNotification] as const;
}

/**
 * Runs a card's server actions: tracks which one is in flight and reports its
 * outcome. An action resolves to its success message (or a full notification),
 * and to nothing when there is nothing to say.
 */
export function useSettingsAction() {
	const [notification, setNotification] = useAutoNotification();
	const [running, setRunning] = useState<string[]>([]);

	const run = useCallback(
		async (
			name: string,
			action: () => Promise<SettingsNotification | string | undefined>,
		) => {
			setRunning((names) => [...names, name]);
			setNotification(null);
			try {
				const result = await action();
				if (result) {
					setNotification(
						typeof result === "string"
							? { type: "success", message: result }
							: result,
					);
				}
			} catch (err) {
				setNotification({
					type: "error",
					message:
						err instanceof Error && err.message
							? err.message
							: "Request failed",
				});
			} finally {
				setRunning((names) => names.filter((n) => n !== name));
			}
		},
		[setNotification],
	);

	return {
		notification,
		run,
		isRunning: (name: string) => running.includes(name),
		busy: running.length > 0,
	};
}

/** Inline success/error banner shared by every card. */
export function SettingsBanner({
	notification,
}: {
	notification: SettingsNotification | null;
}) {
	if (!notification) return null;
	return (
		<output
			className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium ${
				notification.type === "success"
					? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-400"
					: "bg-red-500/10 border border-red-500/20 text-red-400"
			}`}
		>
			{notification.type === "success" ? (
				<CheckCircle2 className="w-4 h-4 shrink-0" />
			) : (
				<AlertCircle className="w-4 h-4 shrink-0" />
			)}
			{notification.message}
		</output>
	);
}

/**
 * The controls of one settings domain. The page layout supplies the title and
 * container; this adds the outcome banner and the loading state.
 */
export function SettingsSection({
	loading,
	error,
	notification = null,
	children,
}: {
	loading?: boolean;
	/** Why the section has nothing to show; replaces the controls. */
	error?: string | null;
	notification?: SettingsNotification | null;
	children?: React.ReactNode;
}) {
	return (
		<div className="flex flex-col gap-4">
			<SettingsBanner notification={notification} />
			{error ? (
				<SettingsBanner notification={{ type: "error", message: error }} />
			) : loading ? (
				<output className="flex items-center gap-2 text-sm text-[#9ca1ab]">
					<Loader2 className="w-4 h-4 text-[#6aa6ff] animate-spin" />
					Loading…
				</output>
			) : (
				children
			)}
		</div>
	);
}

export function SaveButton({
	onClick,
	saving,
	disabled,
	className = "",
	children = "Save",
}: {
	onClick: () => void;
	saving: boolean;
	disabled?: boolean;
	className?: string;
	children?: React.ReactNode;
}) {
	return (
		<AnimatedButton
			onClick={onClick}
			disabled={disabled || saving}
			className={`flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
		>
			{saving ? (
				<>
					<Loader2 className="w-4 h-4 animate-spin" />
					Saving…
				</>
			) : (
				children
			)}
		</AnimatedButton>
	);
}

export function Switch({
	checked,
	onChange,
	labelledBy,
	disabled,
}: {
	checked: boolean;
	onChange: (checked: boolean) => void;
	labelledBy: string;
	disabled?: boolean;
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-labelledby={labelledBy}
			disabled={disabled}
			onClick={() => onChange(!checked)}
			className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${
				checked ? "bg-emerald-500/70" : "bg-[#272a31]"
			}`}
		>
			<span
				className={`inline-block h-4 w-4 rounded-full bg-white transition-transform duration-200 ${
					checked ? "translate-x-6" : "translate-x-1"
				}`}
			/>
		</button>
	);
}
