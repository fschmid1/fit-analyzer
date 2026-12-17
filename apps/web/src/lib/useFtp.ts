import { useEffect, useState } from "react";
import { fetchZones } from "./api";
import { subscribeProfileChanged } from "./profileStore";

/**
 * The athlete's current FTP in watts (profile value or estimate), or null when
 * unknown. Refetches when the profile changes.
 */
export function useFtp(): number | null {
	const [ftp, setFtp] = useState<number | null>(null);
	const [version, setVersion] = useState(0);

	useEffect(() => {
		return subscribeProfileChanged(() => setVersion((v) => v + 1));
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: version is intentionally included to re-fetch on profile change notifications
	useEffect(() => {
		let cancelled = false;
		fetchZones()
			.then((zones) => {
				if (!cancelled) setFtp(zones.ftp);
			})
			.catch(() => {
				/* leave FTP unknown — watts are simply hidden */
			});
		return () => {
			cancelled = true;
		};
	}, [version]);

	return ftp;
}
