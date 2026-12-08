// One spoken unit, centred in its box. Key units are big purple Big Shoulders
// that bounce in (overshoot to ~1.1, settle at 1.0); the rest are small white
// Archivo word groups (2-3 words, may wrap to two balanced lines) that pop in
// over a few frames.
import React from "react";
import { Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Box, Unit, toFrame } from "../edl";
import { CAPTION_FONT, TITLE_FONT } from "../fonts";
import { LAYOUT } from "../layout";

export const PURPLE = "#B084D3";
const SHADOW = "0 2px 10px rgba(0,0,0,0.55), 0 0 3px rgba(0,0,0,0.4)";

export const usePop = (): { opacity: number; transform: string } => {
  const frame = useCurrentFrame();
  const n = LAYOUT.clip.popFrames;
  const t = interpolate(frame, [0, n], [0, 1], { extrapolateRight: "clamp", extrapolateLeft: "clamp" });
  return { opacity: t, transform: `scale(${0.85 + 0.15 * t})` };
};

// Under-damped spring (damping ratio 0.5): peaks ~6 frames in at ~1.1x,
// settles by ~12 frames.
const BOUNCE = { mass: 0.5, stiffness: 200, damping: 10 };

export const useBounce = (): { opacity: number; transform: string } => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame, fps, config: BOUNCE });
  const opacity = interpolate(frame, [0, 2], [0, 1], { extrapolateRight: "clamp", extrapolateLeft: "clamp" });
  return { opacity, transform: `scale(${0.4 + 0.6 * s})` };
};

const Pop: React.FC<{ unit: Unit; box: Box }> = ({ unit, box }) => {
  const pop = usePop();
  const bounce = useBounce();
  return (
    <div
      style={{
        position: "absolute",
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          ...(unit.key ? bounce : pop),
          maxWidth: "100%",
          fontFamily: unit.key ? TITLE_FONT : CAPTION_FONT,
          fontWeight: unit.key ? 800 : 500,
          fontSize: unit.fontSize,
          lineHeight: 1.05,
          color: unit.key ? PURPLE : "#fff",
          textAlign: "center",
          textWrap: "balance",
          textShadow: SHADOW,
        }}
      >
        {unit.text}
      </div>
    </div>
  );
};

export const WordPop: React.FC<{ unit: Unit; box: Box; fps: number }> = ({ unit, box, fps }) => {
  const from = toFrame(unit.outStart, fps);
  const until = toFrame(unit.outEnd, fps);
  if (until <= from) return null;
  return (
    <Sequence from={from} durationInFrames={until - from} layout="none">
      <Pop unit={unit} box={box} />
    </Sequence>
  );
};
