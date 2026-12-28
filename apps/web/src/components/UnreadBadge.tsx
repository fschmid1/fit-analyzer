export function UnreadBadge({
	count,
	className = "",
}: {
	count: number;
	className?: string;
}) {
	if (count <= 0) return null;
	return (
		<span
			className={`inline-flex min-w-4 items-center justify-center rounded-full bg-[#6aa6ff] px-1 text-center text-[10px] font-semibold leading-4 text-[#0c111b] ${className}`}
		>
			{count > 99 ? "99+" : count}
		</span>
	);
}
