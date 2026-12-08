// The edited clip short: a wide podcast video in the middle of a black frame,
// short word groups (or a big key phrase) below it. Text-only, proof and chart
// screens cover the frame with black while the audio carries on underneath;
// under proof and chart screens the captions keep running in the screen's
// captionBox.
//
// Motion: the video follows `shots` — wide (zoom 1) or closer toward a focus
// point — with a slow push-in inside every shot and a hard cut between shots.
import React from "react";
import { AbsoluteFill, Sequence, useCurrentFrame } from "remotion";
import { Box, ClipProps, Shot, toFrame } from "./edl";
import "./fonts";
import { CLIP_LOOK } from "./layout";
import { ChartScreen } from "./parts/ChartScreen";
import { FaceTrack } from "./parts/FaceTrack";
import { ProofScreen } from "./parts/ProofScreen";
import { TextScreen } from "./parts/TextScreen";
import { WordPop } from "./parts/WordPop";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// transform for the video inside a w x h box at `frame`, or undefined = still.
export const shotTransform = (
  shots: Shot[] | undefined,
  frame: number,
  fps: number,
  w: number,
  h: number,
): string | undefined => {
  if (!shots || shots.length === 0) return undefined;
  const i = shots.findIndex((s) => frame < toFrame(s.outEnd, fps));
  const shot = shots[i < 0 ? shots.length - 1 : i];
  const from = toFrame(shot.outStart, fps);
  const until = toFrame(shot.outEnd, fps);
  const progress = until > from ? clamp((frame - from) / (until - from), 0, 1) : 0;
  const zoom = Math.max(1, shot.zoom);
  const wide = zoom <= 1.0001;
  const fx = wide ? 0.5 : shot.x;
  const fy = wide ? 0.5 : shot.y;
  const s = zoom * (1 + CLIP_LOOK.push * progress);
  // focus point to the box centre, then pulled back so no edge shows
  const tx = clamp(w / 2 - fx * w * s, w - s * w, 0);
  const ty = clamp(h / 2 - fy * h * s, h - s * h, 0);
  return `translate(${tx}px, ${ty}px) scale(${s})`;
};

const ShotMove: React.FC<{ shots?: Shot[]; fps: number; w: number; h: number; children: React.ReactNode }> = ({
  shots,
  fps,
  w,
  h,
  children,
}) => {
  const frame = useCurrentFrame();
  const transform = shotTransform(shots, frame, fps, w, h);
  if (!transform) return <>{children}</>;
  return (
    <div style={{ position: "absolute", left: 0, top: 0, width: w, height: h, transformOrigin: "0 0", transform }}>
      {children}
    </div>
  );
};

export const EditedClip: React.FC<ClipProps> = (edl) => {
  const { fps, videoBox: vb } = edl;
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <div style={{ position: "absolute", left: vb.x, top: vb.y, width: vb.w, height: vb.h, overflow: "hidden" }}>
        <ShotMove shots={edl.shots} fps={fps} w={vb.w} h={vb.h}>
          <FaceTrack video={edl.video} spans={edl.spans} fps={fps} />
        </ShotMove>
      </div>
      {edl.screens.map((s, i) => {
        const from = toFrame(s.outStart, fps);
        const end = toFrame(s.outEnd, fps);
        if (end <= from) return null;
        const frames = end - from;
        return (
          <Sequence key={i} from={from} durationInFrames={frames} layout="none">
            {s.show === "proof" ? (
              <ProofScreen screen={s} frames={frames} />
            ) : s.show === "chart" ? (
              <ChartScreen screen={s} frames={frames} />
            ) : (
              <TextScreen layout={s.layout} safe={edl.safe} frames={frames} />
            )}
          </Sequence>
        );
      })}
      {edl.units.map((u, i) => {
        // under a proof or chart screen the captions move to that screen's captionBox
        let box: Box = edl.caption;
        for (const s of edl.screens) {
          if (s.show !== "text" && u.outStart >= s.outStart && u.outStart < s.outEnd) box = s.captionBox;
        }
        return <WordPop key={i} unit={u} box={box} fps={fps} />;
      })}
    </AbsoluteFill>
  );
};
