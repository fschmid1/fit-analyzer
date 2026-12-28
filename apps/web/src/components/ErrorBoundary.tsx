import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { isChunkLoadError } from "../lib/chunkLoadError";

interface ErrorBoundaryProps {
	/** A change of this value (the route, the ride) clears a shown error. */
	resetKey?: string;
	children: ReactNode;
}

/**
 * Keeps a crash in one page or panel from blanking the app. A failed lazy
 * import cannot be retried in place: after a deploy the old file names are
 * gone, so the only way on is a reload.
 */
export class ErrorBoundary extends Component<
	ErrorBoundaryProps,
	{ error: Error | null }
> {
	state: { error: Error | null } = { error: null };

	static getDerivedStateFromError(error: unknown) {
		return { error: error instanceof Error ? error : new Error(String(error)) };
	}

	componentDidCatch(error: Error, info: ErrorInfo) {
		console.error("Render failed:", error, info.componentStack);
	}

	componentDidUpdate(previous: ErrorBoundaryProps) {
		if (this.state.error && previous.resetKey !== this.props.resetKey) {
			this.setState({ error: null });
		}
	}

	render() {
		const { error } = this.state;
		if (!error) return this.props.children;
		const outdated = isChunkLoadError(error);
		return (
			<div
				role="alert"
				className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
			>
				<AlertCircle className="h-8 w-8 text-red-400" />
				<p className="text-sm font-medium text-[#f3f4f6]">
					{outdated
						? "This part of the app could not be loaded."
						: "Something went wrong here."}
				</p>
				<p className="max-w-md break-words text-xs text-[#9ca1ab]">
					{outdated
						? "The app was probably updated since you opened it, or you are offline. Reload to continue."
						: error.message}
				</p>
				<button
					type="button"
					onClick={() => window.location.reload()}
					className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#6aa6ff]/20 bg-[#6aa6ff]/10 px-4 py-2 text-sm font-medium text-[#b6d2ff] transition-colors hover:bg-[#6aa6ff]/20"
				>
					<RefreshCw className="h-4 w-4" />
					Reload
				</button>
			</div>
		);
	}
}
