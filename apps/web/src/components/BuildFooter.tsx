import { GitCommit } from "lucide-react";

const buildTime = import.meta.env.VITE_BUILD_TIME;
const commitHash = import.meta.env.VITE_GIT_COMMIT;
const showCommit = commitHash && commitHash !== "unknown";

export function BuildFooter() {
	return (
		<footer className="shrink-0 px-3 py-1.5 bg-[#101114] border-t border-[rgba(255,255,255,0.08)]">
			<div className="flex items-center justify-center gap-3 text-[10px] text-[#6f747e]">
				{buildTime && <span>Built {buildTime}</span>}
				{showCommit && (
					<div className="flex items-center gap-1">
						<GitCommit className="w-3 h-3" />
						<span className="font-mono">{commitHash}</span>
					</div>
				)}
			</div>
		</footer>
	);
}
