// Number pill: the figure Juan just said, in a purple pill in the left third
// (off the face). Pops in: 0.6 -> 1 scale and a fade over popFrames frames.
import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { LongLook, LongNumber } from "../edl";
import { TITLE_FONT } from "../fonts";

export const NumberPill: React.FC<{ moment: LongNumber; look: LongLook }> = ({ moment, look }) => {
  const frame = useCurrentFrame();
  const p = look.pill;
  const t = interpolate(frame, [0, p.popFrames], [0, 1], { extrapolateRight: "clamp" });
  return (
    <div
      style={{
        position: "absolute",
        left: p.cx - moment.w / 2,
        top: p.cy - p.h / 2,
        width: moment.w,
        height: p.h,
        borderRadius: p.radius,
        backgroundColor: look.purple,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: TITLE_FONT,
        fontWeight: 800,
        fontSize: moment.fontSize,
        lineHeight: 1,
        color: "#fff",
        whiteSpace: "nowrap",
        zIndex: 4,
        opacity: t,
        transform: `scale(${0.6 + 0.4 * t})`,
      }}
    >
      {moment.text}
    </div>
  );
};
