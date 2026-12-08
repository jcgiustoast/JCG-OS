// Chart screen: black frame, a white rounded card at screen.box with a title
// top-left (Big Shoulders, dark, short red bar under it) and one of three
// animated charts below it. Brand purple + greys; red only for the title bar.
// No axis numbers: the chart shows the shape of what Juan says, not data.
//   line: a smooth curve (climb / spike / swing / drop) that draws itself over
//         drawSeconds, optional dotted target line, end label pill at the end.
//   bars: up to 5 bars, each growing at its `at` (seconds from screen start).
//   list: up to 5 rows, each ticking in at its `at` (check circle, then text).
// Captions keep running below the card (EditedClip puts them in captionBox).
import React from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ChartSpec, ClipScreen, toFrame } from "../edl";
import { CAPTION_FONT, TITLE_FONT } from "../fonts";
import { CLIP_LOOK } from "../layout";
import { ScreenEnter } from "./ScreenEnter";
import { PURPLE } from "./WordPop";

type Chart = Extract<ClipScreen, { show: "chart" }>;
type LineSpec = Extract<ChartSpec, { kind: "line" }>;
type BarsSpec = Extract<ChartSpec, { kind: "bars" }>;
type ListSpec = Extract<ChartSpec, { kind: "list" }>;

const DARK = "#141416";
const GREY = "#B9B9C2";
const GREY_DARK = "#6E6E78";
const GREY_PURPLE = "#CFC3DB";
const RED = "#E5322D";

const PAD = 56; // card padding
const TITLE_SIZES = [90, 84, 78, 72];
const TITLE_LINE = 0.95;
const ACCENT = { w: 110, h: 10, gap: 18 }; // red bar under the title
const TITLE_GAP = 40; // accent bar -> chart area
const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

// ---- text fitting (estimates; the fonts load before frames are captured) ----

// Average advance per character, as a fraction of the font size.
const TITLE_EM = 0.5; // Big Shoulders ExtraBold, upper case (condensed)
const CAPTION_EM = 0.56; // Archivo Medium, lower case

const countLines = (text: string, size: number, em: number, width: number): number => {
  const space = size * em * 0.5;
  let lines = 1;
  let x = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const w = word.length * size * em;
    if (x > 0 && x + space + w > width) {
      lines += 1;
      x = w;
    } else {
      x += (x > 0 ? space : 0) + w;
    }
  }
  return lines;
};

// One line if it fits at any size, else the biggest size that fits on two
// lines (else the smallest, on as many lines as it needs).
const fitTitle = (title: string, width: number): { size: number; lines: number } => {
  for (const size of TITLE_SIZES) {
    if (countLines(title, size, TITLE_EM, width) === 1) return { size, lines: 1 };
  }
  for (const size of TITLE_SIZES) {
    const lines = countLines(title, size, TITLE_EM, width);
    if (lines <= 2) return { size, lines };
  }
  const size = TITLE_SIZES[TITLE_SIZES.length - 1];
  return { size, lines: countLines(title, size, TITLE_EM, width) };
};

// One line of caption text, shrunk to fit `width`, between min and max size.
const fitLine = (text: string, width: number, max: number, min: number): number =>
  Math.max(min, Math.min(max, Math.floor(width / Math.max(1, text.length * CAPTION_EM))));

// ---- line chart ----

type Shape = LineSpec["shape"];

// Height (0 bottom .. 1 top) at x (0 left .. 1 right).
const SHAPES: Record<Shape, (x: number) => number> = {
  climb: (x) => 0.08 + 0.84 * Math.pow(x, 2.6), // slow, then steep
  spike: (x) => 0.14 + 0.02 * Math.sin(x * 13) + 0.74 / (1 + Math.exp(-(x - 0.72) * 28)), // flat, then a jump
  swing: (x) => 0.45 + 0.22 * Math.sin(2 * Math.PI * 1.25 * x), // up, down, up again (ends on a peak)
  drop: (x) => 0.9 - 0.68 * Math.pow(x, 1.5), // falls
};
// Where the dotted target line sits, per shape.
const TARGET: Record<Shape, number> = { climb: 0.6, spike: 0.6, swing: 0.3, drop: 0.6 };
// End label above the line's end when the line finishes high, below when low.
const ENDS_HIGH: Record<Shape, boolean> = { climb: true, spike: true, swing: true, drop: false };

const STROKE = 14;
const PILL_ROOM = 104; // space kept clear above/below the plot for the end pill
const STEPS = 72;

const LineChart: React.FC<{ spec: LineSpec; w: number; h: number; id: string }> = ({ spec, w, h, id }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const f = SHAPES[spec.shape] ?? SHAPES.climb;
  const high = ENDS_HIGH[spec.shape] ?? true;
  const labels = spec.labels ?? {};
  const endLabel = labels.end?.trim();
  const targetLabel = labels.target?.trim();

  // plot rectangle inside the chart area
  const right = STROKE + 6; // the end dot sticks out a little
  const top = high && endLabel ? PILL_ROOM : STROKE;
  const bottom = !high && endLabel ? PILL_ROOM : STROKE;
  const plotW = w - right;
  const plotH = h - top - bottom;
  const X = (x: number) => x * plotW;
  const Y = (y: number) => top + (1 - y) * plotH;
  const baseY = h - 2;

  const pts = Array.from({ length: STEPS + 1 }, (_, i) => {
    const x = i / STEPS;
    return [X(x), Y(f(x))] as const;
  });
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${X(1).toFixed(1)},${baseY} L0,${baseY} Z`;

  const start = Math.round(CLIP_LOOK.enterFrames * 0.5);
  const drawFrames = Math.max(1, Math.round(CLIP_LOOK.chart.drawSeconds * fps));
  const done = start + drawFrames;
  const drawn = interpolate(frame, [start, done], [0, 1], { ...CLAMP, easing: Easing.bezier(0.45, 0, 0.25, 1) });
  const areaIn = interpolate(frame, [done - 6, done + 10], [0, 1], CLAMP);
  const endPop = spring({ frame: frame - done, fps, config: { mass: 0.5, stiffness: 200, damping: 11 } });
  const targetIn = interpolate(frame, [start, start + 10], [0, 1], CLAMP);

  const [ex, ey] = pts[pts.length - 1];

  // target line + label at its left end: the label goes on the side of the
  // dotted line the curve stays away from under the label, so they never cross
  const ty = Y(TARGET[spec.shape] ?? 0.6);
  const targetSize = 34;
  const labelW = (targetLabel?.length ?? 0) * targetSize * CAPTION_EM + 24;
  const underLabel = pts.slice(0, Math.ceil((labelW / plotW) * STEPS) + 2).map(([, y]) => y);
  const labelBelow = Math.max(...underLabel) < ty; // curve stays above the target there -> label under it

  const pillSize = 40;
  const pillH = pillSize * 1.15 + 28;

  return (
    <div style={{ position: "relative", width: w, height: h }}>
      <svg width={w} height={h} style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }}>
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={PURPLE} stopOpacity={0.32} />
            <stop offset="1" stopColor={PURPLE} stopOpacity={0} />
          </linearGradient>
        </defs>
        <line x1={0} y1={baseY} x2={w} y2={baseY} stroke={GREY} strokeWidth={4} strokeLinecap="round" />
        {targetLabel ? (
          <line
            x1={0}
            y1={ty}
            x2={w}
            y2={ty}
            stroke={GREY}
            strokeWidth={5}
            strokeLinecap="round"
            strokeDasharray="0.1 16"
            opacity={targetIn}
          />
        ) : null}
        <path d={area} fill={`url(#${id}-fill)`} opacity={areaIn} />
        <path
          d={line}
          fill="none"
          stroke={PURPLE}
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray="1 1"
          strokeDashoffset={1 - drawn}
          opacity={drawn > 0 ? 1 : 0}
        />
        {endPop > 0.01 ? (
          <circle cx={ex} cy={ey} r={18 * endPop} fill={PURPLE} stroke="#fff" strokeWidth={6} />
        ) : null}
      </svg>
      {targetLabel ? (
        <div
          style={{
            position: "absolute",
            left: 4,
            top: labelBelow ? ty + 14 : ty - targetSize * 1.2 - 12,
            fontFamily: CAPTION_FONT,
            fontWeight: 500,
            fontSize: targetSize,
            lineHeight: 1.2,
            color: GREY_DARK,
            whiteSpace: "nowrap",
            opacity: targetIn,
          }}
        >
          {targetLabel}
        </div>
      ) : null}
      {endLabel ? (
        <div
          style={{
            position: "absolute",
            right: Math.max(0, w - ex - 18),
            top: high ? ey - 34 - pillH : ey + 34,
            height: pillH,
            padding: "0 28px",
            borderRadius: pillH / 2,
            backgroundColor: PURPLE,
            color: "#fff",
            fontFamily: CAPTION_FONT,
            fontWeight: 600,
            fontSize: pillSize,
            lineHeight: `${pillH}px`,
            whiteSpace: "nowrap",
            opacity: Math.min(1, endPop * 1.5),
            transform: `scale(${0.6 + 0.4 * endPop})`,
            transformOrigin: high ? "100% 100%" : "100% 0%",
          }}
        >
          {endLabel}
        </div>
      ) : null}
    </div>
  );
};

// ---- bars ----

const BarsChart: React.FC<{ spec: BarsSpec; w: number; h: number }> = ({ spec, w, h }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const items = spec.items.slice(0, 5);
  const n = Math.max(1, items.length);
  const gap = n > 3 ? 36 : 56;
  const barW = Math.min(170, (w - gap * (n - 1)) / n);
  const groupW = barW * n + gap * (n - 1);
  const left0 = (w - groupW) / 2;
  const labelH = 72;
  const barsH = h - labelH - 8;
  const max = Math.max(...items.map((it) => it.value), 1e-9);
  const tallest = items.findIndex((it) => it.value === max);
  const radius = Math.min(20, barW / 4);

  return (
    <div style={{ position: "relative", width: w, height: h }}>
      <div
        style={{ position: "absolute", left: 0, top: barsH, width: w, height: 4, borderRadius: 2, backgroundColor: GREY }}
      />
      {items.map((it, i) => {
        const at = toFrame(Number.isFinite(it.at) ? it.at : 0.3 + i * CLIP_LOOK.chart.stagger, fps);
        const grow = spring({ frame: frame - at, fps, config: { mass: 0.8, stiffness: 120, damping: 14 } });
        const labelIn = interpolate(frame - at, [0, 8], [0, 1], CLAMP);
        const full = Math.max(radius, (it.value / max) * (barsH - 8));
        const x = left0 + i * (barW + gap);
        const labelW = barW + gap - 8;
        const size = fitLine(it.label, labelW, 46, 28);
        return (
          <React.Fragment key={i}>
            <div
              style={{
                position: "absolute",
                left: x,
                top: barsH - full * grow,
                width: barW,
                height: Math.max(0, full * grow),
                borderRadius: `${radius}px ${radius}px 0 0`,
                backgroundColor: i === tallest ? PURPLE : GREY_PURPLE,
              }}
            />
            <div
              style={{
                position: "absolute",
                left: x + barW / 2 - labelW / 2,
                top: barsH + 16,
                width: labelW,
                textAlign: "center",
                fontFamily: CAPTION_FONT,
                fontWeight: 600,
                fontSize: size,
                lineHeight: 1.1,
                color: DARK,
                whiteSpace: "nowrap",
                opacity: labelIn,
              }}
            >
              {it.label}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};

// ---- list ----

const ListChart: React.FC<{ spec: ListSpec; w: number; h: number }> = ({ spec, w, h }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const items = spec.items.slice(0, 5);
  const n = Math.max(1, items.length);
  const rowH = Math.min(132, h / n);
  const d = Math.round(Math.min(84, rowH * 0.7)); // check circle diameter
  const textX = d + 32;
  const maxSize = Math.round(Math.min(64, rowH * 0.56));
  const top0 = (h - rowH * n) / 2; // rows centred in the area

  return (
    <div style={{ position: "relative", width: w, height: h }}>
      {items.map((it, i) => {
        const at = toFrame(Number.isFinite(it.at) ? it.at : 0.3 + i * CLIP_LOOK.chart.stagger, fps);
        const local = frame - at;
        if (local < 0) return null;
        const pop = spring({ frame: local, fps, config: { mass: 0.5, stiffness: 200, damping: 10 } });
        const tick = interpolate(local, [3, 10], [0, 1], { ...CLAMP, easing: Easing.out(Easing.quad) });
        const slide = spring({ frame: local - 3, fps, config: { damping: 200 }, durationInFrames: 10 });
        const size = fitLine(it.text, w - textX, maxSize, 40);
        const top = top0 + i * rowH + (rowH - d) / 2;
        return (
          <React.Fragment key={i}>
            <svg
              width={d}
              height={d}
              viewBox="0 0 100 100"
              style={{
                position: "absolute",
                left: 0,
                top,
                transform: `scale(${pop})`,
                opacity: Math.min(1, local / 2),
              }}
            >
              <circle cx={50} cy={50} r={50} fill={PURPLE} />
              <path
                d="M28,52 L44,67 L73,35"
                fill="none"
                stroke="#fff"
                strokeWidth={11}
                strokeLinecap="round"
                strokeLinejoin="round"
                pathLength={1}
                strokeDasharray="1 1"
                strokeDashoffset={1 - tick}
              />
            </svg>
            <div
              style={{
                position: "absolute",
                left: textX,
                top: top0 + i * rowH,
                width: w - textX,
                height: rowH,
                display: "flex",
                alignItems: "center",
                fontFamily: CAPTION_FONT,
                fontWeight: 600,
                fontSize: size,
                lineHeight: 1.05,
                color: DARK,
                opacity: slide,
                transform: `translateX(${-48 * (1 - slide)}px)`,
              }}
            >
              {it.text}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};

// ---- the card ----

export const ChartScreen: React.FC<{ screen: Chart; frames: number }> = ({ screen, frames }) => {
  const { box, chart } = screen;
  const innerW = box.w - 2 * PAD;
  const title = screen.title.toUpperCase();
  const fit = fitTitle(title, innerW);
  const titleH = fit.lines * fit.size * TITLE_LINE;
  const areaTop = PAD + titleH + ACCENT.gap + ACCENT.h + TITLE_GAP;
  const areaH = Math.max(60, box.h - areaTop - PAD);
  const id = `chart-${Math.round(screen.outStart * 1000)}`;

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
            borderRadius: CLIP_LOOK.chart.radius,
            backgroundColor: "#fff",
            overflow: "hidden",
          }}
        >
          {/* title, with the red bar right under its last line (in flow, so an
              over-estimated line count only widens the gap above the chart) */}
          <div style={{ position: "absolute", left: PAD, top: PAD, width: innerW }}>
            <div
              style={{
                fontFamily: TITLE_FONT,
                fontWeight: 800,
                fontSize: fit.size,
                lineHeight: TITLE_LINE,
                color: DARK,
                textWrap: "balance",
              }}
            >
              {title}
            </div>
            <div
              style={{
                marginTop: ACCENT.gap,
                width: ACCENT.w,
                height: ACCENT.h,
                borderRadius: ACCENT.h / 2,
                backgroundColor: RED,
              }}
            />
          </div>
          <div style={{ position: "absolute", left: PAD, top: areaTop, width: innerW, height: areaH }}>
            {chart.kind === "line" ? (
              <LineChart spec={chart} w={innerW} h={areaH} id={id} />
            ) : chart.kind === "bars" ? (
              <BarsChart spec={chart} w={innerW} h={areaH} />
            ) : (
              <ListChart spec={chart} w={innerW} h={areaH} />
            )}
          </div>
        </div>
      </ScreenEnter>
    </AbsoluteFill>
  );
};
