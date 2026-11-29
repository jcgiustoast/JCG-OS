// Proof page: the picture fitted beside the face box, the brand logo under it,
// and black boxes over anything private (redact, frame pixels).
import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { Box, LongLook, LongProof } from "../edl";

export const RADIUS = 16;

export const at = (b: Box): React.CSSProperties => ({
  position: "absolute",
  left: b.x,
  top: b.y,
  width: b.w,
  height: b.h,
});

export const ProofPage: React.FC<{ moment: LongProof; look: LongLook }> = ({ moment, look }) => (
  <AbsoluteFill style={{ backgroundColor: look.bg, zIndex: 1 }}>
    <div style={{ ...at(moment.box), borderRadius: RADIUS, overflow: "hidden" }}>
      <Img src={staticFile(moment.shot)} style={{ width: "100%", height: "100%", display: "block" }} />
    </div>
    {moment.redact.map((r, i) => (
      <div key={i} style={{ ...at(r), backgroundColor: "#000" }} />
    ))}
    {moment.logo && moment.logoBox ? (
      <Img src={staticFile(moment.logo)} style={{ ...at(moment.logoBox), objectFit: "contain" }} />
    ) : null}
  </AbsoluteFill>
);
