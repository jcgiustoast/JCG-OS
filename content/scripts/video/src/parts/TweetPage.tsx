// Tweet page: the tweet picture beside the face box with the marked line tinted
// purple (multiply, so the words stay dark and readable).
import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { LongLook, LongTweet } from "../edl";
import { RADIUS, at } from "./ProofPage";

export const TweetPage: React.FC<{ moment: LongTweet; look: LongLook }> = ({ moment, look }) => (
  <AbsoluteFill style={{ backgroundColor: look.bg, zIndex: 1 }}>
    <div style={{ ...at(moment.box), borderRadius: RADIUS, overflow: "hidden" }}>
      <Img src={staticFile(moment.shot)} style={{ width: "100%", height: "100%", display: "block" }} />
    </div>
    <div
      style={{
        ...at(moment.highlight),
        backgroundColor: look.purple,
        opacity: look.highlightAlpha,
        mixBlendMode: "multiply",
      }}
    />
  </AbsoluteFill>
);
