import { useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { AnalysisView } from "../components/AnalysisView";
import { PageLoader } from "../components/PageLoader";
import { fetchActivity, type ActivityDetail } from "../lib/api";

type LoadState = { id: string } & (
	| { activity: ActivityDetail }
	| { error: string }
);

/**
 * One ride, loaded by the id in the URL. Every visit reads the ride again, so
 * an analysis or an interval edit from the last visit is always included.
 */
export function ActivityPage() {
	const { id = "" } = useParams();
	const [state, setState] = useState<LoadState | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		fetchActivity(id, controller.signal)
			.then((activity) => {
				if (!controller.signal.aborted) setState({ id, activity });
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				console.error("Failed to load activity:", err);
				setState({
					id,
					error: err instanceof Error ? err.message : "Failed to load activity",
				});
			});
		return () => controller.abort();
	}, [id]);

	if (state?.id !== id) return <PageLoader />;

	if ("error" in state) {
		return (
			<div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
				<AlertCircle className="h-8 w-8 text-red-400" />
				<p className="text-sm text-[#9ca1ab]">{state.error}</p>
				<Link
					to="/"
					className="text-sm font-medium text-[#b6d2ff] hover:text-[#a3c6ff]"
				>
					Back to Activity History
				</Link>
			</div>
		);
	}

	return <AnalysisView key={id} activity={state.activity} />;
}
