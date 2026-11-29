// One spoken unit, centred in its box, popping in over a few frames. Key units
// are big purple Big Shoulders; the rest small white Archivo.
import React from "react";
import { Sequence, interpolate, useCurrentFrame } from "remotion";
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

const Pop: React.FC<{ unit: Unit; box: Box }> = ({ unit, box }) => {
  const pop = usePop();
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
          ...pop,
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
