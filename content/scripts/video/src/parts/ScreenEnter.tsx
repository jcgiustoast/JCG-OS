// How a full screen (text, proof, chart) comes and goes. The black background
// is drawn by the screen itself and appears at once; what sits on it springs
// up into place (60 px lower, 92% size, transparent -> in place) over about
// enterFrames, then fades out over the screen's last exitFrames.
import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { CLIP_LOOK } from "../layout";

const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

export const useScreenEnter = (frames: number): React.CSSProperties => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const n = CLIP_LOOK.enterFrames;
  // a touch of overshoot so it lands rather than slides
  const p = spring({ frame, fps, durationInFrames: n, config: { damping: 16, mass: 0.6, stiffness: 160 } });
  const fadeIn = interpolate(frame, [0, Math.max(1, n * 0.6)], [0, 1], CLAMP);
  const exit = CLIP_LOOK.exitFrames;
  const fadeOut = exit > 0 ? interpolate(frame, [frames - exit, frames], [1, 0], CLAMP) : 1;
  return {
    opacity: Math.min(fadeIn, fadeOut),
    transform: `translateY(${60 * (1 - p)}px) scale(${0.92 + 0.08 * p})`,
  };
};

// Wraps a screen's content (not its background) in the enter/exit motion.
export const ScreenEnter: React.FC<{ frames: number; children: React.ReactNode }> = ({ frames, children }) => {
  const style = useScreenEnter(frames);
  return <AbsoluteFill style={style}>{children}</AbsoluteFill>;
};
