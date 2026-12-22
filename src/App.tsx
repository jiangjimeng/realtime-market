// 实时行情平台 v2 — TradeCanvas (MIT, github.com/bonguynvan/tradecanvas)
// 专业图表引擎：76个画线工具、138个指标、完整TradingView式UI。
// 数据：BTC/ETH Coinbase实时，美股带时间戳；画线/自选/状态存空间，Muse可读。
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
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

// 支撑压力标注（2026-12-22 晚研究记录）
const SR_LEVELS: Record<string, { price: number; label: string; color: string }[]> = {
  "BTC-USD": [
    { price: 55000, label: "证伪线 55,000", color: "#f23645" },
    { price: 48700, label: "压力 48,700", color: "#f23645" },
    { price: 44000, label: "支撑 44,000", color: "#089981" },
    { price: 40800, label: "弱低点 40,800", color: "#089981" },
  ],
  "ETH-USD": [
    { price: 1565, label: "压力 1,565", color: "#f23645" },
    { price: 1500, label: "压力 1,500", color: "#f23645" },
    { price: 1450, label: "支撑 1,450", color: "#089981" },
  ],
};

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

// ---- shared live price store (for saveState) ----
const lastPrices = new Map<string, number>();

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
  if (last) lastPrices.set(symbol, last.close);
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
      lastPrices.set(symbol, price);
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
            lastPrices.set(q.symbol, q.price!);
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
              lastPrices.set(d.product_id, last);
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

const SR_LABELS = new Set(
  Object.values(SR_LEVELS).flatMap((levels) => levels.map((l) => l.label)),
);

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
              if (d.type === "horizontalLine" && d.locked && d.name && SR_LABELS.has(d.name))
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

  const watchQuery = useQuery({
    queryKey: ["watchlist"],
    queryFn: () => api.getWatchlist({}),
  });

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

  const loadDrawings = async (symbol: string) => {
    const chart = chartRef.current;
    if (!chart) return;
    loadingDrawingsRef.current = true;
    try {
      const { drawings } = await api.getDrawings({ symbol });
      if (symbolRef.current !== symbol) return; // user already switched away
      chart.setDrawings(normalizeDrawings(drawings));
      // support/resistance levels as locked lines (not saved back)
      for (const lvl of SR_LEVELS[symbol] ?? []) {
        chart.addDrawing({
          type: "horizontalLine",
          anchors: [{ time: Date.now(), price: lvl.price }],
          style: {
            color: lvl.color,
            lineStyle: "dashed",
            text: lvl.label,
            textAlign: "right",
            textVAlign: "bottom",
            textColor: lvl.color,
          } as never,
          locked: true,
          name: lvl.label,
          meta: { sr: true },
        });
      }
    } catch {
      /* drawings stay empty; chart still works */
    } finally {
      setTimeout(() => {
        loadingDrawingsRef.current = false;
      }, 300);
    }
  };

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
            className={`rounded px-2.5 py-1.5 text-[13px] hover:bg-[#2a2e39] ${judgmentOpen ? "bg-[#363a45] text-white" : ""}`}
          >
            我的判断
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
              <span className="flex items-center gap-2 text-[11px] text-[#787b86]">
                2026-12-22 晚记录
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
            <p>
              <b className="text-[#f7b924]">主判断 55%</b>：BTC 再扎一针{" "}
              <b>36,000–40,000</b> 才见底，磨底到 2027 年上半年，5–7 月站回
              55,000–60,000 确认底部。
            </p>
            <p className="mt-1.5 text-[#b2b5be]">
              25%：40,800 就是底直接 V 上去。20%：跌穿 32,000 去 25,000。
            </p>
            <p className="mt-1.5">
              <b>证伪条件</b>：周线收盘站上 55,000 → 主判断错；收盘跌破
              36,000 → 往 25,000 看。
            </p>
            <p className="mt-1.5 text-[#b2b5be]">
              短期：44,000 守不住先扫 41,200–42,500 清算带；守住反弹看
              47,500–48,700 压力。ETH 弱于 BTC，支撑 1,450，压力 1,500–1,565。
            </p>
          </aside>
        )}

      </div>
    </div>
  );
}
