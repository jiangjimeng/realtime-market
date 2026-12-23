# 实时行情平台 · Realtime Market

TradingView 风格的实时行情图表，浏览器打开就能用。这是 Muse 空间「实时行情平台」最新版的静态导出（2026-12-24 导出），界面与功能和原空间一致，差别只在后端部分，逐项写在下面「与原空间的差别」，不冒充。

**在线体验**：GitHub Pages 部署后访问仓库的 Pages 地址即可。

## 功能

- BTC / ETH 等加密品种实时行情（Coinbase 公开接口 + WebSocket 推送），美股带时间戳
- 全部周期：3 分 / 5 分 / 15 分 / 1 小时 / 4 小时 / 日 / 周 / 月
- 76 个画线工具（趋势线、斐波那契、矩形供需区、通道、测量、标注…），画线按品种保存
- 138 个指标 + LuxAlgo Smart Money Concepts（BOS / CHoCH / 订单块 OB / EQH / EQL / 强弱高低 / FVG）
- 自选列表实时跳动、搜索品种、价格提醒、对象树、K 线回放
- **判断面板**（顶部「我的判断」）：主判断、情景、证伪条件、短期看法和 BTC/ETH 关键位；关键位在图上是虚线标注，状态（已突破 / 已跌破 / 距现价 ±x.x%）按实时价现算
- **设置自动保存**：指标参数、画线、自选、品种/周期、图表类型、主题、面板、判断面板开关，改完自动存到浏览器 localStorage，刷新恢复上次的样子，不用点保存

## 与原空间的差别（后端部分）

原空间有服务端，静态版没有。以下逐项是差在哪：

1. **判断更新**：原空间里 Muse 每小时研究 BTC/ETH 后把新判断写回服务端，打开着的页面 20 秒内自动换新，面板「刷新」按钮能立刻触发一次研究。静态版没有服务端、也没有 Muse，判断是**导出时的快照**（研究时间 2026-12-23 16:17 UTC，面板上标了「静态版快照」和真实更新时间，超过 2 小时会变黄提示过期）；点「刷新」只会说明这件事，不会假装在更新。关键位状态仍按访客浏览器拿到的实时价现算，这部分是活的。
2. **数据存储**：原空间把设置、画线、自选、当前品种/周期存在服务端数据库，换设备打开还是上次的样子，Muse 也能读到正在看的品种和画线一起研究。静态版全部存在**访客自己浏览器的 localStorage**：清浏览器数据就没了，换浏览器/设备不同步，Muse 读不到访客的画线和自选。
3. **行情源**：加密两边一样，都是 Coinbase Exchange 公开 API + WebSocket，静态版由浏览器直连。美股原空间走服务端行情源（带 as_of 时间戳）；静态版浏览器直连 Yahoo Finance 图表接口，可能延迟，浏览器跨域策略也可能拦截，拦截时图表会明说拿不到数据，不造假数据。
4. **K 线缓存**：原空间服务端按周期缓存 K 线，行情源临时失败时显示缓存并标注。静态版没有服务端缓存，每次直接请求公开源（页面内存里有短期缓存），源失败就报错。
5. **品种搜索**：原空间服务端目录 + 行情源解析任意代码；静态版是本地常用目录 + Coinbase 产品探测，美股代码按代码猜测加入，搜不到的冷门品种可能加不进来。

其余（图表引擎、画线、指标、SMC、判断面板与关键位标注的渲染、设置自动保存的触发时机）与原空间同一份前端代码。`src/App.tsx` 与原空间仅差一行：判断面板的更新说明改成静态版口径（快照不会自动更新），避免冒充每小时研究；`src/smc.ts`、`src/theme.css` 与原空间逐字一致。

## 数据说明

- 加密：Coinbase Exchange 公开 API，实时推送
- 美股：Yahoo Finance 图表接口，可能延迟；见上第 3 条
- 判断快照仅供研究参考，不是投资建议；本站不提供交易功能

## 部署到 GitHub Pages

仓库根目录就是站点根目录（`index.html` + `assets/` + `.nojekyll`）：

1. 把本目录内容推到 GitHub 仓库
2. 仓库 Settings → Pages → Source 选 Deploy from a branch，分支选 `main`、目录选 `/ (root)`
3. 等部署完成，访问 Pages 地址

## 本地运行

```bash
python3 -m http.server 8000
# 打开 http://localhost:8000
```

源码在 `src/`（`smc.ts`、`theme.css` 与原空间逐字一致，`App.tsx` 仅差判断面板一行静态版文案；`api.ts` 是静态版接口垫片，`main.tsx` 是静态入口）。重新打包需要先装依赖（react、@tanstack/react-query、@tradecanvas/chart、lucide-react），然后：

```bash
bun build src/main.tsx --outfile assets/app.js --minify --target=browser --define 'process.env.NODE_ENV="production"'
```

`assets/app.css` 由 Tailwind 从 `src/theme.css` 编译生成（扫描 `App.tsx` 的类名）。

## 署名与许可

- 图表引擎：[TradeCanvas](https://github.com/bonguynvan/tradecanvas)（MIT）
- SMC 指标：Smart Money Concepts [LuxAlgo]，© LuxAlgo，CC BY-NC-SA 4.0（https://creativecommons.org/licenses/by-nc-sa/4.0/），个人非商用；Pine 源码无法在浏览器运行，按其逻辑用 JS 重实现，署名保留在 `src/smc.ts` 文件头
- 与 TradingView、LuxAlgo 无隶属关系
- 本仓库代码仅供个人学习研究
