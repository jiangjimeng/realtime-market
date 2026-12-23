// Static-build API shim: same interface as the space's server actions,
// backed by localStorage (settings/drawings/watchlist auto-save in the
// visitor's browser) and direct public market data (Coinbase for crypto,
// Yahoo Finance chart endpoint attempted for stocks).
// The judgment panel reads a snapshot taken at export time (below);
// there is no server here, so nothing writes a fresher judgment back —
// the panel shows the snapshot time and key-level status is still
// computed live against the ticking price. See README for the full
// list of differences from the space version.
type Tf = "3m" | "5m" | "15m" | "1h" | "4h" | "1d" | "1w" | "1mo";
interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const isCrypto = (s: string) => s.includes("-");
const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(`rm:${key}`);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(`rm:${key}`, JSON.stringify(value));
    } catch {
      /* storage full/blocked: keep running */
    }
  },
};

const CRYPTO_CATALOG = [
  ["BTC-USD", "比特币 / 美元"], ["ETH-USD", "以太坊 / 美元"],
  ["SOL-USD", "Solana / 美元"], ["XRP-USD", "XRP / 美元"],
  ["DOGE-USD", "狗狗币 / 美元"], ["ADA-USD", "Cardano / 美元"],
  ["LINK-USD", "Chainlink / 美元"], ["AVAX-USD", "Avalanche / 美元"],
  ["LTC-USD", "莱特币 / 美元"], ["DOT-USD", "Polkadot / 美元"],
  ["NEAR-USD", "NEAR / 美元"], ["UNI-USD", "Uniswap / 美元"],
  ["ATOM-USD", "Cosmos / 美元"], ["ARB-USD", "Arbitrum / 美元"],
  ["OP-USD", "Optimism / 美元"], ["INJ-USD", "Injective / 美元"],
  ["SUI-USD", "Sui / 美元"], ["PEPE-USD", "Pepe / 美元"],
  ["AAVE-USD", "Aave / 美元"], ["FIL-USD", "Filecoin / 美元"],
] as const;
const STOCK_CATALOG = [
  ["AAPL", "苹果 Apple"], ["NVDA", "英伟达 NVIDIA"], ["TSLA", "特斯拉 Tesla"],
  ["SPY", "标普500 ETF"], ["QQQ", "纳指100 ETF"], ["MSFT", "微软 Microsoft"],
  ["AMZN", "亚马逊 Amazon"], ["GOOGL", "谷歌 Alphabet"], ["META", "Meta"],
  ["AMD", "AMD"], ["NFLX", "奈飞 Netflix"], ["COIN", "Coinbase"],
  ["MSTR", "MicroStrategy"], ["BABA", "阿里巴巴"], ["PDD", "拼多多"],
  ["NIO", "蔚来"], ["GLD", "黄金 ETF"], ["DIA", "道琼斯 ETF"],
  ["IWM", "罗素2000 ETF"], ["VIXY", "恐慌指数 ETF"],
] as const;
const DEFAULT_WATCHLIST = [
  { symbol: "BTC-USD", name: "比特币 / 美元", kind: "crypto" as const },
  { symbol: "ETH-USD", name: "以太坊 / 美元", kind: "crypto" as const },
  { symbol: "AAPL", name: "苹果 Apple", kind: "stock" as const },
  { symbol: "NVDA", name: "英伟达 NVIDIA", kind: "stock" as const },
  { symbol: "TSLA", name: "特斯拉 Tesla", kind: "stock" as const },
  { symbol: "SPY", name: "标普500 ETF", kind: "stock" as const },
];

async function coinbasePage(
  product: string,
  granularity: number,
  startSec: number,
  endSec: number,
): Promise<Candle[]> {
  const url =
    `https://api.exchange.coinbase.com/products/${product}/candles` +
    `?granularity=${granularity}&start=${new Date(startSec * 1000).toISOString()}` +
    `&end=${new Date(endSec * 1000).toISOString()}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Coinbase 行情请求失败 (${res.status})`);
  const rows = (await res.json()) as number[][];
  return rows
    .map((r) => ({
      time: r[0] ?? 0,
      low: r[1] ?? 0,
      high: r[2] ?? 0,
      open: r[3] ?? 0,
      close: r[4] ?? 0,
      volume: r[5] ?? 0,
    }))
    .filter((c) => c.time > 0)
    .sort((a, b) => a.time - b.time);
}

async function coinbaseCandles(
  product: string,
  granularity: number,
  pages: number,
): Promise<Candle[]> {
  const now = Math.floor(Date.now() / 1000);
  const span = granularity * 299;
  const byTime = new Map<number, Candle>();
  const jobs: Promise<Candle[]>[] = [];
  for (let i = 0; i < pages; i++) {
    const end = now - i * span;
    jobs.push(coinbasePage(product, granularity, end - span, end));
  }
  for (const page of await Promise.all(jobs)) {
    for (const c of page) byTime.set(c.time, c);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function aggregate(candles: Candle[], bucketSec: number): Candle[] {
  const out = new Map<number, Candle>();
  for (const c of candles) {
    const t = Math.floor(c.time / bucketSec) * bucketSec;
    const cur = out.get(t);
    if (!cur) out.set(t, { ...c, time: t });
    else {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume;
    }
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}

function aggregateWeekly(candles: Candle[]): Candle[] {
  const out = new Map<number, Candle>();
  for (const c of candles) {
    const d = new Date(c.time * 1000);
    const dow = (d.getUTCDay() + 6) % 7;
    const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow) / 1000;
    const cur = out.get(monday);
    if (!cur) out.set(monday, { ...c, time: monday });
    else {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume;
    }
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}

function aggregateMonthly(candles: Candle[]): Candle[] {
  const out = new Map<number, Candle>();
  for (const c of candles) {
    const d = new Date(c.time * 1000);
    const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
    const cur = out.get(t);
    if (!cur) out.set(t, { ...c, time: t });
    else {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume;
    }
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}

async function fetchCryptoCandles(symbol: string, tf: Tf): Promise<Candle[]> {
  switch (tf) {
    case "3m":
      return aggregate(await coinbaseCandles(symbol, 60, 4), 180);
    case "5m":
      return coinbaseCandles(symbol, 300, 3);
    case "15m":
      return coinbaseCandles(symbol, 900, 3);
    case "1h":
      return coinbaseCandles(symbol, 3600, 4);
    case "4h":
      return aggregate(await coinbaseCandles(symbol, 3600, 6), 4 * 3600);
    case "1d":
      return coinbaseCandles(symbol, 86400, 7);
    case "1w":
      return aggregateWeekly(await coinbaseCandles(symbol, 86400, 11));
    case "1mo":
      return aggregateMonthly(await coinbaseCandles(symbol, 86400, 11));
  }
}

async function fetchStockCandles(symbol: string, tf: Tf): Promise<Candle[]> {
  const [range, interval] =
    tf === "3m" || tf === "5m" || tf === "15m"
      ? ["5d", "1m"]
      : tf === "1h" || tf === "4h"
        ? ["1mo", "30m"]
        : tf === "1d"
          ? ["2y", "1d"]
          : tf === "1w"
            ? ["5y", "1wk"]
            : ["10y", "1mo"];
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`美股行情源失败 (${res.status})`);
  const json = (await res.json()) as {
    chart?: {
      result?: {
        timestamp?: number[];
        indicators?: {
          quote?: {
            open?: (number | null)[];
            high?: (number | null)[];
            low?: (number | null)[];
            close?: (number | null)[];
            volume?: (number | null)[];
          }[];
        };
      }[];
    };
  };
  const r = json.chart?.result?.[0];
  const ts = r?.timestamp ?? [];
  const q = r?.indicators?.quote?.[0];
  let candles: Candle[] = ts
    .map((t, i) => ({
      time: t,
      open: q?.open?.[i] ?? null,
      high: q?.high?.[i] ?? null,
      low: q?.low?.[i] ?? null,
      close: q?.close?.[i] ?? null,
      volume: q?.volume?.[i] ?? 0,
    }))
    .filter(
      (c): c is Candle =>
        c.open != null && c.high != null && c.low != null && c.close != null,
    );
  if (tf === "3m") candles = aggregate(candles, 180);
  if (tf === "5m") candles = aggregate(candles, 300);
  if (tf === "15m") candles = aggregate(candles, 900);
  if (tf === "1h") candles = aggregate(candles, 3600);
  if (tf === "4h") candles = aggregate(candles, 4 * 3600);
  return candles;
}

interface Quote {
  symbol: string;
  price: number | null;
  changePercent: number | null;
  high: number | null;
  low: number | null;
  asOf: string | null;
  error: string | null;
}

async function cryptoQuote(symbol: string): Promise<Quote> {
  try {
    const [tickerRes, statsRes] = await Promise.all([
      fetch(`https://api.exchange.coinbase.com/products/${symbol}/ticker`),
      fetch(`https://api.exchange.coinbase.com/products/${symbol}/stats`),
    ]);
    if (!tickerRes.ok) throw new Error(`Coinbase ${tickerRes.status}`);
    const ticker = (await tickerRes.json()) as { price?: string; time?: string };
    const stats = statsRes.ok
      ? ((await statsRes.json()) as { open?: string; high?: string; low?: string })
      : {};
    const price = ticker.price ? Number(ticker.price) : null;
    const open = stats.open ? Number(stats.open) : null;
    return {
      symbol,
      price,
      changePercent:
        price != null && open != null && open > 0 ? ((price - open) / open) * 100 : null,
      high: stats.high ? Number(stats.high) : null,
      low: stats.low ? Number(stats.low) : null,
      asOf: ticker.time ?? new Date().toISOString(),
      error: null,
    };
  } catch (e) {
    return {
      symbol,
      price: null,
      changePercent: null,
      high: null,
      low: null,
      asOf: null,
      error: e instanceof Error ? e.message : "行情源失败",
    };
  }
}

async function stockQuote(symbol: string): Promise<Quote> {
  try {
    const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`美股行情源失败 (${res.status})`);
    const json = (await res.json()) as {
      chart?: {
        result?: {
          meta?: {
            regularMarketPrice?: number;
            chartPreviousClose?: number;
            regularMarketDayHigh?: number;
            regularMarketDayLow?: number;
            regularMarketTime?: number;
          };
        }[];
      };
    };
    const meta = json.chart?.result?.[0]?.meta;
    const price = meta?.regularMarketPrice ?? null;
    const prev = meta?.chartPreviousClose ?? null;
    return {
      symbol,
      price,
      changePercent:
        price != null && prev != null && prev > 0 ? ((price - prev) / prev) * 100 : null,
      high: meta?.regularMarketDayHigh ?? null,
      low: meta?.regularMarketDayLow ?? null,
      asOf: meta?.regularMarketTime
        ? new Date(meta.regularMarketTime * 1000).toISOString()
        : null,
      error: null,
    };
  } catch (e) {
    return {
      symbol,
      price: null,
      changePercent: null,
      high: null,
      low: null,
      asOf: null,
      error: e instanceof Error ? e.message : "行情源失败",
    };
  }
}

type WatchItem = { symbol: string; name: string; kind: "crypto" | "stock" };

// ---- judgment snapshot (exported 2026-12-24, Asia/Shanghai) ----
// In the space, Muse researches BTC/ETH hourly and writes the new
// judgment back to the server; the panel and chart lines update from
// it. A static page has no server and no Muse, so this is the latest
// judgment at export time, frozen. Its updatedAt is the real research
// time, so the panel's age display stays honest.
interface JudgmentLevel {
  symbol: string;
  price: number;
  label: string;
  kind: "resistance" | "support" | "falsify" | "target";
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
const JUDGMENT_SNAPSHOT: Judgment = {
  headline:
    "BTC约46,650砸到46,073后仅反抽46,635一线、ETH约1,497仍在1,500下，破位未修复、偏防守",
  mainView:
    "主判断55%不变（破位待日线收盘确认再上调）：BTC再扎一针36,000–40,000才见底，磨底到2027年上半年，5–7月站回55,000–60,000确认底部。12月22日放量冲49,500、日收47,976；今日（UTC）开47,973、高48,086、低46,073，现约46,650，日量约8,361仍低于昨日16,996。周线本周高49,500、低44,425，现约46,650，仍在11月30日周低40,788以来的下行结构里，无反转确认；14–15时连续放量跌破46,635/46,443并刷新日低至46,073，反抽已失败，现仅回到46,635破位线附近，日线未收前不算修复、也不算新一轮下杀完全确认。",
  scenarios:
    "25%：40,800就是底、直接V上去（需先收回47,444、日线收上49,500并站稳48,700才明显升概率，当前破位未修复使此情景更难）。20%：跌穿32,000去25,000。",
  falsification:
    "证伪条件：周线收盘站上55,000→主判断错；收盘跌破36,000→往25,000看。中间信号：日线收上49,500先下调主判断概率；日线收盘跌破46,443则上调主判断概率；日线收回47,444以上则本次破位作废、短线转修复。",
  shortTerm:
    "短期不追不抄、偏防守：BTC现约46,650，14时1h低46,189、收46,532、量1,199，15时再砸46,073、收46,616、量996，16时暂高46,728。46,443–46,635为破位争夺区，站稳46,869–47,013才算止跌、再看47,444与48,086–49,500；守不住46,073看45,672、再看45,000–44,425。ETH现约1,497，今日高1,548、低1,481，14时低1,484、收1,494、量10,172，15时低1,481、收1,499、量12,099；1,500仍是压力，收回1,500–1,513才算止跌、再看1,530/1,548–1,583，跌破1,481看1,455–1,444。",
  levels: [
    { symbol: "BTC-USD", price: 55000, label: "证伪线", kind: "falsify" },
    { symbol: "BTC-USD", price: 49500, label: "冲高点", kind: "resistance" },
    { symbol: "BTC-USD", price: 47444, label: "短线压力", kind: "resistance" },
    { symbol: "BTC-USD", price: 46635, label: "破位转压力", kind: "resistance" },
    { symbol: "BTC-USD", price: 46073, label: "今日低点", kind: "support" },
    { symbol: "BTC-USD", price: 44425, label: "近低", kind: "support" },
    { symbol: "BTC-USD", price: 40800, label: "弱低点", kind: "support" },
    { symbol: "ETH-USD", price: 1583, label: "冲高点", kind: "resistance" },
    { symbol: "ETH-USD", price: 1500, label: "破位转压力", kind: "resistance" },
    { symbol: "ETH-USD", price: 1481, label: "今日低点", kind: "support" },
    { symbol: "ETH-USD", price: 1444, label: "近低", kind: "support" },
  ],
  updatedAt: "2026-12-23T16:17:06.307Z",
  source: "Muse 研究 · 静态版快照（导出时）",
};

function readJudgment(): Judgment {
  return store.get<Judgment>("judgment", JUDGMENT_SNAPSHOT);
}

function readWatchlist(): WatchItem[] {
  const seeded = store.get<boolean>("watchlistSeeded", false);
  const items = store.get<WatchItem[]>("watchlist", []);
  if (!seeded) {
    store.set("watchlistSeeded", true);
    if (items.length === 0) {
      store.set("watchlist", DEFAULT_WATCHLIST);
      return [...DEFAULT_WATCHLIST];
    }
  }
  return items;
}

export const api = {
  async getCandles(args: { symbol: string; timeframe: Tf; force?: boolean }) {
    const symbol = args.symbol.toUpperCase();
    const kind = isCrypto(symbol) ? ("crypto" as const) : ("stock" as const);
    try {
      const candles =
        kind === "crypto"
          ? await fetchCryptoCandles(symbol, args.timeframe)
          : await fetchStockCandles(symbol, args.timeframe);
      if (candles.length === 0) throw new Error("行情源返回了空K线");
      return {
        symbol,
        timeframe: args.timeframe,
        kind,
        source: kind === "crypto" ? "Coinbase 实时" : "Yahoo Finance（可能延迟）",
        candles,
        asOf: new Date().toISOString(),
        stale: false,
        error: null as string | null,
      };
    } catch (e) {
      return {
        symbol,
        timeframe: args.timeframe,
        kind,
        source: kind === "crypto" ? "Coinbase 实时" : "Yahoo Finance（可能延迟）",
        candles: [] as Candle[],
        asOf: null as string | null,
        stale: false,
        error: `行情源失败，拿不到 ${symbol} 的K线：${e instanceof Error ? e.message : "未知错误"}`,
      };
    }
  },

  async getQuotes(args: { symbols: string[] }) {
    const quotes = await Promise.all(
      args.symbols.map((s) => {
        const symbol = s.toUpperCase();
        return isCrypto(symbol) ? cryptoQuote(symbol) : stockQuote(symbol);
      }),
    );
    return { quotes };
  },

  async searchSymbols(args: { query: string }) {
    const q = args.query.trim().toUpperCase();
    const catalog = [
      ...CRYPTO_CATALOG.map(([symbol, name]) => ({ symbol, name, kind: "crypto" as const })),
      ...STOCK_CATALOG.map(([symbol, name]) => ({ symbol, name, kind: "stock" as const })),
    ];
    if (!q) return { results: catalog.slice(0, 14) };
    const hits = catalog.filter(
      (c) =>
        c.symbol.toUpperCase().includes(q) ||
        c.name.toUpperCase().includes(q) ||
        c.symbol.replace("-USD", "") === q,
    );
    if (hits.length > 0) return { results: hits.slice(0, 14) };
    const results: { symbol: string; name: string; kind: "crypto" | "stock" }[] = [];
    const product = q.includes("-") ? q : `${q}-USD`;
    try {
      const res = await fetch(
        `https://api.exchange.coinbase.com/products/${product}/ticker`,
      );
      if (res.ok) results.push({ symbol: product, name: `${q} / 美元`, kind: "crypto" });
    } catch {
      /* ignore */
    }
    if (results.length === 0 && /^[A-Z.]{1,6}$/.test(q)) {
      results.push({ symbol: q, name: q, kind: "stock" });
    }
    return { results };
  },

  async getWatchlist() {
    return { items: readWatchlist() };
  },

  async addWatchlist(args: WatchItem) {
    const items = readWatchlist();
    if (!items.some((i) => i.symbol === args.symbol)) {
      items.push(args);
      store.set("watchlist", items);
    }
    return { ok: true as const, items };
  },

  async removeWatchlist(args: { symbol: string }) {
    const items = readWatchlist().filter((i) => i.symbol !== args.symbol);
    store.set("watchlist", items);
    return { ok: true as const, items };
  },

  async getDrawings(args: { symbol: string }) {
    return { drawings: store.get<unknown[]>(`drawings:${args.symbol}`, []) };
  },

  async saveDrawings(args: { symbol: string; drawings: unknown[] }) {
    store.set(`drawings:${args.symbol}`, args.drawings);
    return { ok: true as const };
  },

  async saveState(args: {
    symbol: string;
    timeframe: string;
    lastPrice: number | null;
  }) {
    store.set("state", { ...args, updatedAt: Date.now() });
    return { ok: true as const };
  },

  async getState() {
    const s = store.get<{
      symbol: string;
      timeframe: string;
      lastPrice: number | null;
      updatedAt: number;
    } | null>("state", null);
    return {
      symbol: s?.symbol ?? null,
      timeframe: s?.timeframe ?? null,
      lastPrice: s?.lastPrice ?? null,
      updatedAt: s?.updatedAt ?? null,
      watchlist: readWatchlist(),
      drawings: s?.symbol ? store.get<unknown[]>(`drawings:${s.symbol}`, []) : [],
      judgment: readJudgment(),
    };
  },

  async getJudgment() {
    return { judgment: readJudgment() };
  },

  async saveJudgment(args: Omit<Judgment, "updatedAt" | "source">) {
    const judgment: Judgment = {
      ...args,
      levels: args.levels.map((l) => ({ ...l, symbol: l.symbol.toUpperCase() })),
      updatedAt: new Date().toISOString(),
      source: "本地保存（静态版）",
    };
    store.set("judgment", judgment);
    return { ok: true as const, judgment };
  },

  async refreshJudgment() {
    // No server, no Muse research to trigger. Say so in the panel
    // instead of pretending a refresh is coming.
    return {
      ok: false,
      message:
        "静态版没有服务端，无法触发 Muse 重新研究；判断是导出时的快照（看上方更新时间），关键位状态仍按实时价现算。",
    };
  },

  async saveSettings(args: { settings: string }) {
    store.set("settings", { settings: args.settings, updatedAt: Date.now() });
    return { ok: true as const };
  },

  async getSettings() {
    const s = store.get<{ settings: string; updatedAt: number } | null>(
      "settings",
      null,
    );
    return { settings: s?.settings ?? null, updatedAt: s?.updatedAt ?? null };
  },
};
