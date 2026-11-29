// The long YouTube video (1920x1080): Juan full frame with jump-cut zoom; proof
// and tweet pages with his face moved into a corner box; number pills over the
// face; full-frame lesson cards. Audio is built in Python (pieces render muted).
// Layers: background -> pages (1) -> face (2) -> card (3) -> pill (4).
import React from "react";
import { AbsoluteFill, Sequence } from "remotion";
import { LongLook, LongMoment, LongProps, toFrame } from "./edl";
import "./fonts";
import { LessonCard } from "./parts/LessonCard";
import { LongFace } from "./parts/LongFace";
import { NumberPill } from "./parts/NumberPill";
import { ProofPage } from "./parts/ProofPage";
import { TweetPage } from "./parts/TweetPage";

const Moment: React.FC<{ m: LongMoment; look: LongLook }> = ({ m, look }) => {
  switch (m.show) {
    case "proof":
      return <ProofPage moment={m} look={look} />;
    case "tweet":
      return <TweetPage moment={m} look={look} />;
    case "number":
      return <NumberPill moment={m} look={look} />;
    case "card":
      return <LessonCard layout={m.layout} look={look} />;
  }
};

export const LongVideo: React.FC<LongProps> = (edl) => {
  const { fps, look } = edl;
  return (
    <AbsoluteFill style={{ backgroundColor: look.bg }}>
      <LongFace edl={edl} />
      {edl.moments.map((m, i) => {
        const from = toFrame(m.outStart, fps);
        const end = toFrame(m.outEnd, fps);
        if (end <= from) return null;
        return (
          <Sequence key={i} from={from} durationInFrames={end - from} layout="none">
            <Moment m={m} look={look} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
