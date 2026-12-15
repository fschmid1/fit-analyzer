import { useCallback, useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
	AlertCircle,
	BookOpen,
	CheckCircle2,
	Loader2,
	Pencil,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import type {
	PlanRefreshLogEntry,
	TrainingNote,
	TrainingNoteType,
} from "@fit-analyzer/shared";
import {
	createTrainingNote,
	deleteTrainingNote,
	fetchRefreshLog,
	fetchTrainingNotes,
	updateTrainingNote,
} from "../lib/api";
import { AnimatedButton } from "./AnimatedButton";
import { ToolCallCard } from "./trainer/ToolCallCard";
import { mdComponents } from "./trainer/markdownComponents";

function formatDay(date: string): string {
	return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		year: "numeric",
	});
}

const SECTION_META: Record<
	TrainingNoteType,
	{ title: string; blurb: string; icon: typeof BookOpen }
> = {
	constraint: {
		title: "Constraints",
		blurb: "Time limits, injuries and availability the coach must respect.",
		icon: AlertCircle,
	},
	feedback: {
		title: "Feedback",
		blurb: "What has worked, what has not, and what the athlete prefers.",
		icon: CheckCircle2,
	},
	narrative: {
		title: "Narrative",
		blurb: "The coach's weekly record of how training is going.",
		icon: BookOpen,
	},
};

function NoteCard({
	note,
	onDelete,
	onEdited,
}: {
	note: TrainingNote;
	onDelete: (id: string) => Promise<void>;
	onEdited: (note: TrainingNote) => void;
}) {
	const [editing, setEditing] = useState(false);
	const [text, setText] = useState(note.text);
	const [untilDate, setUntilDate] = useState(note.untilDate ?? "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const canEdit = note.type !== "narrative";

	const startEdit = () => {
		setText(note.text);
		setUntilDate(note.untilDate ?? "");
		setError(null);
		setEditing(true);
	};

	const save = async () => {
		if (!text.trim()) {
			setError("Text is required");
			return;
		}
		setSaving(true);
		setError(null);
		try {
			const updated = await updateTrainingNote(note.id, {
				text: text.trim(),
				untilDate: untilDate || null,
			});
			onEdited(updated);
			setEditing(false);
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Failed to save Training note",
			);
		} finally {
			setSaving(false);
		}
	};

	if (editing) {
		return (
			<li className="rounded-xl border border-[rgba(139,92,246,0.2)] bg-[#1a1533]/60 p-3">
				<textarea
					value={text}
					onChange={(e) => setText(e.target.value)}
					rows={3}
					className="w-full resize-y rounded-lg border border-[rgba(139,92,246,0.2)] bg-[#0f0b1a] px-3 py-2 text-sm text-[#f1f5f9] outline-none focus:border-[#8b5cf6]/50"
				/>
				<div className="mt-2 flex flex-wrap items-center gap-2">
					<label className="flex items-center gap-1.5 text-[11px] text-[#94a3b8]">
						Until (optional)
						<input
							type="date"
							value={untilDate}
							onChange={(e) => setUntilDate(e.target.value)}
							className="rounded-md border border-[rgba(139,92,246,0.2)] bg-[#0f0b1a] px-2 py-1 text-xs text-[#e2d9f3] outline-none focus:border-[#8b5cf6]/50"
						/>
					</label>
					<div className="ml-auto flex items-center gap-1.5">
						<button
							type="button"
							onClick={() => setEditing(false)}
							disabled={saving}
							className="rounded-lg border border-[rgba(139,92,246,0.15)] px-2.5 py-1.5 text-xs text-[#94a3b8] hover:text-[#e2d9f3] cursor-pointer disabled:opacity-50"
						>
							Cancel
						</button>
						<button
							type="button"
							onClick={() => void save()}
							disabled={saving}
							className="flex items-center gap-1.5 rounded-lg border border-[#8b5cf6]/30 bg-[#8b5cf6]/20 px-2.5 py-1.5 text-xs font-medium text-[#c4b5fd] hover:bg-[#8b5cf6]/30 cursor-pointer disabled:opacity-50"
						>
							{saving && <Loader2 className="h-3 w-3 animate-spin" />}
							Save
						</button>
					</div>
				</div>
				{error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
			</li>
		);
	}

	return (
		<li className="rounded-xl border border-[rgba(139,92,246,0.12)] bg-[#1a1533]/40 p-3">
			<div className="flex items-start gap-2">
				<p className="min-w-0 flex-1 whitespace-pre-wrap text-sm text-[#e2d9f3]">
					{note.text}
				</p>
				<div className="flex shrink-0 items-center gap-1">
					{canEdit && (
						<button
							type="button"
							onClick={startEdit}
							title="Edit Training note"
							aria-label="Edit Training note"
							className="flex h-7 w-7 items-center justify-center rounded-lg text-[#7c6fa0] hover:bg-[#241e3d] hover:text-[#c4b5fd] cursor-pointer"
						>
							<Pencil className="h-3.5 w-3.5" />
						</button>
					)}
					<button
						type="button"
						onClick={() => void onDelete(note.id)}
						title="Delete Training note"
						aria-label="Delete Training note"
						className="flex h-7 w-7 items-center justify-center rounded-lg text-[#7c6fa0] hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
					>
						<Trash2 className="h-3.5 w-3.5" />
					</button>
				</div>
			</div>
			<div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-[#7c6fa0]">
				<span>Written {formatDay(note.writtenDate)}</span>
				{note.untilDate && <span>· until {formatDay(note.untilDate)}</span>}
				{note.author === "athlete" && (
					<span className="rounded-full border border-[#8b5cf6]/30 bg-[#8b5cf6]/15 px-2 py-0.5 text-[10px] font-medium text-[#c4b5fd]">
						You
					</span>
				)}
			</div>
		</li>
	);
}

function RefreshLogEntryCard({ entry }: { entry: PlanRefreshLogEntry }) {
	return (
		<li className="rounded-xl border border-[rgba(139,92,246,0.12)] bg-[#1a1533]/40 p-3">
			<header className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
				<h4 className="text-sm font-semibold text-[#f1f5f9]">
					Week {entry.weekKey}
				</h4>
				<span className="text-[10px] text-[#7c6fa0]">
					{entry.weekStart ? `Week of ${formatDay(entry.weekStart)}` : ""}
				</span>
			</header>
			<div className="text-sm leading-relaxed text-[#c4b5fd]">
				<ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
					{entry.summary}
				</ReactMarkdown>
			</div>
			{entry.toolCalls.length > 0 && (
				<div className="mt-2 flex flex-col gap-1.5">
					{entry.toolCalls.map((tc) => (
						<ToolCallCard key={tc.id} toolCall={tc} />
					))}
				</div>
			)}
		</li>
	);
}

export function TrainingStatePanel() {
	const [notes, setNotes] = useState<TrainingNote[]>([]);
	const [entries, setEntries] = useState<PlanRefreshLogEntry[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	const [newType, setNewType] = useState<"constraint" | "feedback">("feedback");
	const [newText, setNewText] = useState("");
	const [newUntil, setNewUntil] = useState("");
	const [adding, setAdding] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		Promise.all([fetchTrainingNotes(), fetchRefreshLog()])
			.then(([loadedNotes, loadedEntries]) => {
				if (cancelled) return;
				setNotes(loadedNotes);
				setEntries(loadedEntries);
			})
			.catch((err) => {
				if (cancelled) return;
				setError(
					err instanceof Error ? err.message : "Failed to load Training state",
				);
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const grouped = useMemo(
		() => ({
			constraint: notes.filter((n) => n.type === "constraint"),
			feedback: notes.filter((n) => n.type === "feedback"),
			narrative: notes.filter((n) => n.type === "narrative"),
		}),
		[notes],
	);

	const handleDelete = useCallback(async (id: string) => {
		try {
			await deleteTrainingNote(id);
			setNotes((prev) => prev.filter((n) => n.id !== id));
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Failed to delete Training note",
			);
		}
	}, []);

	const handleEdited = useCallback((updated: TrainingNote) => {
		setNotes((prev) =>
			prev.map((note) => (note.id === updated.id ? updated : note)),
		);
	}, []);

	const handleAdd = useCallback(async () => {
		if (!newText.trim()) {
			setFormError("Write a constraint or feedback first");
			return;
		}
		setAdding(true);
		setFormError(null);
		try {
			const note = await createTrainingNote({
				type: newType,
				text: newText.trim(),
				untilDate: newUntil || null,
			});
			setNotes((prev) => [note, ...prev]);
			setNewText("");
			setNewUntil("");
		} catch (err) {
			setFormError(
				err instanceof Error ? err.message : "Failed to add Training note",
			);
		} finally {
			setAdding(false);
		}
	}, [newType, newText, newUntil]);

	if (loading) {
		return (
			<section className="rounded-2xl border border-[rgba(139,92,246,0.15)] bg-[#160f2b]/80 p-4 sm:p-5">
				<div className="flex items-center gap-2 text-sm text-[#94a3b8]">
					<Loader2 className="h-4 w-4 animate-spin text-[#8b5cf6]" />
					Loading Training state…
				</div>
			</section>
		);
	}

	return (
		<section className="flex flex-col gap-4">
			{error && (
				<div className="flex items-center gap-3 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm font-medium text-red-400">
					<AlertCircle className="h-4 w-4 shrink-0" />
					{error}
				</div>
			)}

			<div className="rounded-2xl border border-[rgba(139,92,246,0.15)] bg-[#160f2b]/80 p-4 sm:p-5">
				<h3 className="text-lg font-semibold text-[#f1f5f9]">Training state</h3>
				<p className="mt-0.5 text-sm text-[#94a3b8]">
					What the coach carries between conversations. Deleting a chat thread
					does not delete any of this.
				</p>

				<div className="mt-4 rounded-xl border border-[rgba(139,92,246,0.12)] bg-[#1a1533]/40 p-3">
					<p className="mb-2 text-xs font-medium text-[#c4b5fd]">
						Add a constraint or feedback
					</p>
					<div className="flex flex-col gap-2">
						<textarea
							value={newText}
							onChange={(e) => setNewText(e.target.value)}
							rows={2}
							placeholder="e.g. No hard intervals on Fridays, or: longer warmups work better"
							className="w-full resize-y rounded-lg border border-[rgba(139,92,246,0.2)] bg-[#0f0b1a] px-3 py-2 text-sm text-[#f1f5f9] placeholder-[#4a4468] outline-none focus:border-[#8b5cf6]/50"
						/>
						<div className="flex flex-wrap items-center gap-2">
							<select
								value={newType}
								onChange={(e) =>
									setNewType(e.target.value as "constraint" | "feedback")
								}
								className="rounded-lg border border-[rgba(139,92,246,0.2)] bg-[#0f0b1a] px-2.5 py-1.5 text-xs text-[#e2d9f3] outline-none focus:border-[#8b5cf6]/50"
							>
								<option value="feedback">Feedback</option>
								<option value="constraint">Constraint</option>
							</select>
							<label className="flex items-center gap-1.5 text-[11px] text-[#94a3b8]">
								Until (optional)
								<input
									type="date"
									value={newUntil}
									onChange={(e) => setNewUntil(e.target.value)}
									className="rounded-md border border-[rgba(139,92,246,0.2)] bg-[#0f0b1a] px-2 py-1 text-xs text-[#e2d9f3] outline-none focus:border-[#8b5cf6]/50"
								/>
							</label>
							<AnimatedButton
								onClick={() => void handleAdd()}
								disabled={adding}
								className="ml-auto flex items-center gap-1.5 rounded-lg border border-[#8b5cf6]/30 bg-[#8b5cf6]/20 px-3 py-1.5 text-xs font-medium text-[#c4b5fd] transition-colors hover:bg-[#8b5cf6]/30 cursor-pointer disabled:opacity-50"
							>
								{adding ? (
									<Loader2 className="h-3.5 w-3.5 animate-spin" />
								) : (
									<Plus className="h-3.5 w-3.5" />
								)}
								Add Training note
							</AnimatedButton>
						</div>
						{formError && <p className="text-xs text-rose-400">{formError}</p>}
					</div>
				</div>

				<div className="mt-4 grid gap-4 lg:grid-cols-2">
					{(["constraint", "feedback", "narrative"] as const).map((type) => {
						const meta = SECTION_META[type];
						const Icon = meta.icon;
						const items = grouped[type];
						return (
							<div
								key={type}
								className={type === "narrative" ? "lg:col-span-2" : ""}
							>
								<header className="mb-2 flex items-center gap-2">
									<Icon className="h-4 w-4 text-[#8b5cf6]" />
									<div>
										<h4 className="text-sm font-semibold text-[#f1f5f9]">
											{meta.title}
										</h4>
										<p className="text-[11px] text-[#7c6fa0]">{meta.blurb}</p>
									</div>
								</header>
								{items.length === 0 ? (
									<p className="rounded-xl border border-dashed border-[rgba(139,92,246,0.15)] px-3 py-4 text-xs text-[#7c6fa0]">
										No {meta.title.toLowerCase()} yet.
									</p>
								) : (
									<ul className="flex flex-col gap-2">
										{items.map((note) => (
											<NoteCard
												key={note.id}
												note={note}
												onDelete={handleDelete}
												onEdited={handleEdited}
											/>
										))}
									</ul>
								)}
							</div>
						);
					})}
				</div>
			</div>

			<div className="rounded-2xl border border-[rgba(139,92,246,0.15)] bg-[#160f2b]/80 p-4 sm:p-5">
				<h3 className="text-lg font-semibold text-[#f1f5f9]">Refresh log</h3>
				<p className="mt-0.5 text-sm text-[#94a3b8]">
					Past Plan refreshes, one entry per Plan week.
				</p>
				{entries.length === 0 ? (
					<p className="mt-3 rounded-xl border border-dashed border-[rgba(139,92,246,0.15)] px-3 py-4 text-xs text-[#7c6fa0]">
						No Plan refreshes yet.
					</p>
				) : (
					<ul className="mt-3 flex flex-col gap-2">
						{entries.map((entry) => (
							<RefreshLogEntryCard key={entry.id} entry={entry} />
						))}
					</ul>
				)}
			</div>
		</section>
	);
}
