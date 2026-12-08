// The look's fixed numbers, read from the same layout.json that prep/edl.py
// uses to place the screenshot, badge and caption boxes (one source of truth).
import layout from "../layout.json";

export const LAYOUT = layout;

// Edited clip v2 numbers (shots, screen motion, chart card). Read with
// fallbacks so the renderer works whether or not layout.json has them yet.
type ClipV2 = {
  shots?: { close?: number; push?: number };
  enterFrames?: number;
  exitFrames?: number;
  chart?: { radius?: number; drawSeconds?: number; stagger?: number };
};
const clipV2 = layout.clip as unknown as ClipV2;

export const CLIP_LOOK = {
  push: clipV2.shots?.push ?? 0.04, // slow push-in over each shot (+4% scale)
  enterFrames: clipV2.enterFrames ?? 8, // screens spring in over this many frames
  exitFrames: clipV2.exitFrames ?? 4, // and fade out over the last few
  chart: {
    radius: clipV2.chart?.radius ?? 28,
    drawSeconds: clipV2.chart?.drawSeconds ?? 1.5,
    stagger: clipV2.chart?.stagger ?? 0.4,
  },
};
