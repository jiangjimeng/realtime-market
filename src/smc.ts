// Smart Money Concepts [LuxAlgo] — JS reimplementation for TradeCanvas.
//
// Original: LuxAlgo "Smart Money Concepts" Pine Script v5,
// © LuxAlgo, licensed CC BY-NC-SA 4.0
// (https://creativecommons.org/licenses/by-nc-sa/4.0/).
// Pine cannot run in this space, so the logic is reimplemented here from the
// source the user supplied, keeping LuxAlgo's attribution and defaults.
// Personal, non-commercial use. Not affiliated with LuxAlgo or TradingView.
//
// Implemented: internal (5) & swing (50) structure BOS/CHoCH, internal &
// swing order blocks (ATR/range volatility parsing, High/Low or Close
// mitigation), EQH/EQL, Strong/Weak High/Low, swing points HH/HL/LH/LL,
// FVG, premium/equilibrium/discount zones, previous day/week/month levels,
// Historical/Present mode.
// Defaults are the user's own TradingView settings (screenshots
// 2026-12-23): Historical, internal structure OFF, swing structure ON,
// internal + swing order blocks 5 each, EQH/EQL on (3 / 0.1), Strong/Weak
// on, FVG on (auto threshold, extend 20), swing points / MTF levels /
// premium-discount zones off, label sizes small.
// Not implemented: monochrome style, trend candle coloring, Pine alerts,
// FVG on a separate timeframe (uses chart timeframe, the Pine default).
import { IndicatorBase } from "@tradecanvas/chart";
import type {
  DataSeries,
  IndicatorConfig,
  IndicatorDescriptor,
  IndicatorDrawing,
  IndicatorOutput,
} from "@tradecanvas/chart";

const GREEN = "#089981";
const RED = "#f23645";
const BLUE = "#2157f3";
const GRAY = "#878b94";

const BULLISH = 1;
const BEARISH = -1;

interface SmcParams {
  mode: string;
  showInternal: boolean;
  internalSize: number;
  internalLabelSize: string;
  swingLabelSize: string;
  showSwing: boolean;
  swingSize: number;
  showSwingPoints: boolean;
  showStrongWeak: boolean;
  showInternalOB: boolean;
  internalOBCount: number;
  showSwingOB: boolean;
  swingOBCount: number;
  obFilter: string;
  obMitigation: string;
  confluenceFilter: boolean;
  showEQ: boolean;
  eqLength: number;
  eqThreshold: number;
  eqLabelSize: string;
  showFVG: boolean;
  fvgAutoThreshold: boolean;
  fvgExtend: number;
  showZones: boolean;
  showDaily: boolean;
  showWeekly: boolean;
  showMonthly: boolean;
}

const DEFAULTS: SmcParams = {
  mode: "Historical",
  showInternal: false,
  internalSize: 5,
  internalLabelSize: "small",
  swingLabelSize: "small",
  showSwing: true,
  swingSize: 50,
  showSwingPoints: false,
  showStrongWeak: true,
  showInternalOB: true,
  internalOBCount: 5,
  showSwingOB: true,
  swingOBCount: 5,
  obFilter: "Atr",
  obMitigation: "High/Low",
  confluenceFilter: false,
  showEQ: true,
  eqLength: 3,
  eqThreshold: 0.1,
  eqLabelSize: "small",
  showFVG: true,
  fvgAutoThreshold: true,
  fvgExtend: 20,
  showZones: false,
  showDaily: false,
  showWeekly: false,
  showMonthly: false,
};

function readParams(config: IndicatorConfig): SmcParams {
  const p = config.params ?? {};
  const bool = (k: keyof SmcParams) =>
    typeof p[k] === "boolean" ? (p[k] as boolean) : (DEFAULTS[k] as boolean);
  const num = (k: keyof SmcParams, min: number, max: number) => {
    const v = typeof p[k] === "number" ? (p[k] as number) : (DEFAULTS[k] as number);
    return Math.min(max, Math.max(min, v));
  };
  const str = (k: keyof SmcParams) =>
    typeof p[k] === "string" ? (p[k] as string) : (DEFAULTS[k] as string);
  return {
    mode: str("mode"),
    showInternal: bool("showInternal"),
    internalSize: Math.round(num("internalSize", 2, 50)),
    internalLabelSize: str("internalLabelSize"),
    swingLabelSize: str("swingLabelSize"),
    showSwing: bool("showSwing"),
    swingSize: Math.round(num("swingSize", 5, 200)),
    showSwingPoints: bool("showSwingPoints"),
    showStrongWeak: bool("showStrongWeak"),
    showInternalOB: bool("showInternalOB"),
    internalOBCount: Math.round(num("internalOBCount", 1, 20)),
    showSwingOB: bool("showSwingOB"),
    swingOBCount: Math.round(num("swingOBCount", 1, 20)),
    obFilter: str("obFilter"),
    obMitigation: str("obMitigation"),
    confluenceFilter: bool("confluenceFilter"),
    showEQ: bool("showEQ"),
    eqLength: Math.round(num("eqLength", 1, 20)),
    eqThreshold: num("eqThreshold", 0, 0.5),
    eqLabelSize: str("eqLabelSize"),
    showFVG: bool("showFVG"),
    fvgAutoThreshold: bool("fvgAutoThreshold"),
    fvgExtend: Math.round(num("fvgExtend", 0, 100)),
    showZones: bool("showZones"),
    showDaily: bool("showDaily"),
    showWeekly: bool("showWeekly"),
    showMonthly: bool("showMonthly"),
  };
}

interface Pivot {
  level: number | null;
  lastLevel: number | null;
  crossed: boolean;
  barIndex: number;
}

const newPivot = (): Pivot => ({ level: null, lastLevel: null, crossed: false, barIndex: 0 });

interface OrderBlock {
  barHigh: number;
  barLow: number;
  barIndex: number;
  bias: number;
}

interface FairValueGap {
  top: number;
  bottom: number;
  bias: number;
  leftBar: number;
  rightBar: number;
}

/** Rolling extreme of window `size` ending at i (inclusive); NaN before full. */
function rollingExtreme(values: number[], size: number, isMax: boolean): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  const deque: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? NaN;
    while (deque.length && (deque[0] ?? -1) <= i - size) deque.shift();
    while (deque.length) {
      const last = values[deque[deque.length - 1] ?? 0] ?? NaN;
      if (isMax ? last <= v : last >= v) deque.pop();
      else break;
    }
    deque.push(i);
    if (i >= size - 1) out[i] = values[deque[0] ?? i] ?? NaN;
  }
  return out;
}

/** Pine ta.atr(200): Wilder RMA of true range, seeded by SMA, NaN before. */
function atr200(bars: DataSeries): number[] {
  const len = 200;
  const out = new Array<number>(bars.length).fill(NaN);
  let sum = 0;
  let prevClose: number | null = null;
  let rma = NaN;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (!b) continue;
    const tr =
      prevClose == null
        ? b.high - b.low
        : Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose));
    prevClose = b.close;
    if (i < len) {
      sum += tr;
      if (i === len - 1) {
        rma = sum / len;
        out[i] = rma;
      }
    } else {
      rma = (rma * (len - 1) + tr) / len;
      out[i] = rma;
    }
  }
  return out;
}

type Cat =
  | "intBull"
  | "intBear"
  | "swingBull"
  | "swingBear"
  | "eqH"
  | "eqL"
  | "swingPoint";

interface CatDrawing {
  cat: Cat;
  drawings: IndicatorDrawing[];
}

function calculateSmc(data: DataSeries, config: IndicatorConfig): IndicatorOutput {
  const params = readParams(config);
  const n = data.length;
  const drawings: IndicatorDrawing[] = [];
  if (n === 0) return { values: new Map(), drawings };

  const highs = data.map((b) => b.high);
  const lows = data.map((b) => b.low);
  const atr = atr200(data);

  // Volatility measure + parsed highs/lows (high-volatility bars swap).
  let cumTr = 0;
  let prevClose: number | null = null;
  const parsedHighs = new Array<number>(n);
  const parsedLows = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const b = data[i];
    if (!b) continue;
    const tr =
      prevClose == null
        ? b.high - b.low
        : Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose));
    prevClose = b.close;
    cumTr += tr;
    const vol =
      params.obFilter === "Atr" ? (atr[i] ?? NaN) : i > 0 ? cumTr / i : NaN;
    const highVol = Number.isFinite(vol) && b.high - b.low >= 2 * vol;
    parsedHighs[i] = highVol ? b.low : b.high;
    parsedLows[i] = highVol ? b.high : b.low;
  }

  // Leg trackers (Pine leg(size) per call site).
  const makeLeg = (size: number) => {
    const rollHigh = rollingExtreme(highs, size, true);
    const rollLow = rollingExtreme(lows, size, false);
    let leg = 0;
    return {
      step(i: number): { pivotHigh: boolean; pivotLow: boolean } {
        const prev = leg;
        if (i >= size) {
          const c = i - size;
          if ((highs[c] ?? NaN) > (rollHigh[i] ?? NaN)) leg = 0;
          else if ((lows[c] ?? NaN) < (rollLow[i] ?? NaN)) leg = 1;
        }
        const change = leg - prev;
        return { pivotHigh: change === -1, pivotLow: change === 1 };
      },
    };
  };
  const swingLeg = makeLeg(params.swingSize);
  const internalLeg = makeLeg(params.internalSize);
  const equalLeg = makeLeg(params.eqLength);

  const swingHigh = newPivot();
  const swingLow = newPivot();
  const internalHigh = newPivot();
  const internalLow = newPivot();
  const equalHigh = newPivot();
  const equalLow = newPivot();
  let swingBias = 0;
  let internalBias = 0;

  // Trailing extremes (Strong/Weak + zones).
  const trailing = {
    top: NaN,
    bottom: NaN,
    barIndex: -1,
    lastTopBar: -1,
    lastBottomBar: -1,
  };

  const catDrawings: CatDrawing[] = [];
  const internalOBs: OrderBlock[] = [];
  const swingOBs: OrderBlock[] = [];
  const fvgs: FairValueGap[] = [];
  let cumAbsDelta = 0;

  const labelPx = (size: string) => (size === "tiny" ? 9 : size === "normal" ? 13 : 11);
  const textLabel = (
    bar: number,
    value: number,
    text: string,
    color: string,
    position: "above" | "below" | "left" | "right",
    size: number,
  ): IndicatorDrawing => ({
    kind: "label",
    at: { bar, value },
    text,
    position,
    style: "text",
    textColor: color,
    size,
    bold: true,
  });

  const getCurrentStructure = (
    kind: "swing" | "internal" | "equal",
    size: number,
    i: number,
  ) => {
    const leg = kind === "swing" ? swingLeg : kind === "internal" ? internalLeg : equalLeg;
    const { pivotHigh, pivotLow } = leg.step(i);
    if (!pivotHigh && !pivotLow) return;
    const c = i - size;
    if (pivotLow) {
      const pivot = kind === "equal" ? equalLow : kind === "internal" ? internalLow : swingLow;
      const level = lows[c] ?? NaN;
      if (
        kind === "equal" &&
        pivot.level != null &&
        Number.isFinite(atr[i]) &&
        Math.abs(pivot.level - level) < params.eqThreshold * (atr[i] ?? 0)
      ) {
        catDrawings.push({
          cat: "eqL",
          drawings: [
            {
              kind: "line",
              from: { bar: pivot.barIndex, value: pivot.level },
              to: { bar: c, value: level },
              color: GREEN,
              lineStyle: "dotted",
            },
            textLabel(Math.round(0.5 * (pivot.barIndex + c)), level, "EQL", GREEN, "below", labelPx(params.eqLabelSize)),
          ],
        });
      }
      pivot.lastLevel = pivot.level;
      pivot.level = level;
      pivot.crossed = false;
      pivot.barIndex = c;
      if (kind === "swing") {
        trailing.bottom = level;
        trailing.barIndex = c;
        trailing.lastBottomBar = c;
        if (params.showSwingPoints) {
          catDrawings.push({
            cat: "swingPoint",
            drawings: [
              textLabel(
                c,
                level,
                pivot.lastLevel != null && level < pivot.lastLevel ? "LL" : "HL",
                GREEN,
                "below",
                11,
              ),
            ],
          });
        }
      }
    } else {
      const pivot = kind === "equal" ? equalHigh : kind === "internal" ? internalHigh : swingHigh;
      const level = highs[c] ?? NaN;
      if (
        kind === "equal" &&
        pivot.level != null &&
        Number.isFinite(atr[i]) &&
        Math.abs(pivot.level - level) < params.eqThreshold * (atr[i] ?? 0)
      ) {
        catDrawings.push({
          cat: "eqH",
          drawings: [
            {
              kind: "line",
              from: { bar: pivot.barIndex, value: pivot.level },
              to: { bar: c, value: level },
              color: RED,
              lineStyle: "dotted",
            },
            textLabel(Math.round(0.5 * (pivot.barIndex + c)), level, "EQH", RED, "above", labelPx(params.eqLabelSize)),
          ],
        });
      }
      pivot.lastLevel = pivot.level;
      pivot.level = level;
      pivot.crossed = false;
      pivot.barIndex = c;
      if (kind === "swing") {
        trailing.top = level;
        trailing.barIndex = c;
        trailing.lastTopBar = c;
        if (params.showSwingPoints) {
          catDrawings.push({
            cat: "swingPoint",
            drawings: [
              textLabel(
                c,
                level,
                pivot.lastLevel != null && level > pivot.lastLevel ? "HH" : "LH",
                RED,
                "above",
                11,
              ),
            ],
          });
        }
      }
    }
  };

  const storeOrderBlock = (pivot: Pivot, internal: boolean, bias: number, i: number) => {
    if (internal ? !params.showInternalOB : !params.showSwingOB) return;
    const from = Math.max(0, pivot.barIndex);
    if (from >= i) return;
    let idx = from;
    if (bias === BEARISH) {
      let best = -Infinity;
      for (let k = from; k < i; k++) {
        const v = parsedHighs[k] ?? NaN;
        if (v > best) {
          best = v;
          idx = k;
        }
      }
    } else {
      let best = Infinity;
      for (let k = from; k < i; k++) {
        const v = parsedLows[k] ?? NaN;
        if (v < best) {
          best = v;
          idx = k;
        }
      }
    }
    const blocks = internal ? internalOBs : swingOBs;
    if (blocks.length >= 100) blocks.pop();
    blocks.unshift({
      barHigh: parsedHighs[idx] ?? NaN,
      barLow: parsedLows[idx] ?? NaN,
      barIndex: idx,
      bias,
    });
  };

  const displayStructure = (
    internal: boolean,
    i: number,
    prevLevels: { swingHigh: number | null; swingLow: number | null; internalHigh: number | null; internalLow: number | null },
  ) => {
    const bar = data[i];
    const prevBar = data[i - 1];
    if (!bar || !prevBar) return;
    let bullishBar = true;
    let bearishBar = true;
    if (params.confluenceFilter) {
      // Upper wick vs lower wick. (The Pine source writes
      // math.min(close, open - low), mixing a price with a price
      // difference; the intended lower-wick comparison is used here.)
      const upperWick = bar.high - Math.max(bar.close, bar.open);
      const lowerWick = Math.min(bar.close, bar.open) - bar.low;
      bullishBar = upperWick > lowerWick;
      bearishBar = upperWick < lowerWick;
    }
    const lineStyle = internal ? "dashed" : "solid";
    const labelSize = labelPx(internal ? params.internalLabelSize : params.swingLabelSize);

    // Bullish break of pivot high.
    {
      const pivot = internal ? internalHigh : swingHigh;
      const prevLevel = internal ? prevLevels.internalHigh : prevLevels.swingHigh;
      const extra = internal
        ? internalHigh.level != null && internalHigh.level !== swingHigh.level && bullishBar
        : true;
      if (
        pivot.level != null &&
        prevLevel != null &&
        prevBar.close <= prevLevel &&
        bar.close > pivot.level &&
        !pivot.crossed &&
        extra
      ) {
        const bias = internal ? internalBias : swingBias;
        const tag = bias === BEARISH ? "CHoCH" : "BOS";
        pivot.crossed = true;
        if (internal) internalBias = BULLISH;
        else swingBias = BULLISH;
        if (internal ? params.showInternal : params.showSwing) {
          catDrawings.push({
            cat: internal ? "intBull" : "swingBull",
            drawings: [
              {
                kind: "line",
                from: { bar: pivot.barIndex, value: pivot.level },
                to: { bar: i, value: pivot.level },
                color: GREEN,
                lineStyle,
              },
              textLabel(
                Math.round(0.5 * (pivot.barIndex + i)),
                pivot.level,
                tag,
                GREEN,
                "above",
                labelSize,
              ),
            ],
          });
        }
        storeOrderBlock(pivot, internal, BULLISH, i);
      }
    }
    // Bearish break of pivot low.
    {
      const pivot = internal ? internalLow : swingLow;
      const prevLevel = internal ? prevLevels.internalLow : prevLevels.swingLow;
      const extra = internal
        ? internalLow.level != null && internalLow.level !== swingLow.level && bearishBar
        : true;
      if (
        pivot.level != null &&
        prevLevel != null &&
        prevBar.close >= prevLevel &&
        bar.close < pivot.level &&
        !pivot.crossed &&
        extra
      ) {
        const bias = internal ? internalBias : swingBias;
        const tag = bias === BULLISH ? "CHoCH" : "BOS";
        pivot.crossed = true;
        if (internal) internalBias = BEARISH;
        else swingBias = BEARISH;
        if (internal ? params.showInternal : params.showSwing) {
          catDrawings.push({
            cat: internal ? "intBear" : "swingBear",
            drawings: [
              {
                kind: "line",
                from: { bar: pivot.barIndex, value: pivot.level },
                to: { bar: i, value: pivot.level },
                color: RED,
                lineStyle,
              },
              textLabel(
                Math.round(0.5 * (pivot.barIndex + i)),
                pivot.level,
                tag,
                RED,
                "below",
                labelSize,
              ),
            ],
          });
        }
        storeOrderBlock(pivot, internal, BEARISH, i);
      }
    }
  };

  const deleteOrderBlocks = (internal: boolean, i: number) => {
    const bar = data[i];
    if (!bar) return;
    const blocks = internal ? internalOBs : swingOBs;
    const bearSource = params.obMitigation === "Close" ? bar.close : bar.high;
    const bullSource = params.obMitigation === "Close" ? bar.close : bar.low;
    // Pine removes during for-in iteration, skipping the next element;
    // replicate that quirk.
    for (let idx = 0; idx < blocks.length; idx++) {
      const ob = blocks[idx];
      if (!ob) continue;
      const crossed =
        (bearSource > ob.barHigh && ob.bias === BEARISH) ||
        (bullSource < ob.barLow && ob.bias === BULLISH);
      if (crossed) blocks.splice(idx, 1);
    }
  };

  for (let i = 0; i < n; i++) {
    const bar = data[i];
    if (!bar) continue;
    const prevLevels = {
      swingHigh: swingHigh.level,
      swingLow: swingLow.level,
      internalHigh: internalHigh.level,
      internalLow: internalLow.level,
    };

    if (params.showStrongWeak || params.showZones) {
      if (Number.isFinite(trailing.top)) {
        trailing.top = Math.max(bar.high, trailing.top);
        if (trailing.top === bar.high) trailing.lastTopBar = i;
      }
      if (Number.isFinite(trailing.bottom)) {
        trailing.bottom = Math.min(bar.low, trailing.bottom);
        if (trailing.bottom === bar.low) trailing.lastBottomBar = i;
      }
    }

    if (params.showFVG) {
      for (let idx = 0; idx < fvgs.length; idx++) {
        const f = fvgs[idx];
        if (!f) continue;
        if (
          (bar.low < f.bottom && f.bias === BULLISH) ||
          (bar.high > f.top && f.bias === BEARISH)
        ) {
          fvgs.splice(idx, 1);
        }
      }
    }

    getCurrentStructure("swing", params.swingSize, i);
    getCurrentStructure("internal", params.internalSize, i);
    if (params.showEQ) getCurrentStructure("equal", params.eqLength, i);

    if (params.showInternal || params.showInternalOB) displayStructure(true, i, prevLevels);
    if (params.showSwing || params.showSwingOB || params.showStrongWeak)
      displayStructure(false, i, prevLevels);

    if (params.showInternalOB) deleteOrderBlocks(true, i);
    if (params.showSwingOB) deleteOrderBlocks(false, i);

    if (params.showFVG && i >= 2) {
      const prev = data[i - 1];
      const prev2 = data[i - 2];
      if (prev && prev2 && prev.open !== 0) {
        const deltaPct = (prev.close - prev.open) / (prev.open * 100);
        cumAbsDelta += Math.abs(deltaPct);
        const threshold = params.fvgAutoThreshold && i > 0 ? (cumAbsDelta / i) * 2 : 0;
        if (bar.low > prev2.high && prev.close > prev2.high && deltaPct > threshold) {
          fvgs.unshift({
            top: bar.low,
            bottom: prev2.high,
            bias: BULLISH,
            leftBar: i - 1,
            rightBar: i + params.fvgExtend,
          });
        } else if (bar.high < prev2.low && prev.close < prev2.low && -deltaPct > threshold) {
          fvgs.unshift({
            top: prev2.low,
            bottom: bar.high,
            bias: BEARISH,
            leftBar: i - 1,
            rightBar: i + params.fvgExtend,
          });
        }
      }
    }
  }

  const last = n - 1;

  // Structure / EQ / swing-point drawings (Present keeps latest per category).
  let kept = catDrawings;
  if (params.mode === "Present") {
    const seen = new Set<Cat>();
    kept = [];
    for (let i = catDrawings.length - 1; i >= 0; i--) {
      const cd = catDrawings[i];
      if (!cd || seen.has(cd.cat)) continue;
      seen.add(cd.cat);
      kept.unshift(cd);
    }
  } else if (kept.length > 450) {
    kept = kept.slice(kept.length - 450);
  }
  for (const cd of kept) drawings.push(...cd.drawings);

  // Premium / equilibrium / discount zones (under OB boxes).
  if (
    params.showZones &&
    Number.isFinite(trailing.top) &&
    Number.isFinite(trailing.bottom) &&
    trailing.barIndex >= 0
  ) {
    const { top, bottom } = trailing;
    const midBar = Math.round(0.5 * (trailing.barIndex + last));
    const zone = (
      zoneTop: number,
      zoneBottom: number,
      fill: string,
      tag: string,
      tagColor: string,
      labelBar: number,
      labelValue: number,
      pos: "above" | "below" | "left",
    ) => {
      drawings.push({
        kind: "box",
        from: { bar: trailing.barIndex, value: zoneTop },
        to: { bar: last, value: zoneBottom },
        color: "transparent",
        fill,
      });
      drawings.push(textLabel(labelBar, labelValue, tag, tagColor, pos, 11));
    };
    zone(top, 0.95 * top + 0.05 * bottom, "rgba(242,54,69,0.2)", "Premium", RED, midBar, top, "above");
    const eq = (top + bottom) / 2;
    zone(
      0.525 * top + 0.475 * bottom,
      0.525 * bottom + 0.475 * top,
      "rgba(135,139,148,0.2)",
      "Equilibrium",
      GRAY,
      last,
      eq,
      "left",
    );
    zone(0.95 * bottom + 0.05 * top, bottom, "rgba(8,153,129,0.2)", "Discount", GREEN, midBar, bottom, "below");
  }

  // Order block boxes.
  const drawBlocks = (blocks: OrderBlock[], count: number, internal: boolean) => {
    for (const ob of blocks.slice(0, count)) {
      const fill = internal
        ? ob.bias === BULLISH
          ? "rgba(49,121,245,0.2)"
          : "rgba(247,124,128,0.2)"
        : ob.bias === BULLISH
          ? "rgba(24,72,204,0.2)"
          : "rgba(178,40,51,0.2)";
      drawings.push({
        kind: "box",
        from: { bar: ob.barIndex, value: Math.max(ob.barHigh, ob.barLow) },
        to: { bar: last, value: Math.min(ob.barHigh, ob.barLow) },
        color: internal ? "transparent" : fill,
        fill,
        extend: "right",
        text: "OB",
        textColor: ob.bias === BULLISH ? "#7aa5ff" : "#ff9d9f",
        textSize: 9,
        align: "left",
        verticalAlign: "middle",
      });
    }
  };
  if (params.showInternalOB) drawBlocks(internalOBs, params.internalOBCount, true);
  if (params.showSwingOB) drawBlocks(swingOBs, params.swingOBCount, false);

  // FVG boxes (two halves, as the original).
  if (params.showFVG) {
    for (const f of fvgs.slice(0, 50)) {
      const color = f.bias === BULLISH ? "rgba(0,255,104,0.3)" : "rgba(255,0,8,0.3)";
      const mid = (f.top + f.bottom) / 2;
      drawings.push(
        {
          kind: "box",
          from: { bar: f.leftBar, value: f.top },
          to: { bar: f.rightBar, value: mid },
          color,
          fill: color,
        },
        {
          kind: "box",
          from: { bar: f.leftBar, value: mid },
          to: { bar: f.rightBar, value: f.bottom },
          color,
          fill: color,
        },
      );
    }
  }

  // Strong / Weak High / Low.
  if (params.showStrongWeak) {
    if (Number.isFinite(trailing.top) && trailing.lastTopBar >= 0) {
      drawings.push(
        {
          kind: "line",
          from: { bar: trailing.lastTopBar, value: trailing.top },
          to: { bar: last + 20, value: trailing.top },
          color: RED,
        },
        textLabel(
          last + 2,
          trailing.top,
          swingBias === BEARISH ? "Strong High" : "Weak High",
          RED,
          "above",
          9,
        ),
      );
    }
    if (Number.isFinite(trailing.bottom) && trailing.lastBottomBar >= 0) {
      drawings.push(
        {
          kind: "line",
          from: { bar: trailing.lastBottomBar, value: trailing.bottom },
          to: { bar: last + 20, value: trailing.bottom },
          color: GREEN,
        },
        textLabel(
          last + 2,
          trailing.bottom,
          swingBias === BULLISH ? "Strong Low" : "Weak Low",
          GREEN,
          "below",
          9,
        ),
      );
    }
  }

  // Previous day / week / month levels.
  const spacing =
    n >= 2 ? ((data[last]?.time ?? 0) - (data[last - 1]?.time ?? 0)) : 0;
  const levelSets: { show: boolean; kind: "D" | "W" | "M"; maxSpacing: number }[] = [
    { show: params.showDaily, kind: "D", maxSpacing: 20 * 3600_000 },
    { show: params.showWeekly, kind: "W", maxSpacing: 6 * 86400_000 },
    { show: params.showMonthly, kind: "M", maxSpacing: 27 * 86400_000 },
  ];
  for (const set of levelSets) {
    if (!set.show || spacing <= 0 || spacing >= set.maxSpacing) continue;
    const tz = config.exchangeTimeZone ?? "UTC";
    let fmt: Intl.DateTimeFormat;
    try {
      fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    } catch {
      fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    }
    const keyOf = (time: number): string => {
      const parts = fmt.formatToParts(new Date(time));
      const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
      const y = get("year");
      const m = get("month");
      const d = get("day");
      if (set.kind === "D") return `${y}-${m}-${d}`;
      if (set.kind === "M") return `${y}-${m}`;
      const date = new Date(Date.UTC(y, m - 1, d));
      const dow = (date.getUTCDay() + 6) % 7;
      date.setUTCDate(date.getUTCDate() - dow);
      return `w${date.getTime()}`;
    };
    const currentKey = keyOf(data[last]?.time ?? 0);
    let prevKey: string | null = null;
    let hi = -Infinity;
    let lo = Infinity;
    let hiBar = -1;
    let loBar = -1;
    for (let i = last; i >= 0; i--) {
      const b = data[i];
      if (!b) continue;
      const k = keyOf(b.time);
      if (k === currentKey) continue;
      if (prevKey == null) prevKey = k;
      if (k !== prevKey) break;
      if (b.high > hi) {
        hi = b.high;
        hiBar = i;
      }
      if (b.low < lo) {
        lo = b.low;
        loBar = i;
      }
    }
    if (prevKey != null && hiBar >= 0 && loBar >= 0) {
      drawings.push(
        {
          kind: "line",
          from: { bar: hiBar, value: hi },
          to: { bar: last + 20, value: hi },
          color: BLUE,
        },
        textLabel(last + 2, hi, `P${set.kind}H`, BLUE, "left", 11),
        {
          kind: "line",
          from: { bar: loBar, value: lo },
          to: { bar: last + 20, value: lo },
          color: BLUE,
        },
        textLabel(last + 2, lo, `P${set.kind}L`, BLUE, "left", 11),
      );
    }
  }

  return { values: new Map(), drawings };
}

class SmcIndicator extends IndicatorBase {
  descriptor: IndicatorDescriptor = {
    id: "luxalgo-smc",
    name: "Smart Money Concepts [LuxAlgo]",
    shortName: "SMC",
    placement: "overlay",
    category: { id: "luxalgo", label: "LuxAlgo" },
    defaultConfig: { ...DEFAULTS },
    plots: [],
    defaultStyle: { colors: [GREEN, RED] },
    inputs: {
      mode: {
        kind: "choice",
        label: "模式",
        options: [
          { value: "Historical", label: "历史结构" },
          { value: "Present", label: "仅最近结构" },
        ],
      },
      showInternal: { kind: "boolean", label: "内部结构 BOS/CHoCH" },
      internalSize: { kind: "int", label: "内部结构长度", min: 2, max: 50 },
      internalLabelSize: {
        kind: "choice",
        label: "内部标签大小",
        options: [
          { value: "tiny", label: "tiny" },
          { value: "small", label: "small" },
          { value: "normal", label: "normal" },
        ],
      },
      swingLabelSize: {
        kind: "choice",
        label: "摆动标签大小",
        options: [
          { value: "tiny", label: "tiny" },
          { value: "small", label: "small" },
          { value: "normal", label: "normal" },
        ],
      },
      showSwing: { kind: "boolean", label: "摆动结构 BOS/CHoCH" },
      swingSize: { kind: "int", label: "摆动长度", min: 5, max: 200 },
      showSwingPoints: { kind: "boolean", label: "摆动点 HH/HL/LH/LL" },
      showStrongWeak: { kind: "boolean", label: "强弱高低 Strong/Weak" },
      showInternalOB: { kind: "boolean", label: "内部订单块 OB" },
      internalOBCount: { kind: "int", label: "内部OB数量", min: 1, max: 20 },
      showSwingOB: { kind: "boolean", label: "摆动订单块 OB" },
      swingOBCount: { kind: "int", label: "摆动OB数量", min: 1, max: 20 },
      obFilter: {
        kind: "choice",
        label: "OB波动过滤",
        options: [
          { value: "Atr", label: "ATR" },
          { value: "Range", label: "累计均幅" },
        ],
      },
      obMitigation: {
        kind: "choice",
        label: "OB失效方式",
        options: [
          { value: "High/Low", label: "高低价穿过" },
          { value: "Close", label: "收盘穿过" },
        ],
      },
      confluenceFilter: { kind: "boolean", label: "汇合过滤" },
      showEQ: { kind: "boolean", label: "等高/等低 EQH/EQL" },
      eqLength: { kind: "int", label: "EQ确认K线", min: 1, max: 20 },
      eqThreshold: { kind: "number", label: "EQ阈值", min: 0, max: 0.5, step: 0.1 },
      eqLabelSize: {
        kind: "choice",
        label: "EQ标签大小",
        options: [
          { value: "tiny", label: "tiny" },
          { value: "small", label: "small" },
          { value: "normal", label: "normal" },
        ],
      },
      showFVG: { kind: "boolean", label: "FVG 公允价值缺口" },
      fvgAutoThreshold: { kind: "boolean", label: "FVG 自动阈值" },
      fvgExtend: { kind: "int", label: "FVG 延伸K线", min: 0, max: 100 },
      showZones: { kind: "boolean", label: "溢价/折扣区" },
      showDaily: { kind: "boolean", label: "前日高低 PDH/PDL" },
      showWeekly: { kind: "boolean", label: "前周高低 PWH/PWL" },
      showMonthly: { kind: "boolean", label: "前月高低 PMH/PML" },
    },
  };

  calculate(data: DataSeries, config: IndicatorConfig): IndicatorOutput {
    return calculateSmc(data, config);
  }
}

export const smcPlugin = new SmcIndicator();
