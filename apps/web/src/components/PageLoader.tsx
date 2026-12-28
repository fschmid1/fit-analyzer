import { Loader2 } from "lucide-react";

/** Centred spinner for a lazily loaded page or panel. */
export function PageLoader({ className = "flex-1" }: { className?: string }) {
	return (
		<output
			aria-label="Loading"
			className={`flex items-center justify-center ${className}`}
		>
			<Loader2 className="h-8 w-8 animate-spin text-[#6aa6ff]" />
		</output>
	);
}
