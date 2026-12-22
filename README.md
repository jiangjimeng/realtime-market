# 实时行情平台 · Realtime Market

TradingView 风格的实时行情图表，浏览器打开就能用。

**在线体验**：GitHub Pages 部署后访问仓库的 Pages 地址即可。

## 功能

- BTC / ETH 等加密品种实时行情（Coinbase 公开接口 + WebSocket 推送），美股带时间戳
- 全部周期：3 分 / 5 分 / 15 分 / 1 小时 / 4 小时 / 日 / 周 / 月
- 76 个画线工具（趋势线、斐波那契、矩形供需区、通道、测量、标注…），画线按品种保存
- 138 个指标 + LuxAlgo Smart Money Concepts（BOS / CHoCH / 订单块 OB / EQH / EQL / 强弱高低 / FVG）
- 自选列表实时跳动、搜索品种、价格提醒、对象树、K 线回放
- **设置自动保存**：指标参数、画线、自选、品种/周期、图表类型、主题、面板，改完自动存到浏览器 localStorage，刷新恢复上次的样子，不用点保存

## 数据说明

- 加密：Coinbase Exchange 公开 API，实时推送
- 美股：Yahoo Finance 图表接口，可能延迟；浏览器跨域策略可能拦截，拦截时图表会明说拿不到数据
- 本站不提供交易功能，行情仅供研究参考

## 本地运行

```bash
python3 -m http.server 8000
# 打开 http://localhost:8000
```

源码在 `src/`，用 bun 打包：

```bash
bun build src/main.tsx --outfile assets/app.js --minify --target=browser
```

## 署名与许可

- 图表引擎：[TradeCanvas](https://github.com/bonguynvan/tradecanvas)（MIT）
- SMC 指标：Smart Money Concepts [LuxAlgo]，© LuxAlgo，CC BY-NC-SA 4.0，个人非商用；按其 Pine 源码逻辑用 JS 重实现
- 本仓库代码仅供个人学习研究
