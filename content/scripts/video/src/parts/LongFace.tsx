// The long video's face: one FaceTrack for the whole video. Its wrapper fills
// the frame, and while a proof or tweet page is up the same wrapper shrinks
// into that page's corner box (hard switch, rounded corners). The video is never
// mounted twice, so the face stays one recording from start to end.
import React from "react";
import { useCurrentFrame } from "remotion";
import { Box, LongEdl, longFrames, toFrame } from "../edl";
import { FaceTrack } from "./FaceTrack";

const RADIUS = 16;

export const faceBoxAt = (edl: LongEdl, frame: number): Box | null => {
  for (const m of edl.moments) {
    if (m.show !== "proof" && m.show !== "tweet") continue;
    if (frame >= toFrame(m.outStart, edl.fps) && frame < toFrame(m.outEnd, edl.fps)) return m.faceBox;
  }
  return null;
};

export const LongFace: React.FC<{ edl: LongEdl }> = ({ edl }) => {
  const frame = useCurrentFrame();
  const box = faceBoxAt(edl, frame);
  const geometry = box
    ? { left: box.x, top: box.y, width: box.w, height: box.h, borderRadius: RADIUS }
    : { left: 0, top: 0, width: edl.width, height: edl.height, borderRadius: 0 };
  return (
    <div style={{ position: "absolute", overflow: "hidden", zIndex: 2, ...geometry }}>
      <FaceTrack
        video={edl.video}
        spans={edl.spans}
        fps={edl.fps}
        originY={edl.zoomOriginY}
        totalFrames={longFrames(edl.duration, edl.fps)}
      />
    </div>
  );
};
