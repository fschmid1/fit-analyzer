import { useCallback } from "react";
import { useSpring, config } from "@react-spring/web";

const quick = { ...config.default, friction: 22, tension: 300 };

interface UseSpringScaleOptions {
	scaleDown?: number;
}

export function useSpringScale({
	scaleDown = 0.96,
}: UseSpringScaleOptions = {}) {
	const [style, api] = useSpring(() => ({ scale: 1, config: quick }));

	const onPointerDown = useCallback(() => {
		api.start({ scale: scaleDown });
	}, [api, scaleDown]);

	const onPointerUp = useCallback(() => {
		api.start({ scale: 1 });
	}, [api]);

	return { style, onPointerDown, onPointerUp, onPointerLeave: onPointerUp };
}
