// Shape of edl.json, written by content/scripts/video/prep/edl.py.
// Times are seconds; media paths are relative to the Remotion public/ dir.

export type Box = { x: number; y: number; w: number; h: number };

// zoom: long video only (jump-cut zoom, 1.0 / 1.15); the shorts leave it out.
export type Span = { srcStart: number; srcEnd: number; outStart: number; hard?: boolean; zoom?: number };

// Score badge anchor (px): right edge and top; it grows leftwards for "10/10".
export type BadgeAnchor = { right: number; top: number; h: number };

export type Item = {
  score: number;
  shot: string;
  layout: "tall" | "wide";
  box: Box;
  badge: BadgeAnchor;
  crop: boolean;
  imgW: number;
  imgH: number;
  outStart: number;
  outEnd: number;
  redact: Box[]; // image pixels
};

export type Caption = { text: string; outStart: number; outEnd: number };

export type Edl = {
  format: "ranking";
  fps: number;
  width: number;
  height: number;
  video: string;
  duration: number;
  safe: Box; // area Reels/TikTok overlays leave clear; everything drawn stays inside
  caption: Box; // where caption text sits (bottom-aligned), clear of every screenshot
  spans: Span[];
  items: Item[];
  captions: Caption[];
};

// Remotion props must be a plain record type.
export type EdlProps = Edl & Record<string, unknown>;

// ---- Transparent Background look (prep/transparent.py) ----

export type TitleLayout = {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  box: Box;
  outEnd: number; // seconds the title box stays up
};

// Cut-out clip of Juan for one full-screen picture. Its spans are relative to
// srcStart (the clip starts there); outStart is absolute, like the face spans.
export type Matte = { file: string; srcStart: number; srcEnd: number; spans: Span[] };

export type Picture = {
  picture: string;
  show: "card" | "full";
  shot: string;
  box: Box;
  imgW: number;
  imgH: number;
  crop: boolean;
  outStart: number;
  outEnd: number;
  pushed: boolean;
  redact: Box[]; // image pixels
  matte: Matte | null;
};

export type TransparentEdl = {
  format: "transparent";
  fps: number;
  width: number;
  height: number;
  video: string;
  duration: number;
  safe: Box;
  caption: Box;
  spans: Span[];
  title: TitleLayout;
  pictures: Picture[];
  captions: Caption[];
};

export type TransparentProps = TransparentEdl & Record<string, unknown>;

// ---- Edited clip look (prep/clip.py) ----

export type Unit = { text: string; key: boolean; fontSize: number; outStart: number; outEnd: number };

export type TextLayout = {
  small: string[];
  smallSize: number;
  big: string[];
  bigSize: number;
  lineHeight: number;
};

export type ClipScreen =
  | { show: "text"; outStart: number; outEnd: number; layout: TextLayout }
  | {
      show: "proof";
      outStart: number;
      outEnd: number;
      shot: string;
      imgW: number;
      imgH: number;
      box: Box;
      underline: { x: number; y: number; w: number }; // px relative to box
      captionBox: Box;
    }
  | {
      show: "chart";
      outStart: number;
      outEnd: number;
      title: string;
      box: Box; // the white card
      captionBox: Box; // captions keep running here, under the card
      chart: ChartSpec;
    };

// Chart card contents. `at` = seconds from the screen's start when that bar
// grows / that item ticks in.
export type ChartSpec =
  | { kind: "line"; shape: "climb" | "spike" | "swing" | "drop"; labels?: { target?: string; end?: string } }
  | { kind: "bars"; items: { label: string; value: number; at: number }[] }
  | { kind: "list"; items: { text: string; at: number }[] };

// Camera move over the wide video: zoom 1.0 = wide; x, y = focus point as
// fractions of the video frame. Shots cover the clip end to end.
export type Shot = { outStart: number; outEnd: number; zoom: number; x: number; y: number };

export type ClipEdl = {
  format: "clip";
  fps: number;
  width: number;
  height: number;
  video: string;
  videoBox: Box;
  duration: number;
  safe: Box;
  caption: Box;
  spans: Span[];
  units: Unit[];
  screens: ClipScreen[];
  shots?: Shot[]; // none = the video sits still, as before
};

export type ClipProps = ClipEdl & Record<string, unknown>;

// ---- Long video look (prep/long.py) ----
// Boxes are 1920x1080 frame pixels; times are seconds in the finished video.

type MomentBase = { outStart: number; outEnd: number; said: string };

export type LongProof = MomentBase & {
  show: "proof";
  shot: string;
  imgW: number;
  imgH: number;
  box: Box;
  faceBox: Box;
  corner: "left" | "right";
  redact: Box[]; // frame pixels
  logo?: string;
  logoBox?: Box;
};

export type LongTweet = MomentBase & {
  show: "tweet";
  shot: string;
  imgW: number;
  imgH: number;
  box: Box;
  faceBox: Box;
  corner: "left" | "right";
  highlight: Box; // frame pixels
};

export type LongNumber = MomentBase & { show: "number"; text: string; fontSize: number; w: number };

export type CardLayout = { small: string; smallSize: number; big: string[]; bigSize: number };

export type LongCard = MomentBase & { show: "card"; layout: CardLayout };

export type LongMoment = LongProof | LongTweet | LongNumber | LongCard;

export type LongLook = {
  bg: string;
  grey: string;
  purple: string;
  highlightAlpha: number;
  pill: { h: number; radius: number; padX: number; cx: number; cy: number; popFrames: number; fontSize: number };
  card: { bigSizes: number[]; maxW: number; maxLines: number; smallSize: number };
  faceBox: { w: number; h: number; mx: number; my: number };
};

export type LongEdl = {
  format: "long";
  fps: number;
  width: number;
  height: number;
  video: string;
  duration: number;
  spans: Span[];
  moments: LongMoment[];
  pieces: { from: number; to: number }[]; // inclusive frame ranges
  leftOut: { show: string; outStart: number; said: string; why: string }[];
  shorts: {
    from: string;
    to: string;
    srcStart: number;
    srcEnd: number;
    outStart: number;
    outEnd: number;
    why: string;
    window: number[];
    drop: { words: string; at: number }[]; // restarts inside the window, ready for the short's clip.json
  }[];
  restarts: { start: number; end: number; words: string }[]; // source seconds
  zoomOriginY: number;
  look: LongLook;
};

export type LongProps = LongEdl & Record<string, unknown>;

export const toFrame = (seconds: number, fps: number): number => Math.round(seconds * fps);

// Long video length in frames, as prep/long.py counts it: ceil(round(duration * fps, 6)),
// so 10.1 s at 30 fps is 303 frames, not 304.
export const longFrames = (duration: number, fps: number): number =>
  Math.max(1, Math.ceil(Number((duration * fps).toFixed(6))));

// Screenshot shows this long after its item's cut (the badge shows on the cut).
export const SHOT_DELAY = 0.2;
