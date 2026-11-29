// Lesson card: full frame, a small grey line above the big white line(s),
// centred. Lines come wrapped from prep (fit_card), so they are drawn as given.
import React from "react";
import { AbsoluteFill } from "remotion";
import { CardLayout, LongLook } from "../edl";
import { CAPTION_FONT, TITLE_FONT } from "../fonts";

export const LessonCard: React.FC<{ layout: CardLayout; look: LongLook }> = ({ layout, look }) => (
  <AbsoluteFill
    style={{
      backgroundColor: look.bg,
      zIndex: 3,
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      textAlign: "center",
    }}
  >
    {layout.small ? (
      <div
        style={{
          fontFamily: CAPTION_FONT,
          fontWeight: 500,
          fontSize: layout.smallSize,
          lineHeight: 1.2,
          color: look.grey,
          marginBottom: 36,
          whiteSpace: "nowrap",
        }}
      >
        {layout.small}
      </div>
    ) : null}
    {layout.big.map((line, i) => (
      <div
        key={i}
        style={{
          fontFamily: TITLE_FONT,
          fontWeight: 800,
          fontSize: layout.bigSize,
          lineHeight: 1.05,
          color: "#fff",
          whiteSpace: "nowrap",
        }}
      >
        {line}
      </div>
    ))}
  </AbsoluteFill>
);
