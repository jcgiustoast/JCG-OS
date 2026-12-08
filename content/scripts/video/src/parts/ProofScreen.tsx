// Proof screen: black frame, the picture at its box with rounded corners, and a
// red bar under the marked words (underline px are relative to the box). The
// picture springs in and fades out (ScreenEnter); the black stays put.
import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { ClipScreen } from "../edl";
import { LAYOUT } from "../layout";
import { ScreenEnter } from "./ScreenEnter";

type Proof = Extract<ClipScreen, { show: "proof" }>;

export const ProofScreen: React.FC<{ screen: Proof; frames: number }> = ({ screen, frames }) => {
  const { box, underline } = screen;
  const u = LAYOUT.clip.proof.underline;
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <ScreenEnter frames={frames}>
        <div
          style={{
            position: "absolute",
            left: box.x,
            top: box.y,
            width: box.w,
            height: box.h,
            borderRadius: LAYOUT.clip.proof.radius,
            overflow: "hidden",
          }}
        >
          <Img src={staticFile(screen.shot)} style={{ width: "100%", height: "100%", display: "block" }} />
          <div
            style={{
              position: "absolute",
              left: underline.x,
              top: underline.y,
              width: underline.w,
              height: u.h,
              borderRadius: u.h / 2,
              backgroundColor: u.colour,
            }}
          />
        </div>
      </ScreenEnter>
    </AbsoluteFill>
  );
};
