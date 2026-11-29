// The edited clip short: a wide podcast video in the middle of a black frame,
// one word (or key phrase) at a time below it. Text-only and proof screens cover
// the frame with black while the audio carries on underneath.
import React from "react";
import { AbsoluteFill, Sequence } from "remotion";
import { ClipProps, toFrame } from "./edl";
import "./fonts";
import { FaceTrack } from "./parts/FaceTrack";
import { ProofScreen } from "./parts/ProofScreen";
import { TextScreen } from "./parts/TextScreen";
import { WordPop } from "./parts/WordPop";

export const EditedClip: React.FC<ClipProps> = (edl) => {
  const { fps, videoBox: vb } = edl;
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <div style={{ position: "absolute", left: vb.x, top: vb.y, width: vb.w, height: vb.h, overflow: "hidden" }}>
        <FaceTrack video={edl.video} spans={edl.spans} fps={fps} />
      </div>
      {edl.screens.map((s, i) => {
        const from = toFrame(s.outStart, fps);
        const end = toFrame(s.outEnd, fps);
        if (end <= from) return null;
        return (
          <Sequence key={i} from={from} durationInFrames={end - from} layout="none">
            {s.show === "proof" ? <ProofScreen screen={s} /> : <TextScreen layout={s.layout} safe={edl.safe} />}
          </Sequence>
        );
      })}
      {edl.units.map((u, i) => {
        const proof = edl.screens.find(
          (s) => s.show === "proof" && u.outStart >= s.outStart && u.outStart < s.outEnd,
        );
        const box = proof && proof.show === "proof" ? proof.captionBox : edl.caption;
        return <WordPop key={i} unit={u} box={box} fps={fps} />;
      })}
    </AbsoluteFill>
  );
};
