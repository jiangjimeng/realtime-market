// 实时行情平台 v2 — TradeCanvas (MIT, github.com/bonguynvan/tradecanvas)
// 专业图表引擎：76个画线工具、138个指标、完整TradingView式UI。
// 数据：BTC/ETH Coinbase实时，美股带时间戳；画线/自选/状态存空间，Muse可读。
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, X } from "lucide-react";
import { ChartWidget, registerWidgetLocale } from "@tradecanvas/chart/widget";
import { zh as ZH_MESSAGES } from "@tradecanvas/chart/widget/locales";
import type {
  Chart,
  DataFeed,
  DrawingState,
  OHLCBar,
  Quote,
  SymbolInfo,
  TimeFrame,
} from "@tradecanvas/chart";
import { api } from "./api";
import { smcPlugin } from "./smc";

registerWidgetLocale("zh", ZH_MESSAGES);

// TradingView desktop dark palette
const TV_DARK_THEME = {
  name: "dark",
  background: "#131722",
  text: "#d1d4dc",
  textSecondary: "#787b86",
  grid: "#1e222d",
  crosshair: "#758696",
  candleUp: "#089981",
  candleDown: "#f23645",
  candleUpWick: "#089981",
  candleDownWick: "#f23645",
  lineColor: "#2962ff",
  areaTopColor: "rgba(41, 98, 255, 0.28)",
  areaBottomColor: "rgba(41, 98, 255, 0)",
  volumeUp: "rgba(8, 153, 129, 0.5)",
  volumeDown: "rgba(242, 54, 69, 0.5)",
  axisLine: "#2a2e39",
  axisLabel: "#b2b5be",
  axisLabelBackground: "#2a2e39",
  font: {
    family:
      "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
    sizeSmall: 11,
    sizeMedium: 13,
    sizeLarge: 15,
  },
  shape: { tagRadius: 2 },
};

type OurTf = "3m" | "5m" | "15m" | "1h" | "4h" | "1d" | "1w" | "1mo";
const TF_MAP: Record<string, OurTf> = {
  "3m": "3m",
  "5m": "5m",
  "15m": "15m",
  "1h": "1h",
  "4h": "4h",
  "1d": "1d",
  "1w": "1w",
  "1M": "1mo",
};
const TF_SEC: Record<OurTf, number> = {
  "3m": 180,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800,
  "1mo": 2592000,
};

const NAMES: Record<string, string> = {
  "BTC-USD": "比特币 / 美元",
  "ETH-USD": "以太坊 / 美元",
  "SOL-USD": "Solana / 美元",
  "XRP-USD": "XRP / 美元",
  "DOGE-USD": "狗狗币 / 美元",
  AAPL: "苹果 Apple",
  NVDA: "英伟达 NVIDIA",
  TSLA: "特斯拉 Tesla",
  SPY: "标普500 ETF",
  QQQ: "纳指100 ETF",
  MSFT: "微软 Microsoft",
  AMZN: "亚马逊 Amazon",
  GOOGL: "谷歌 Alphabet",
  META: "Meta",
  AMD: "AMD",
  COIN: "Coinbase",
  MSTR: "MicroStrategy",
  BABA: "阿里巴巴",
  GLD: "黄金 ETF",
};

// Muse 的判断与关键位：服务端存最新一份（Muse 每小时研究后写回），
// 客户端轮询读取，标注状态按实时价现算——不再是写死的静态文字。
type LevelKind = "resistance" | "support" | "falsify" | "target";
interface JudgmentLevel {
  symbol: string;
  price: number;
  label: string;
  kind: LevelKind;
}
interface Judgment {
  headline: string;
  mainView: string;
  scenarios: string;
  falsification: string;
  shortTerm: string;
  levels: JudgmentLevel[];
  updatedAt: string;
  source: string;
}

const fmtPrice = (p: number) =>
  p >= 1000
    ? Math.round(p).toLocaleString("en-US")
    : p.toLocaleString("en-US", { maximumFractionDigits: p >= 10 ? 2 : 4 });

interface LevelStatus {
  text: string;
  color: string;
  crossed: boolean;
  distPct: number | null;
}

function levelStatus(level: JudgmentLevel, price: number | null | undefined): LevelStatus {
  const base = level.kind === "support" ? "#089981" : "#f23645";
  if (price == null || !Number.isFinite(price) || price <= 0) {
    return { text: "等现价", color: base, crossed: false, distPct: null };
  }
  const distPct = ((level.price - price) / price) * 100;
  const distText = `距现价 ${distPct >= 0 ? "+" : ""}${distPct.toFixed(1)}%`;
  if (level.kind === "support" && price <= level.price) {
    return { text: "已跌破", color: "#f23645", crossed: true, distPct };
  }
  if (level.kind !== "support" && price >= level.price) {
    return {
      text: level.kind === "falsify" ? "已触及·看周线收盘" : "已突破",
      color: level.kind === "falsify" ? "#f7b924" : "#089981",
      crossed: true,
      distPct,
    };
  }
  return {
    text: distText,
    color: Math.abs(distPct) <= 1 ? "#f7b924" : base,
    crossed: false,
    distPct,
  };
}

const isCrypto = (s: string) => s.includes("-");
const PRECISION: Record<string, number> = {
  "DOGE-USD": 5,
  "XRP-USD": 4,
  "ADA-USD": 4,
  "PEPE-USD": 8,
  "ARB-USD": 4,
  "OP-USD": 4,
  "SUI-USD": 4,
  "NEAR-USD": 3,
  "DOT-USD": 3,
  "ATOM-USD": 3,
};
const symbolInfo = (symbol: string): SymbolInfo => ({
  symbol,
  description: NAMES[symbol] ?? symbol,
  exchange: isCrypto(symbol) ? "Coinbase" : "NASDAQ",
  type: isCrypto(symbol) ? "crypto" : "stock",
  pricePrecision: PRECISION[symbol] ?? 2,
  timeZone: isCrypto(symbol) ? "Asia/Shanghai" : "America/New_York",
});

// ---- shared live price store (for saveState + judgment panel) ----
const lastPrices = new Map<string, number>();
const priceListeners = new Set<(symbol: string, price: number) => void>();
function notePrice(symbol: string, price: number) {
  if (!Number.isFinite(price)) return;
  lastPrices.set(symbol, price);
  for (const fn of priceListeners) fn(symbol, price);
}

// ---- data feed backed by our server actions ----
const barsCache = new Map<string, OHLCBar[]>();

async function fetchBars(symbol: string, tf: OurTf): Promise<OHLCBar[]> {
  const res = await api.getCandles({ symbol, timeframe: tf, force: false });
  if (res.error && res.candles.length === 0) throw new Error(res.error);
  const bars = res.candles.map((c) => ({
    time: c.time * 1000,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
  }));
  barsCache.set(`${symbol}|${tf}`, bars);
  if (barsCache.size > 24) {
    const oldest = barsCache.keys().next().value;
    if (oldest) barsCache.delete(oldest);
  }
  const last = bars[bars.length - 1];
  if (last) notePrice(symbol, last.close);
  return bars;
}

function bucketStart(nowMs: number, tf: OurTf): number {
  const sec = TF_SEC[tf];
  if (tf === "1w") {
    const d = new Date(nowMs);
    const dow = (d.getUTCDay() + 6) % 7;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow);
  }
  if (tf === "1mo") {
    const d = new Date(nowMs);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }
  return Math.floor(nowMs / 1000 / sec) * sec * 1000;
}

const feed: DataFeed = {
  name: "Muse行情源",
  supportedTimeframes: ["3m", "5m", "15m", "1h", "4h", "1d", "1w", "1M"] as TimeFrame[],
  pagesBack: true,

  async getBars(request) {
    const tf = TF_MAP[request.timeframe] ?? "1d";
    const key = `${request.symbol}|${tf}`;
    let bars = barsCache.get(key);
    if (!bars || request.before == null) {
      bars = await fetchBars(request.symbol, tf);
    }
    let out = bars;
    if (request.before != null) out = bars.filter((b) => b.time < request.before!);
    return out.slice(-request.countBack);
  },

  subscribeBars(request, subscriber) {
    const { symbol } = request;
    const tf = TF_MAP[request.timeframe] ?? "1d";
    let closed = false;
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let retryMs = 3000;
    let forming: OHLCBar | null = null;

    const applyPrice = (price: number) => {
      if (closed || !Number.isFinite(price)) return;
      notePrice(symbol, price);
      const start = bucketStart(Date.now(), tf);
      const cached = barsCache.get(`${symbol}|${tf}`);
      const lastCached = cached?.[cached.length - 1];
      if (!forming || forming.time < start) {
        // continue the cached forming bar when it is the current bucket
        if (lastCached && lastCached.time === start) {
          forming = { ...lastCached };
        } else {
          forming = {
            time: start,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: 0,
          };
        }
      }
      forming.close = price;
      forming.high = Math.max(forming.high, price);
      forming.low = Math.min(forming.low, price);
      subscriber.bar({ ...forming }, false);
    };

    const poll = async () => {
      try {
        const { quotes } = await api.getQuotes({ symbols: [symbol] });
        const q = quotes[0];
        if (q?.price != null) applyPrice(q.price);
        // transient quote failures just retry next poll; erroring the
        // subscription would tear the chart feed down
      } catch {
        /* keep polling */
      }
    };
    void poll();
    const pollIv = setInterval(poll, isCrypto(symbol) ? 20_000 : 30_000);

    if (isCrypto(symbol)) {
      const connect = () => {
        if (closed) return;
        try {
          ws = new WebSocket("wss://ws-feed.exchange.coinbase.com");
        } catch {
          return;
        }
        ws.onopen = () => {
          retryMs = 3000;
          subscriber.connection("connected");
          ws?.send(
            JSON.stringify({ type: "subscribe", product_ids: [symbol], channels: ["ticker"] }),
          );
        };
        ws.onmessage = (msg) => {
          try {
            const data = JSON.parse(msg.data as string) as {
              type?: string;
              price?: string;
            };
            if (data.type === "ticker" && data.price) applyPrice(Number(data.price));
          } catch {
            /* ignore */
          }
        };
        ws.onclose = () => {
          if (!closed) {
            retry = setTimeout(connect, retryMs);
            retryMs = Math.min(retryMs * 2, 30_000);
          }
        };
        ws.onerror = () => ws?.close();
      };
      connect();
    }

    return () => {
      closed = true;
      clearInterval(pollIv);
      if (retry) clearTimeout(retry);
      ws?.close();
    };
  },

  async resolveSymbol(symbol) {
    return symbolInfo(symbol.toUpperCase());
  },

  async searchSymbols(query) {
    const { results } = await api.searchSymbols({ query });
    return results.map((r) => ({
      symbol: r.symbol,
      description: r.name,
      exchange: r.kind === "crypto" ? "Coinbase" : "NASDAQ",
      type: r.kind,
      pricePrecision: PRECISION[r.symbol] ?? 2,
    }));
  },

  subscribeQuotes(symbols, onQuotes) {
    let closed = false;
    const push = async () => {
      try {
        const { quotes } = await api.getQuotes({ symbols: [...symbols] });
        if (closed) return;
        const out: Quote[] = quotes
          .filter((q) => q.price != null)
          .map((q) => {
            notePrice(q.symbol, q.price!);
            const prevClose =
              q.changePercent != null && q.changePercent !== -100
                ? q.price! / (1 + q.changePercent / 100)
                : undefined;
            return {
              symbol: q.symbol,
              last: q.price!,
              change: prevClose != null ? q.price! - prevClose : undefined,
              changePercent: q.changePercent ?? undefined,
              prevClose,
              high: q.high ?? undefined,
              low: q.low ?? undefined,
              time: q.asOf ? Date.parse(q.asOf) : Date.now(),
            };
          });
        if (out.length) onQuotes(out);
      } catch {
        /* retry next tick */
      }
    };
    void push();
    const iv = setInterval(push, 15_000);

    // crypto ticks straight from Coinbase for a live watchlist
    const cryptos = symbols.filter(isCrypto);
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let retryMs = 3000;
    if (cryptos.length) {
      const connect = () => {
        if (closed) return;
        try {
          ws = new WebSocket("wss://ws-feed.exchange.coinbase.com");
        } catch {
          return;
        }
        ws.onopen = () => {
          retryMs = 3000;
          ws?.send(
            JSON.stringify({ type: "subscribe", product_ids: cryptos, channels: ["ticker"] }),
          );
        };
        ws.onmessage = (msg) => {
          try {
            const d = JSON.parse(msg.data as string) as {
              type?: string;
              product_id?: string;
              price?: string;
              open_24h?: string;
            };
            if (d.type === "ticker" && d.product_id && d.price) {
              const last = Number(d.price);
              notePrice(d.product_id, last);
              const open24 = d.open_24h ? Number(d.open_24h) : null;
              onQuotes([
                {
                  symbol: d.product_id,
                  last,
                  change: open24 && open24 > 0 ? last - open24 : undefined,
                  changePercent:
                    open24 && open24 > 0 ? ((last - open24) / open24) * 100 : undefined,
                  prevClose: open24 && open24 > 0 ? open24 : undefined,
                  time: Date.now(),
                },
              ]);
            }
          } catch {
            /* ignore */
          }
        };
        ws.onclose = () => {
          if (!closed) {
            retry = setTimeout(connect, retryMs);
            retryMs = Math.min(retryMs * 2, 30_000);
          }
        };
        ws.onerror = () => ws?.close();
      };
      connect();
    }
    return () => {
      closed = true;
      clearInterval(iv);
      if (retry) clearTimeout(retry);
      ws?.close();
    };
  },
};

// ---- migrate v1 hand-drawn drawings to TradeCanvas states ----
const V1_TYPE_MAP: Record<string, string> = {
  trendline: "trendLine",
  ray: "ray",
  hline: "horizontalLine",
  fib: "fibRetracement",
  rect: "rectangle",
  channel: "parallelChannel",
  text: "text",
  measure: "measure",
};

function normalizeDrawings(raw: unknown[]): DrawingState[] {
  const out: DrawingState[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const d = item as Record<string, unknown>;
    if (Array.isArray(d.anchors) && typeof d.type === "string") {
      out.push(d as unknown as DrawingState);
    } else if (Array.isArray(d.points) && typeof d.type === "string") {
      const type = V1_TYPE_MAP[d.type];
      if (!type) continue;
      const anchors = (d.points as { time: number; price: number }[]).map((p) => ({
        time: p.time * 1000,
        price: p.price,
      }));
      out.push({
        type,
        anchors,
        style: { color: typeof d.color === "string" ? d.color : "#2962ff" },
        ...(typeof d.text === "string" ? { text: d.text } : {}),
      } as unknown as DrawingState);
    }
  }
  return out;
}

// ---- persisted settings (server-side, auto-saved on every change) ----
interface SavedSettings {
  v: 1;
  chartState: string | null;
  widgetSettings: unknown;
  panel: string | null;
  judgment?: boolean;
}

// names of the judgment lines currently on the chart (for stripping
// them out of saved chart state; they are redrawn from the judgment)
const srLabels = new Set<string>();

/** Remove our locked support/resistance lines from a saved chart state. */
function stripSrDrawings(json: string): string {
  try {
    const root = JSON.parse(json) as unknown;
    const walk = (node: unknown): unknown => {
      if (Array.isArray(node)) {
        const looksLikeDrawings = node.some(
          (item) =>
            item != null &&
            typeof item === "object" &&
            "anchors" in (item as Record<string, unknown>),
        );
        const items = looksLikeDrawings
          ? node.filter((item) => {
              const d = item as {
                meta?: { sr?: boolean };
                name?: string;
                type?: string;
                locked?: boolean;
              };
              if (d.meta?.sr) return false;
              if (d.type === "horizontalLine" && d.locked && d.name && srLabels.has(d.name))
                return false;
              return true;
            })
          : node;
        return items.map(walk);
      }
      if (node != null && typeof node === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          out[k] = walk(v);
        }
        return out;
      }
      return node;
    };
    return JSON.stringify(walk(root));
  } catch {
    return json;
  }
}

export function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<ChartWidget | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const symbolRef = useRef("BTC-USD");
  const timeframeRef = useRef<OurTf>("4h");
  const saveDrawingsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingDrawingsRef = useRef(false);
  const restoringRef = useRef(true);
  const saveSettingsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [judgmentOpen, setJudgmentOpen] = useState(false);
  const judgmentRef = useRef(false);
  const [ready, setReady] = useState(false);
  const judgmentDataRef = useRef<Judgment | null>(null);
  const srIdsRef = useRef<string[]>([]);
  const srKeyRef = useRef("");
  const [livePrices, setLivePrices] = useState<Record<string, number>>({});
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);
  const [refreshingSince, setRefreshingSince] = useState<string | null>(null);

  const watchQuery = useQuery({
    queryKey: ["watchlist"],
    queryFn: () => api.getWatchlist({}),
  });

  // Muse's latest judgment: polled so a new hourly research write-back
  // shows up in the open space without a reload.
  const judgmentQuery = useQuery({
    queryKey: ["judgment"],
    queryFn: () => api.getJudgment({}),
    refetchInterval: 20_000,
  });
  const judgment = judgmentQuery.data?.judgment ?? null;

  const quotesQuery = useQuery({
    queryKey: ["judgment-quotes"],
    queryFn: () => api.getQuotes({ symbols: ["BTC-USD", "ETH-USD"] }),
    refetchInterval: 10_000,
  });

  // ticking prices from the chart feed (Coinbase WS) into React state,
  // throttled so the panel/annotations update ~1x/sec at most
  useEffect(() => {
    let pending: Record<string, number> = {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = {};
      setLivePrices((prev) => ({ ...prev, ...batch }));
    };
    const listener = (symbol: string, price: number) => {
      if (symbol !== "BTC-USD" && symbol !== "ETH-USD" && symbol !== symbolRef.current)
        return;
      pending[symbol] = price;
      if (!timer) timer = setTimeout(flush, 800);
    };
    priceListeners.add(listener);
    return () => {
      priceListeners.delete(listener);
      if (timer) clearTimeout(timer);
    };
  }, []);

  const saveDrawings = (symbol: string) => {
    const chart = chartRef.current;
    if (!chart || loadingDrawingsRef.current) return;
    // snapshot now: reading the chart after the debounce could pick up
    // another symbol's drawings if the user switched in between
    const drawings = chart
      .getDrawings()
      .filter((d) => !(d as { meta?: { sr?: boolean } }).meta?.sr);
    if (saveDrawingsTimer.current) clearTimeout(saveDrawingsTimer.current);
    saveDrawingsTimer.current = setTimeout(() => {
      api
        .saveDrawings({ symbol, drawings: drawings as unknown[] })
        .catch(() => {});
    }, 700);
  };

  // Judgment key levels as locked lines on the chart, labelled with
  // their live status vs the current price. Redrawn whenever the
  // judgment changes or a level's status/distance bucket changes.
  const drawSrLines = (symbol: string) => {
    const chart = chartRef.current;
    const data = judgmentDataRef.current;
    if (!chart || !data) return;
    for (const id of srIdsRef.current) {
      try {
        chart.setDrawingsLocked([id], false);
        chart.removeDrawing(id);
      } catch {
        /* already gone */
      }
    }
    srIdsRef.current = [];
    const price = lastPrices.get(symbol);
    const levels = data.levels
      .filter((l) => l.symbol === symbol)
      .sort((a, b) => b.price - a.price);
    let prevPrice: number | null = null;
    let stagger = false;
    for (const lvl of levels) {
      const st = levelStatus(lvl, price);
      const name = `${lvl.label} ${fmtPrice(lvl.price)}`;
      srLabels.add(name);
      // neighbouring levels (e.g. 47,478 / 47,077) would overprint each
      // other's labels: alternate the text above/below the line
      stagger =
        prevPrice != null && Math.abs(prevPrice - lvl.price) / lvl.price < 0.015
          ? !stagger
          : false;
      prevPrice = lvl.price;
      const id = chart.addDrawing({
        type: "horizontalLine",
        anchors: [{ time: Date.now(), price: lvl.price }],
        style: {
          color: st.color,
          lineStyle: "dashed",
          text: `${name} · ${st.text}`,
          textAlign: "right",
          textVAlign: stagger ? "top" : "bottom",
          textColor: st.color,
        } as never,
        locked: true,
        name,
        meta: { sr: true },
      });
      if (id) srIdsRef.current.push(id);
    }
    srKeyRef.current = srStatusKey(symbol);
  };

  const srStatusKey = (symbol: string): string => {
    const data = judgmentDataRef.current;
    if (!data) return "";
    const price = lastPrices.get(symbol);
    return (
      data.updatedAt +
      "|" +
      data.levels
        .filter((l) => l.symbol === symbol)
        .map((l) => levelStatus(l, price).text)
        .join("|")
    );
  };

  const loadDrawings = async (symbol: string) => {
    const chart = chartRef.current;
    if (!chart) return;
    loadingDrawingsRef.current = true;
    try {
      const [{ drawings }, j] = await Promise.all([
        api.getDrawings({ symbol }),
        judgmentDataRef.current
          ? Promise.resolve(null)
          : api.getJudgment({}).catch(() => null),
      ]);
      if (j?.judgment) judgmentDataRef.current = j.judgment;
      if (symbolRef.current !== symbol) return; // user already switched away
      srIdsRef.current = [];
      chart.setDrawings(normalizeDrawings(drawings));
      drawSrLines(symbol);
    } catch {
      /* drawings stay empty; chart still works */
    } finally {
      setTimeout(() => {
        loadingDrawingsRef.current = false;
      }, 300);
    }
  };

  // new judgment from Muse -> panel + chart lines update in place
  useEffect(() => {
    if (!judgment) return;
    const changed = judgmentDataRef.current?.updatedAt !== judgment.updatedAt;
    judgmentDataRef.current = judgment;
    if (changed && chartRef.current) drawSrLines(symbolRef.current);
    if (refreshingSince && judgment.updatedAt !== refreshingSince) {
      setRefreshingSince(null);
      setRefreshMsg("判断已更新到最新研究。");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [judgment]);

  // price moved -> refresh line labels only when a status/distance
  // bucket actually changed (crossed a level, or distance moved 0.1%)
  useEffect(() => {
    if (!chartRef.current || !judgmentDataRef.current) return;
    if (srStatusKey(symbolRef.current) !== srKeyRef.current) {
      drawSrLines(symbolRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [livePrices]);

  const saveState = () => {
    api
      .saveState({
        symbol: symbolRef.current,
        timeframe: timeframeRef.current,
        lastPrice: lastPrices.get(symbolRef.current) ?? null,
      })
      .catch(() => {});
  };

  // Auto-save every setting to space storage (no save button): SMC and
  // other indicator params/visibility, chart type, theme, alerts and
  // drawings ride in chart.saveState(); chart settings and the open
  // panel are captured alongside.
  const captureSettings = () => {
    const chart = chartRef.current;
    const widget = widgetRef.current;
    if (!chart || !widget || restoringRef.current) return;
    try {
      const raw = chart.saveState();
      const blob: SavedSettings = {
        v: 1,
        chartState: raw ? stripSrDrawings(raw) : null,
        widgetSettings: widget.getSettings(),
        panel: widget.getOpenPanel(),
        judgment: judgmentRef.current,
      };
      const payload = JSON.stringify(blob);
      if (payload.length > 1_900_000) return; // server cap; keep last good save
      api.saveSettings({ settings: payload }).catch(() => {});
    } catch {
      /* keep the last saved settings */
    }
  };

  const scheduleSaveSettings = () => {
    if (restoringRef.current) return;
    if (saveSettingsTimer.current) clearTimeout(saveSettingsTimer.current);
    saveSettingsTimer.current = setTimeout(captureSettings, 600);
  };

  useEffect(() => {
    if ((!watchQuery.data && !watchQuery.isError) || widgetRef.current || !hostRef.current)
      return;
    const watchSymbols = (watchQuery.data?.items ?? []).map((i) => i.symbol);
    let cancelled = false;

    (async () => {
      // restore last viewed symbol/timeframe
      let startSymbol = "BTC-USD";
      let startTf: OurTf = "4h";
      let saved: SavedSettings | null = null;
      try {
        const [s, st] = await Promise.all([api.getState({}), api.getSettings({})]);
        if (s.symbol) startSymbol = s.symbol;
        if (s.timeframe && s.timeframe in TF_SEC) startTf = s.timeframe as OurTf;
        if (st.settings) {
          const parsed = JSON.parse(st.settings) as SavedSettings;
          if (parsed && parsed.v === 1) saved = parsed;
        }
      } catch {
        /* defaults */
      }
      if (cancelled || !hostRef.current) return;
      symbolRef.current = startSymbol;
      timeframeRef.current = startTf;

      const widget = new ChartWidget(hostRef.current, {
        symbol: startSymbol,
        timeframe: (startTf === "1mo" ? "1M" : startTf) as TimeFrame,
        theme: TV_DARK_THEME as never,
        locale: "zh",
        feed,
        plugins: [{ kind: "indicator", plugin: smcPlugin }],
        symbols: [...new Set([...watchSymbols, ...Object.keys(NAMES)])].map(symbolInfo),
        timeframes: ["3m", "5m", "15m", "1h", "4h", "1d", "1w", "1M"] as TimeFrame[],
        trading: false,
        depthLadder: false,
        tape: false,
        accountPanel: false,
        layouts: false,
        alerts: true,
        objectTree: true,
        symbolInfo: true,
        watchlist: {
          lists: [{ id: "main", name: "自选", symbols: watchSymbols }],
          sparkline: false,
          onChange: (lists) => {
            const symbols = lists.flatMap((l) => l.symbols);
            // sync to space storage (add new, remove gone)
            void (async () => {
              const current = await api.getWatchlist({}).catch(() => null);
              if (!current) return;
              const have = new Set(current.items.map((i) => i.symbol));
              for (const sym of symbols) {
                if (!have.has(sym)) {
                  await api
                    .addWatchlist({
                      symbol: sym,
                      name: NAMES[sym] ?? sym,
                      kind: isCrypto(sym) ? "crypto" : "stock",
                    })
                    .catch(() => {});
                }
              }
              for (const item of current.items) {
                if (!symbols.includes(item.symbol)) {
                  await api.removeWatchlist({ symbol: item.symbol }).catch(() => {});
                }
              }
            })();
          },
        },
        persistSettings: true,
        drawingFavorites: [
          "trendLine",
          "horizontalLine",
          "fibRetracement",
          "rectangle",
          "parallelChannel",
          "measure",
          "text",
        ] as never[],
        onSymbolChange: (symbol) => {
          symbolRef.current = symbol;
          void loadDrawings(symbol);
          saveState();
          scheduleSaveSettings();
        },
        onTimeframeChange: (tf) => {
          timeframeRef.current = TF_MAP[tf] ?? timeframeRef.current;
          saveState();
          scheduleSaveSettings();
        },
        onPanelChange: () => scheduleSaveSettings(),
        onReady: (chart, w) => {
          chartRef.current = chart;
          let restored = false;
          if (saved?.chartState) {
            try {
              chart.loadState(saved.chartState);
              restored = true;
            } catch {
              restored = false;
            }
          }
          if (!restored) {
            // first visit only: default preset (SMC with the user's
            // TradingView settings, SMA 20/50, volume)
            try {
              chart.addIndicator("luxalgo-smc" as never);
              chart.addIndicator("sma" as never, { period: 20 } as never);
              chart.addIndicator("sma" as never, { period: 50 } as never);
              chart.addIndicator("volume" as never);
            } catch {
              /* indicators also available from the picker */
            }
          }
          // loadState restores the built-in dark theme by name; put the
          // TradingView palette back unless the user saved light
          const savedTheme = saved?.chartState?.match(/"theme"\s*:\s*"(light|dark)"/)?.[1];
          if (savedTheme !== "light") {
            try {
              w.setTheme(TV_DARK_THEME as never);
            } catch {
              /* keep current theme */
            }
          }
          // timezone rides in widgetSettings ("local" by default, so
          // Beijing time on his machine); nothing to force here
          chart.on("themeChange" as never, (() => {
            const t = chart.getTheme();
            if (t.name === "dark" && t.background !== TV_DARK_THEME.background) {
              w.setTheme(TV_DARK_THEME as never);
            }
            scheduleSaveSettings();
          }) as never);
          if (saved?.widgetSettings) {
            try {
              w.setSettings(saved.widgetSettings as never);
            } catch {
              /* keep defaults */
            }
          }
          for (const ev of ["drawingCreate", "drawingUpdate", "drawingRemove"] as const) {
            chart.on(ev as never, (() => saveDrawings(symbolRef.current)) as never);
          }
          chart.on("stateChange" as never, scheduleSaveSettings as never);
          chart.on("indicatorChange" as never, scheduleSaveSettings as never);
          w.onSettingsChange(() => scheduleSaveSettings());
          void loadDrawings(symbolRef.current);
          if (saved?.judgment) {
            judgmentRef.current = true;
            setJudgmentOpen(true);
          }
          if (saved) {
            if (saved.panel) w.openPanel(saved.panel as never);
            else w.closePanel();
          } else if (window.innerWidth >= 900) {
            w.openPanel("watchlist");
          }
          setReady(true);
          saveState();
          // let restore-time events settle before auto-saving resumes,
          // so defaults never overwrite the saved settings
          setTimeout(() => {
            restoringRef.current = false;
          }, 600);
        },
      });
      widgetRef.current = widget;
    })();

    const stateIv = setInterval(() => {
      saveState();
      scheduleSaveSettings();
    }, 30_000);
    const onHide = () => {
      if (document.visibilityState === "hidden") captureSettings();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      clearInterval(stateIv);
      document.removeEventListener("visibilitychange", onHide);
      widgetRef.current?.destroy();
      widgetRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchQuery.data, watchQuery.isError]);

  const quoteOf = (symbol: string) =>
    quotesQuery.data?.quotes.find((q) => q.symbol === symbol);
  const priceOf = (symbol: string) =>
    livePrices[symbol] ?? quoteOf(symbol)?.price ?? lastPrices.get(symbol) ?? null;
  const judgmentAt = judgment ? new Date(judgment.updatedAt) : null;
  const judgmentAgeMin = judgmentAt
    ? Math.max(0, Math.round((Date.now() - judgmentAt.getTime()) / 60_000))
    : null;
  const judgmentStale = judgmentAgeMin != null && judgmentAgeMin > 120;
  const fmtAt = (d: Date) =>
    d.toLocaleString("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const ageText =
    judgmentAgeMin == null
      ? ""
      : judgmentAgeMin < 1
        ? "刚刚更新"
        : judgmentAgeMin < 60
          ? `${judgmentAgeMin} 分钟前更新`
          : `${Math.floor(judgmentAgeMin / 60)} 小时${judgmentAgeMin % 60 ? ` ${judgmentAgeMin % 60} 分` : ""}前更新`;

  const onRefreshJudgment = async () => {
    setRefreshMsg(null);
    try {
      const res = await api.refreshJudgment({});
      setRefreshMsg(res.message);
      if (res.ok) setRefreshingSince(judgment?.updatedAt ?? "");
    } catch (e) {
      setRefreshMsg(e instanceof Error ? e.message : "刷新失败，稍后再试。");
    }
  };

  return (
    <div className="flex h-dvh flex-col bg-[#131722] text-[#d1d4dc]">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-[#2a2e39] bg-[#1e222d] px-3 pt-safe">
        <span className="text-sm font-semibold">实时行情</span>
        <span className="hidden text-[11px] text-[#787b86] sm:inline">
          BTC/ETH Coinbase实时 · 美股带时间戳
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            aria-label="我的判断"
            onClick={() => {
              const next = !judgmentOpen;
              judgmentRef.current = next;
              setJudgmentOpen(next);
              scheduleSaveSettings();
            }}
            className={`flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[13px] hover:bg-[#2a2e39] ${judgmentOpen ? "bg-[#363a45] text-white" : ""}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${judgmentStale ? "bg-[#f7b924]" : "bg-[#089981]"}`}
            />
            我的判断
            {judgmentAt && (
              <span className="text-[11px] text-[#787b86]">{fmtAt(judgmentAt)}</span>
            )}
          </button>
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        <div ref={hostRef} className="absolute inset-0" />
        {!ready && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-[#787b86]">
            正在加载专业图表引擎…
          </div>
        )}

        {judgmentOpen && (
          <aside className="absolute inset-y-0 right-0 z-40 w-80 max-w-[92vw] overflow-y-auto border-l border-[#2a2e39] bg-[#1e222d] px-4 py-3 text-[13px] leading-relaxed shadow-2xl">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-semibold">我的判断</span>
              <span className="flex items-center gap-1 text-[11px] text-[#787b86]">
                <button
                  type="button"
                  aria-label="刷新判断"
                  onClick={() => void onRefreshJudgment()}
                  className="flex items-center gap-1 rounded px-1.5 py-1 hover:bg-[#2a2e39] hover:text-white"
                >
                  <RefreshCw size={12} className={refreshingSince ? "animate-spin" : ""} />
                  刷新
                </button>
                <button
                  type="button"
                  aria-label="关闭判断面板"
                  onClick={() => {
                    judgmentRef.current = false;
                    setJudgmentOpen(false);
                    scheduleSaveSettings();
                  }}
                  className="rounded p-1 hover:bg-[#2a2e39]"
                >
                  <X size={14} />
                </button>
              </span>
            </div>

            {!judgment && (
              <p className="text-[#787b86]">
                {judgmentQuery.isError
                  ? "判断读取失败，稍后自动重试。"
                  : "正在读取 Muse 最新判断…"}
              </p>
            )}

            {judgment && judgmentAt && (
              <>
                <p className={`text-[11px] ${judgmentStale ? "text-[#f7b924]" : "text-[#787b86]"}`}>
                  {judgment.source} · {fmtAt(judgmentAt)} · {ageText}
                  {judgmentStale ? "，已超过 2 小时，静态版快照不会自动更新" : "，静态版快照不会自动更新，更新需重新导出"}
                </p>
                {refreshMsg && <p className="mt-1 text-[12px] text-[#b2b5be]">{refreshMsg}</p>}

                <div className="mt-2 flex gap-4 border-y border-[#2a2e39] py-2">
                  {(["BTC-USD", "ETH-USD"] as const).map((symbol) => {
                    const price = priceOf(symbol);
                    const chg = quoteOf(symbol)?.changePercent;
                    return (
                      <div key={symbol}>
                        <div className="text-[11px] text-[#787b86]">
                          {symbol.replace("-USD", "")} 现价
                        </div>
                        <div className="text-[15px] font-semibold tabular-nums">
                          {price != null ? fmtPrice(price) : "—"}
                          {chg != null && (
                            <span
                              className={`ml-1.5 text-[12px] ${chg >= 0 ? "text-[#089981]" : "text-[#f23645]"}`}
                            >
                              {chg >= 0 ? "+" : ""}
                              {chg.toFixed(2)}%
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <p className="mt-2 font-semibold text-[#f7b924]">{judgment.headline}</p>
                <p className="mt-1.5">{judgment.mainView}</p>
                {judgment.scenarios && (
                  <p className="mt-1.5 text-[#b2b5be]">{judgment.scenarios}</p>
                )}
                {judgment.falsification && <p className="mt-1.5">{judgment.falsification}</p>}
                {judgment.shortTerm && (
                  <p className="mt-1.5 text-[#b2b5be]">{judgment.shortTerm}</p>
                )}

                <div className="mt-3 border-t border-[#2a2e39] pt-2">
                  <div className="mb-1 text-[11px] text-[#787b86]">
                    关键位 · 状态随现价实时变
                  </div>
                  {["BTC-USD", "ETH-USD"].map((symbol) => {
                    const levels = judgment.levels
                      .filter((l) => l.symbol === symbol)
                      .sort((a, b) => b.price - a.price);
                    if (!levels.length) return null;
                    const price = priceOf(symbol);
                    return (
                      <div key={symbol} className="mb-1.5">
                        <div className="text-[11px] font-semibold text-[#787b86]">
                          {symbol.replace("-USD", "")}
                        </div>
                        {levels.map((lvl) => {
                          const st = levelStatus(lvl, price);
                          return (
                            <div
                              key={`${symbol}-${lvl.price}-${lvl.label}`}
                              className="flex items-center justify-between py-0.5"
                            >
                              <span>
                                <span style={{ color: st.color }}>—</span> {lvl.label}{" "}
                                <span className="tabular-nums">{fmtPrice(lvl.price)}</span>
                              </span>
                              <span
                                className="rounded px-1.5 py-0.5 text-[11px] tabular-nums"
                                style={{ color: st.color, background: "#2a2e39" }}
                              >
                                {st.text}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
