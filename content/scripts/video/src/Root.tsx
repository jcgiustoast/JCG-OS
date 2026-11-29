import React from "react";
import { Composition } from "remotion";
import sample from "../sample/edl.sample.json";
import transparentSample from "../sample/edl.transparent.sample.json";
import clipSample from "../sample/edl.clip.sample.json";
import longSample from "../sample/edl.long.sample.json";
import { ClipProps, EdlProps, LongProps, TransparentProps } from "./edl";
import { EditedClip } from "./EditedClip";
import { LongVideo } from "./LongVideo";
import { Ranking } from "./Ranking";
import { TransparentBackground } from "./TransparentBackground";

const calculateMetadata = ({ props }: { props: { duration: number; fps: number; width: number; height: number } }) => ({
  durationInFrames: Math.max(1, Math.ceil(props.duration * props.fps)),
  fps: props.fps,
  width: props.width,
  height: props.height,
});

// Long video: the same frame count prep/long.py splits into pieces,
// ceil(round(duration * fps, 6)), so 10.1 s at 30 fps is 303 frames, not 304.
const longMetadata = ({ props }: { props: { duration: number; fps: number; width: number; height: number } }) => ({
  ...calculateMetadata({ props }),
  durationInFrames: Math.max(1, Math.ceil(Number((props.duration * props.fps).toFixed(6)))),
});

export const Root: React.FC = () => (
  <>
  <Composition
    id="Ranking"
    component={Ranking}
    defaultProps={sample as EdlProps}
    calculateMetadata={calculateMetadata}
    durationInFrames={1}
    fps={30}
    width={1080}
    height={1920}
  />
  <Composition
    id="TransparentBackground"
    component={TransparentBackground}
    defaultProps={transparentSample as unknown as TransparentProps}
    calculateMetadata={calculateMetadata}
    durationInFrames={1}
    fps={30}
    width={1080}
    height={1920}
  />
  <Composition
    id="EditedClip"
    component={EditedClip}
    defaultProps={clipSample as unknown as ClipProps}
    calculateMetadata={calculateMetadata}
    durationInFrames={1}
    fps={30}
    width={1080}
    height={1920}
  />
  <Composition
    id="LongVideo"
    component={LongVideo}
    defaultProps={longSample as unknown as LongProps}
    calculateMetadata={longMetadata}
    durationInFrames={1}
    fps={30}
    width={1920}
    height={1080}
  />
  </>
);
