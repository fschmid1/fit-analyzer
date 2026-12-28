import { useId, useLayoutEffect, useRef } from "react";

interface ConfirmDialogProps {
	message: string;
	confirmLabel?: string;
	onConfirm: () => void;
	/** Also called for Escape. */
	onCancel: () => void;
}

/**
 * Modal yes/no question; render it only while the question is open. The native
 * dialog supplies the focus trap, Escape and the return of focus on close.
 */
export function ConfirmDialog({
	message,
	confirmLabel = "Delete",
	onConfirm,
	onCancel,
}: ConfirmDialogProps) {
	const messageId = useId();
	const dialogRef = useRef<HTMLDialogElement>(null);

	// A layout effect closes the dialog while it is still in the document,
	// which is what hands focus back to the opener.
	useLayoutEffect(() => {
		const dialog = dialogRef.current;
		dialog?.showModal();
		return () => dialog?.close();
	}, []);

	return (
		<dialog
			ref={dialogRef}
			aria-labelledby={messageId}
			onCancel={(event) => {
				event.preventDefault();
				onCancel();
			}}
			className="m-auto w-72 rounded-lg bg-[#1c1e23] border border-[rgba(255,255,255,0.12)] shadow-xl shadow-black/40 p-4 backdrop:bg-black/60"
		>
			<p id={messageId} className="text-sm text-[#b6d2ff] mb-4">
				{message}
			</p>
			<div className="flex justify-end gap-2">
				<button
					type="button"
					onClick={onCancel}
					className="px-3 py-1.5 text-xs text-[#9ca1ab] hover:text-[#b6d2ff] rounded-lg hover:bg-[#272a31] transition-colors cursor-pointer"
				>
					Cancel
				</button>
				<button
					type="button"
					onClick={onConfirm}
					className="px-3 py-1.5 text-xs text-rose-400 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 rounded-lg transition-colors cursor-pointer"
				>
					{confirmLabel}
				</button>
			</div>
		</dialog>
	);
}
