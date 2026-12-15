import type { UserInfo } from "../lib/api";

function getInitials(user: UserInfo): string {
	const displayName = user.name || user.username;
	const parts = displayName.trim().split(/\s+/);
	if (parts.length >= 2) {
		return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
	}
	return displayName.slice(0, 2).toUpperCase();
}

function getAvatarColor(username: string): string {
	const colors = [
		"#8b5cf6",
		"#6366f1",
		"#3b82f6",
		"#06b6d4",
		"#14b8a6",
		"#10b981",
		"#f59e0b",
		"#ef4444",
		"#ec4899",
		"#f97316",
	];
	let hash = 0;
	for (let i = 0; i < username.length; i++) {
		hash = username.charCodeAt(i) + ((hash << 5) - hash);
	}
	return colors[Math.abs(hash) % colors.length];
}

interface UserAvatarProps {
	user: UserInfo;
	size?: "sm" | "md";
}

export function UserAvatar({ user, size = "md" }: UserAvatarProps) {
	const sizeClass = size === "sm" ? "w-8 h-8 text-xs" : "w-9 h-9 text-sm";
	return (
		<div
			className={`flex items-center justify-center rounded-full font-bold text-white shrink-0 ${sizeClass}`}
			style={{ backgroundColor: getAvatarColor(user.username) }}
			title={`${user.name || user.username} (${user.email})`}
		>
			{getInitials(user)}
		</div>
	);
}
