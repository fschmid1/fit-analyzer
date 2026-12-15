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
		"#c5e86c",
		"#6fb3a8",
		"#e0a458",
		"#d9776b",
		"#8f9bd4",
		"#b58cc4",
		"#7fa86a",
		"#d4b483",
		"#c97b9b",
		"#9a8f7a",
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
