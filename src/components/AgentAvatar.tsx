import { memo, useEffect } from "react";
import { StyleSheet, useColorScheme, View } from "react-native";
import Animated, {
	cancelAnimation,
	Easing,
	ReduceMotion,
	type SharedValue,
	useAnimatedStyle,
	useSharedValue,
	withRepeat,
	withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Ellipse, Line, Path, Rect } from "react-native-svg";

import { avatarAppearance } from "@/agentAvatars";
import type { ChatStatus } from "@/api/typesGenerated";
import { useReduceMotion } from "@/layout/useReduceMotion";

/*
 * A port of the web UI's agent avatar. The figure is drawn in a 24-unit
 * viewBox cropped to "1 1 22 22". Each part that moves on its own (the
 * whole figure, the head, the eyes, the antenna light) is a separate layer,
 * so it can turn around its own origin, as the web's CSS does.
 */

const OUTLINE = "#18181b"; // zinc-900
const EYES = "#dff2fe"; // sky-100

/** The web theme's content colors (light, dark). */
const LIGHTS = {
	secondary: ["#52525b", "#a1a1aa"],
	link: ["#2563eb", "#60a5fa"],
	warning: ["#fb923c", "#fdba74"],
	destructive: ["#dc2626", "#f87171"],
} as const;

type EyeShape = "open" | "wide" | "lidded" | "closed" | "crossed";

interface Pose {
	eyes: EyeShape;
	light: keyof typeof LIGHTS;
	dimLight?: boolean;
}

// Every status has a distinct still pose, so it reads without motion too.
const POSES: Record<ChatStatus, Pose> = {
	waiting: { eyes: "open", light: "secondary" },
	running: { eyes: "open", light: "link" },
	requires_action: { eyes: "wide", light: "warning" },
	interrupting: { eyes: "lidded", light: "warning", dimLight: true },
	paused: { eyes: "closed", light: "warning", dimLight: true },
	error: { eyes: "crossed", light: "destructive" },
};

/** Loop lengths in ms: [first clock, second clock] per status. */
const CLOCKS: Partial<Record<ChatStatus, [number, number]>> = {
	waiting: [4000, 5000], // float, blink
	running: [2400, 1200], // look and scan, pulse
	requires_action: [1600, 800], // hop, beacon
};

const VIEW_MIN = 1;
const VIEW_SIZE = 22;
const PAD = 2;

// The CSS timing functions of the web keyframes.
const easeInOut = Easing.bezierFn(0.42, 0, 0.58, 1);
const cssEase = Easing.bezierFn(0.25, 0.1, 0.25, 1);
const easeOut = Easing.bezierFn(0, 0, 0.58, 1);

/** CSS-like keyframes: `values` at `stops` (0..1), eased per segment. */
const keyframes = (p: number, stops: readonly number[], vals: readonly number[], ease: (t: number) => number) => {
	"worklet";
	for (let i = 0; i < stops.length - 1; i++) {
		if (p <= stops[i + 1]) {
			const span = stops[i + 1] - stops[i];
			const t = span > 0 ? (p - stops[i]) / span : 1;
			return vals[i] + (vals[i + 1] - vals[i]) * ease(t);
		}
	}
	return vals[vals.length - 1];
};

const startLoop = (clock: SharedValue<number>, ms: number) => {
	clock.value = 0;
	// The avatar follows Reduce Motion itself (useReduceMotion, which also
	// sees a change while the app runs), so Reanimated must not use its own
	// startup reading.
	clock.value = withRepeat(
		withTiming(1, { duration: ms, easing: Easing.linear, reduceMotion: ReduceMotion.Never }),
		-1,
		false,
		undefined,
		ReduceMotion.Never,
	);
};

/**
 * A small astronaut for a chat: its suit and accessory come from the chat
 * ID, its pose and motion from the status. Under Reduce Motion it stays
 * still in a pose that still shows the status.
 */
export const AgentAvatar = memo(function AgentAvatar({
	chatId,
	status,
	label,
	size = 36,
}: {
	chatId: string;
	status: ChatStatus;
	label: string;
	size?: number;
}) {
	const dark = useColorScheme() === "dark";
	const reduceMotion = useReduceMotion();
	const { suit, accessory } = avatarAppearance(chatId);
	const pose = POSES[status] ?? POSES.waiting;
	const unit = size / VIEW_SIZE;
	const a = useSharedValue(0);
	const b = useSharedValue(0);

	useEffect(() => {
		cancelAnimation(a);
		cancelAnimation(b);
		a.value = 0;
		b.value = 0;
		if (reduceMotion) return;
		if (status === "interrupting") {
			// The head settles once.
			a.value = withTiming(1, { duration: 600, easing: easeOut, reduceMotion: ReduceMotion.Never });
			return;
		}
		const clocks = CLOCKS[status];
		if (clocks) {
			startLoop(a, clocks[0]);
			startLoop(b, clocks[1]);
		}
		return () => {
			cancelAnimation(a);
			cancelAnimation(b);
		};
	}, [status, reduceMotion, a, b]);

	// The whole figure: floats when idle, hops when it needs the user.
	const wholeStyle = useAnimatedStyle(() => {
		let y = 0;
		if (status === "waiting") y = keyframes(a.value, [0, 0.5, 1], [0, -0.6, 0], easeInOut);
		else if (status === "requires_action") y = keyframes(a.value, [0, 0.3, 0.6, 1], [0, -1.6, 0, 0], easeInOut);
		return { transform: [{ translateY: y * unit }] };
	});

	// The head turns around its bottom: looks around while working.
	const headStyle = useAnimatedStyle(() => {
		let deg = 0;
		let y = 0;
		if (status === "running") {
			deg = reduceMotion ? 8 : keyframes(a.value, [0, 0.25, 0.7, 1], [0, -9, 8, 0], easeInOut);
		} else if (status === "interrupting") {
			// Without motion the web avatar has no settle, so no tilt.
			deg = reduceMotion ? 0 : 6 * (1 - a.value);
		} else if (status === "error") {
			deg = -12;
			y = 0.5;
		}
		return { transform: [{ translateY: y * unit }, { rotate: `${deg}deg` }] };
	});

	// The eyes scan while working and blink when idle.
	const eyesStyle = useAnimatedStyle(() => {
		let x = 0;
		let sy = 1;
		if (status === "running") {
			x = reduceMotion ? 1.2 : keyframes(a.value, [0, 0.25, 0.7, 1], [0, -1.2, 1.2, 0], easeInOut);
		} else if (status === "waiting") {
			sy = keyframes(b.value, [0, 0.92, 0.95, 1], [1, 1, 0.1, 1], cssEase);
		}
		return { transform: [{ translateX: x * unit }, { scaleY: sy }] };
	});

	// The antenna light pulses while working and flashes when it needs the user.
	const lightStyle = useAnimatedStyle(() => {
		let opacity = pose.dimLight ? 0.6 : 1;
		if (!reduceMotion && status === "running") opacity = keyframes(b.value, [0, 0.5, 1], [1, 0.25, 1], easeInOut);
		else if (!reduceMotion && status === "requires_action") {
			// CSS steps(2) on each half of the 1 → 0.25 → 1 keyframes.
			const p = b.value;
			opacity = p < 0.25 ? 1 : p < 0.5 ? 0.625 : p < 0.75 ? 0.25 : 0.625;
		}
		return { opacity };
	});

	const px = (u: number) => (u - VIEW_MIN) * unit;
	const lightY = accessory === "longAntenna" ? 1.2 : 2.4;
	const eyeRx = pose.eyes === "wide" ? 1.2 : 0.95;
	const eyeRy = pose.eyes === "wide" ? 1.55 : 1.25;
	const lightColor = LIGHTS[pose.light][dark ? 1 : 0];
	// Each layer draws PAD units more on every side, because an SVG view clips
	// at its viewBox: the long antenna and the body's bottom edge reach out
	// of the cropped figure (the web uses overflow: visible).
	const padded = size + 2 * PAD * unit;
	const layer = (children: React.ReactNode) => (
		<Svg
			width={padded}
			height={padded}
			viewBox={`${VIEW_MIN - PAD} ${VIEW_MIN - PAD} ${VIEW_SIZE + 2 * PAD} ${VIEW_SIZE + 2 * PAD}`}
			style={[styles.layer, { left: -PAD * unit, top: -PAD * unit }]}
		>
			{children}
		</Svg>
	);

	return (
		<View
			style={{ width: size, height: size, overflow: "visible" }}
			accessible
			accessibilityRole="image"
			accessibilityLabel={label}
		>
			<Animated.View style={[StyleSheet.absoluteFill, wholeStyle]}>
				{layer(
					<>
						{accessory === "backpack" ? (
							<Rect x={3.2} y={15.6} width={2.4} height={5.6} rx={1} fill={suit} stroke={OUTLINE} />
						) : null}
						<Path d="M5 23.5c0-4.2 3-7 7-7s7 2.8 7 7z" fill={suit} stroke={OUTLINE} />
						<Rect x={10.2} y={18.6} width={3.6} height={2.4} rx={0.6} fill="black" fillOpacity={0.2} />
						{accessory === "patch" ? <Circle cx={15.4} cy={19.6} r={1.3} fill="black" fillOpacity={0.25} /> : null}
					</>,
				)}
				<Animated.View
					style={[StyleSheet.absoluteFill, { transformOrigin: [px(12), px(17.2), 0] }, headStyle]}
				>
					{layer(
						<>
							<Line x1={12} y1={lightY + 0.8} x2={12} y2={4.2} stroke={LIGHTS.secondary[dark ? 1 : 0]} />
							<Circle cx={12} cy={10.6} r={6.6} fill={suit} stroke={OUTLINE} />
							{accessory === "stripe" ? (
								<Rect x={7.2} y={5.2} width={9.6} height={1.4} rx={0.7} fill="black" fillOpacity={0.2} />
							) : null}
							<Rect x={7} y={8} width={10} height={6.2} rx={3.1} fill={OUTLINE} />
							{pose.eyes === "crossed" ? (
								<Path
									d="M9.3 10.3l1.6 1.6M10.9 10.3l-1.6 1.6M13.1 10.3l1.6 1.6M14.7 10.3l-1.6 1.6"
									stroke={EYES}
									strokeLinecap="round"
								/>
							) : null}
							{pose.eyes === "closed" ? (
								<Path d="M9.2 11.4h1.8M13 11.4h1.8" stroke={EYES} strokeLinecap="round" />
							) : null}
						</>,
					)}
					<Animated.View style={[StyleSheet.absoluteFill, lightStyle]}>
						{layer(<Circle cx={12} cy={lightY} r={1.3} fill={lightColor} />)}
					</Animated.View>
					{pose.eyes !== "crossed" && pose.eyes !== "closed" ? (
						<Animated.View
							style={[StyleSheet.absoluteFill, { transformOrigin: [px(12), px(11.1), 0] }, eyesStyle]}
						>
							{layer(
								<>
									<Ellipse cx={10.1} cy={11.1} rx={eyeRx} ry={eyeRy} fill={EYES} />
									<Ellipse cx={13.9} cy={11.1} rx={eyeRx} ry={eyeRy} fill={EYES} />
								</>,
							)}
						</Animated.View>
					) : null}
					{layer(
						<>
							{pose.eyes === "lidded" ? (
								<Rect x={7.6} y={8.4} width={8.8} height={2.7} rx={1.3} fill={OUTLINE} />
							) : null}
							<Path
								d="M8.4 9.4a3 3 0 0 1 2-1"
								fill="none"
								stroke="white"
								strokeOpacity={0.4}
								strokeWidth={0.7}
								strokeLinecap="round"
							/>
						</>,
					)}
				</Animated.View>
			</Animated.View>
		</View>
	);
});

const styles = StyleSheet.create({
	layer: { position: "absolute" },
});
