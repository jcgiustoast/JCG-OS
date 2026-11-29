// Text-only screen: small white lines, then the big purple line(s), centred in
// the safe area. The whole block pops in together.
import React from "react";
import { AbsoluteFill } from "remotion";
import { Box, TextLayout } from "../edl";
import { CAPTION_FONT, TITLE_FONT } from "../fonts";
import { PURPLE, usePop } from "./WordPop";

export const TextScreen: React.FC<{ layout: TextLayout; safe: Box }> = ({ layout, safe }) => {
  const pop = usePop();
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <div
        style={{
          position: "absolute",
          left: safe.x,
          top: safe.y,
          width: safe.w,
          height: safe.h,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          ...pop,
        }}
      >
        {layout.small.map((line, i) => (
          <div
            key={`s${i}`}
            style={{
              fontFamily: CAPTION_FONT,
              fontWeight: 500,
              fontSize: layout.smallSize,
              lineHeight: 1.2,
              color: "#fff",
              marginBottom: i === layout.small.length - 1 ? 40 : 0,
            }}
          >
            {line}
          </div>
        ))}
        {layout.big.map((line, i) => (
          <div
            key={`b${i}`}
            style={{
              fontFamily: TITLE_FONT,
              fontWeight: 800,
              fontSize: layout.bigSize,
              lineHeight: layout.lineHeight,
              color: PURPLE,
              textTransform: "uppercase",
              whiteSpace: "nowrap",
            }}
          >
            {line}
          </div>
        ))}
      </div>
    </AbsoluteFill>
  );
};
