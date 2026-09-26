# Stock Learning 测试开发前项目分析

> 勘察日期:2026-09-26。本文全部结论来自对源码的逐文件阅读(不含任何推测),关键结论均标注了源码位置。
> 勘察过程零代码改动:未修改业务代码、未新增登录注册、未重构。

---

## 1. 项目概览

| 项 | 结论 |
|---|---|
| 项目定位 | A股模拟炒股学习平台(真实行情 + 完整交易规则 + AI Investment Agent 投教分析) |
| 前端技术栈 | Vue 3.5 + Vite 7 + Pinia 3 + vue-router 4 + klinecharts 10 + marked 18(`web/package.json`) |
| 后端技术栈 | Node.js 22(ESM)+ Express 4.21 + iconv-lite,无 ORM(`server/package.json`) |
| 数据库 | **无数据库**。全部状态为本地 JSON 文件(`data/*.json`),临时文件 + rename 原子写 + .bak 备份(`server/src/store.js`) |
| Redis | **未使用**(全项目无任何引用) |
| Docker | 已使用:多阶段 `Dockerfile`(node:22-alpine,TZ=Asia/Shanghai)+ `docker-compose.yml`(数据卷 ./data:/data、healthcheck、.env 注入) |
| 用户体系 | **无登录/注册**。单用户模拟盘;公网部署时才有可选 Basic Auth 口令(`server/src/auth.js`) |
| 端口 | 默认 8090(`PORT` 环境变量可改);前端 dev 端口 5173(vite proxy `/api` → 8090) |

一句话:这是一个**前后端同进程的 Node 单体应用**——Express 既服务 `/api/*` 也静态托管 `web/dist`,状态全在 JSON 文件里,重启不丢、测试隔离靠 `DATA_DIR` 环境变量换目录。

---

## 2. 项目结构

```
股票学习/
├── 启动.bat                  # Windows 双击启动(GBK+CRLF:装依赖→构建前端→起 8090)
├── package.json              # 根:setup/build/start/dev:server/dev:web/test 聚合脚本
├── Dockerfile / docker-compose.yml / .env.example
├── server/                   # 后端(ESM)
│   ├── src/
│   │   ├── index.js          # Express 入口:全部路由定义在此(约 20 条)
│   │   ├── auth.js           # 可选 Basic Auth(AUTH_USER+AUTH_PASS 均配置才启用)
│   │   ├── store.js          # JSON 文件存储(account/positions/trades/watchlist/snapshots)
│   │   ├── market.js         # 行情服务:腾讯报价/K线/分时/搜索 + 新浪基本面(可注入 fetch)
│   │   ├── service.js        # 业务组装:盘中判定/下单串行队列/账户视图/资产快照
│   │   ├── review.js         # 复盘统计纯函数(FIFO 平仓批次/加权持有天数)
│   │   ├── content.js        # 术语/课程 markdown 读取(id 白名单防穿越)
│   │   ├── engine/           # 交易引擎纯函数:fees/validate/execute/calendar/index
│   │   └── ai/               # AI Agent:agent 主循环/tools/llm/prompts/schemas/context/indicators
│   ├── tests/                # vitest 单测 12 个文件,141 用例
│   ├── evals/                # Agent 离线评估体系(cases.json 29例/run.mjs runner/scoring.mjs 评分)
│   └── scripts/              # t5-verify.mjs(API 流程验收)/ ai-verify.mjs(AI S1-S7 真机验收)
├── web/                      # 前端
│   ├── src/api.js            # 全部前端 API 调用封装(含 SSE 流式解析)
│   ├── src/router/index.js   # 4 条路由
│   ├── src/views/            # Market / StockDetail / Portfolio / Review 四页
│   ├── src/components/       # OrderPanel / SearchBox / AiChat / KLineChart / TermPopover / GuidedTour
│   ├── src/stores/           # Pinia:market(5s轮询) / account / content
│   └── dist/                 # 构建产物(Express 静态托管)
├── data/                     # 运行时 JSON 数据(不手工编辑)
├── content/                  # terms.json + lessons/*.md(只读内容)
└── docs/                     # requirements / architecture / project-state / evaluation / deploy
```

### 实际启动命令(均为项目文档/脚本中已存在的命令,非猜测)

| 场景 | 命令 |
|---|---|
| Windows 一键启动 | 双击 `启动.bat`(自动装依赖 + 构建 + 起服务) |
| 安装依赖 | `npm run setup`(= `npm --prefix server install && npm --prefix web install`) |
| 构建前端 | `npm run build`(= `npm --prefix web run build`) |
| 启动后端(含页面) | `npm start`(= `node server/src/index.js`,默认 8090;换端口 `PORT=8091 npm start`) |
| 后端热更新开发 | `npm run dev:server`(node --watch) |
| 前端热更新开发 | `npm run dev:web`(vite,5173,`/api` 代理到 8090) |
| 数据库启动/初始化 | **无需启动**。首次启动 `store.init()` 自动创建 `data/` 下五个 JSON 文件并写默认值(账户 10 万现金);`DATA_DIR=<目录>` 可把全部状态指到别的目录(测试隔离的关键开关) |
| 单元测试 | `npm test`(= `npm --prefix server run test` = vitest run) |
| Agent 离线评估 | `npm run eval`(真实 LLM,约 30-40 分钟,需已配 key) |
| Docker 部署 | `docker compose up -d --build`(先 `cp .env.example .env` 填口令) |

**当前测试环境如何运行**:没有独立测试环境。单测直接在 `server/` 目录用 vitest 跑纯函数(mock 注入);两条"准集成"路径是 `server/scripts/t5-verify.mjs`(要求人工以 `DATA_DIR` 指向预置目录起 8092 实例后运行)和 `server/scripts/ai-verify.mjs`(要求 8090 实例已配真实 AI key)。日常运行实例走默认 `data/` 目录(含用户真实测试持仓,测试时**必须避开**)。

---

## 3. API 清单

全部路由来自 `server/src/index.js` 逐行确认(没有 OpenAPI/Swagger;最接近的"接口文档"是 `docs/architecture.md` §4)。前端实际调用的接口在 `web/src/api.js` 中一一对应,已全部标注。

**通用约定**(对测试断言至关重要):
- 业务拒绝一律 **HTTP 200 + `{ok:false, reason:"人话原因"}`**;HTTP 5xx 只在服务端内部故障时出现(`index.js:30-36` 的 wrap 兜底)。
- 鉴权:本地默认**无鉴权**;仅当 `AUTH_USER`+`AUTH_PASS` 都配置时启用 Basic Auth,除 `/api/meta/status` 白名单外全部 401(`auth.js`)。
- 除 `POST /api/ai/chat`(SSE)外全部为 JSON。

| 模块 | Method | Path | 参数 | 是否需要认证 | 返回结构 | 用途 |
|---|---|---|---|---|---|---|
| 元信息 | GET | `/api/meta/status` | 无 | 否(鉴权白名单) | `{ok, mode:'live'\|'afterHours', time, tradeDate}` | 盘中/盘后模式 + 当前交易日(healthcheck 专用) |
| 行情 | GET | `/api/market/indices` | 无 | 否 | `{ok, indices:[Quote×3]}` | 上证/深成/创业板三大指数 |
| 行情 | GET | `/api/market/quotes` | `symbols=sh600519,sz000001`(逗号分隔,正则 `^[a-z]{2}\d{6}$` 过滤,≤100 只) | 否 | `{ok, quotes:{[symbol]:Quote}}` | 批量实时报价(现价/五档/涨跌停/PE/PB/换手等,Quote 结构见 §4 前端契约) |
| K线 | GET | `/api/market/kline` | `symbol`、`klt=day\|week\|minute`、`limit`(1..800,默认120) | 否 | day/week → `{ok, bars:[{date,open,close,high,low,volume}]}`;minute → `{ok, timeline:{symbol,date,prevClose,points:[{time,price,volume,avgPrice}]}}` | K线(前复权)/分时;symbol 格式错返回 `{ok:false, reason:'股票代码格式不正确'}` |
| 搜索 | GET | `/api/market/search` | `q=关键词` | 否 | `{ok, list:[{symbol, code, name, board}]}` | 股票联想搜索(腾讯 smartbox,只留沪深A股) |
| 自选 | GET | `/api/watchlist` | 无 | 否 | `{ok, watchlist:[symbol]}` | 自选列表(默认含 sh600519/sz000001) |
| 自选 | POST | `/api/watchlist` | body `{symbol}` | 否 | `{ok, watchlist}` 或 `{ok:false, reason}` | 添加自选(格式校验;上限 30 只:"自选最多 30 只,请先移除一些";重复添加幂等返回 ok) |
| 自选 | DELETE | `/api/watchlist/:symbol` | 路径参数 symbol | 否 | `{ok, watchlist}` | 删除自选(不存在也返回 ok) |
| 账户 | GET | `/api/account` | 无 | 否 | `{ok, account:{initialCash,cash,createdAt}, positions:[{symbol,name,board,totalQty,availableQty,lockedQty,costPrice,last,marketValue,pnl,pnlPct}], totalAssets, marketOk}` | 账户总览+持仓列表(浮盈、T+1 可用量);**副作用**:顺带 `refreshSnapshot()` 更新当日资产曲线;行情失败时 `marketOk:false`、现价字段为 null 而非报错 |
| 交易 | POST | `/api/orders` | body `{symbol, side:'buy'\|'sell', price, qty, note?}`(note≤200 字符截断) | 否 | 成交 `{ok:true, trade}`;拒绝 `{ok:false, reason}` | **买卖同一接口**。完整校验/撮合/落库流程见 §5 |
| 流水 | GET | `/api/trades` | `limit`(0..1000,默认全量) | 否 | `{ok, trades:[Trade]}` | 成交流水,最新在前;Trade 结构见 §4 |
| 复盘 | GET | `/api/review/summary` | 无 | 否 | `{ok, summary:{closedCount,winCount,winRate,totalRealizedPnl,avgHoldDays,maxWin,maxLoss}, closedTrades:[Trade+holdDays], snapshots:{"YYYY-MM-DD":金额}}` | 复盘统计(仅统计已平仓卖出单) |
| 账户 | POST | `/api/account/reset` | 无 body | 否 | `{ok:true}` | 重置:现金回 10 万,清空持仓/流水/快照;**自选保留** |
| 内容 | GET | `/api/content/terms` | 无 | 否 | `{ok, terms:[...]}` | 25 条投资术语 |
| 内容 | GET | `/api/content/lessons` | 无 | 否 | `{ok, lessons:[{id,title}]}` | 课程列表(取 markdown 首行) |
| 内容 | GET | `/api/content/lessons/:id` | 路径参数 id | 否 | `{ok, id, title, markdown}` | 课程详情;不存在 → **HTTP 404** `{ok:false, error:'lesson not found'}`;id 不匹配 `^[a-z0-9-]+$` 防目录穿越 |
| AI | GET | `/api/ai/status` | 无 | 否 | `{ok, configured:bool, model, configPath}` | AI 配置状态(不回传 key) |
| AI | POST | `/api/ai/chat` | body `{message, stream?}`;message 空白 → `{ok:false, reason:'请输入你的问题'}` | 否 | 非流式:`{ok:true, reply, toolCalls}` 或降级;**stream:true 时 SSE**(见 §6) | AI 对话唯一入口(问答与分析);未配置 key → `{ok:false, notConfigured:true}`;同进程 10s 节流 |
| AI | DELETE | `/api/ai/chat` | 无 | 否 | `{ok:true}` | 清空会话历史(data/chat.json) |
| 静态 | GET | 其余任意路径 | — | 否 | `web/dist/index.html` | SPA 回退(非 /api 的 GET) |

**前端调用与后端一一对应**:`web/src/api.js` 封装了以上全部接口(含 `aiChatStream` 的 SSE 逐行解析),不存在前端调用了而后端没有的接口;前端**未**调用 `POST /api/ai/chat` 的非流式形态(仅验收脚本用)。

**Swagger/OpenAPI**:不存在。接口契约的唯一权威是 `server/src/index.js` 源码本身。

---

## 4. 数据库结构

**没有数据库**。持久层是 `data/` 目录下的 JSON 文件(`server/src/store.js`),写入策略为"旧文件复制为 .bak → 写 .tmp → rename 原子覆盖",启动时损坏自动从 .bak 恢复或回退默认。因此没有主键/外键/索引概念,以下按"表"类比描述各文件结构(均取自实际数据文件与源码)。

### account.json —— 账户(单用户全局唯一)
```json
{ "initialCash": 100000, "cash": 96673.97, "createdAt": "2026-08-30T09:54:13.270Z" }
```
- `initialCash` 恒为 100000;`cash` 为当前可用现金(买入扣 含费总额,卖出加 净得款项)。
- **余额相关数据就在这里**,无独立的资金流水表(资金变动只能从 trades 推导)。

### positions.json —— 持仓(键 = 股票代码,即自然主键)
```json
{ "sz000001": { "symbol": "sz000001", "name": "平安银行",
    "lots": [ { "qty": 100, "date": "2026-08-28", "cost": 1170.01 } ] } }
```
- `lots` 是**买入批次数组**(FIFO 消费顺序):`qty` 股数、`date` 买入交易日(T+1 判定依据)、`cost` 该批**含费总成本**(买入额+佣金+过户费)。卖出均价 = `cost/qty`。
- 全部卖光时该 symbol 键被整体删除。
- **没有外键**;与 trades 的关联靠共同字段 symbol。

### trades.json —— 订单/交易记录(追加式数组)
```json
{ "id": "t0001", "time": "2026-08-30T10:46:05.255Z", "tradeDate": "2026-08-28",
  "mode": "afterHours", "note": null, "symbol": "sz000001", "name": "平安银行",
  "side": "buy", "price": 11.65, "qty": 100,
  "fees": { "commission": 5, "stampTax": 0, "transferFee": 0.01 },
  "amount": 1165, "realizedPnl": null,
  "closeLots": { "consumedCost": 1170.01, "lots": [ { "date": "2026-08-28", "qty": 100 } ] } }
```
- `id` 形如 `t0001` 顺序递增(`service.js:nextTradeId`,取最后一条 +1),是唯一接近"主键"的东西。
- 卖出单特有:`realizedPnl`(已实现盈亏 = 净得 − FIFO 批次含费成本)与 `closeLots.lots`(被平批次明细,复盘持有天数用)。买入单 `realizedPnl: null`。
- `price` 是**成交价**(= 当时最新价),可能不等于委托价。

### watchlist.json —— 自选
`["sh600519", "sz000001", ...]`(纯 symbol 数组;重置账户时保留)。

### snapshots.json —— 资产快照(资产曲线)
`{ "2026-08-30": 99989.98, ... }`(日期 → 当日总资产 = 现金 + Σ持仓×现价;每个交易日首次访问 `/api/account` 时写入)。

### chat.json —— AI 会话历史
`[ { "role": "user|assistant", "content": "...", "ts": "ISO时间" } ]`(只存最终问答,不存工具过程;超 200 条截断保留最近 100)。

每个文件都有同名 `.bak`(上一次写入前内容,仅能回退一步)。

**用户/账户体系结论**:
> 当前项目暂无用户/登录注册体系。单一模拟账户(10 万虚拟资金)硬编码于 store 默认值,无用户表、无凭据存储;仅 Docker 公网部署时存在可选的 Basic Auth 口令(环境变量,非数据库)。

---

## 5. 核心业务流程

### 买入(实际代码路径)

```
用户在个股页 OrderPanel 输入价格/数量(可选备注,≤100字,费用实时预览)
    ↓  POST /api/orders  {symbol, side:'buy', price, qty, note}
后端 service.placeOrder → 入内存串行队列(service.js:119-124,防并发双花)
    ↓
handleOrder 逐层校验:
  ① symbol 匹配 /^[a-z]{2}\d{6}$/ → 否则 "股票代码格式不正确,请重新搜索选择"
  ② side ∈ {buy, sell}           → 否则 "订单方向不正确,请刷新页面重试"
  ③ getStatus():盘中判定 + 当前交易日 tradeDate(交易日历来自上证指数日K,失败降级周一~五)
  ④ 腾讯实时报价取该股 quote      → 失败拒绝 "行情暂时获取失败,请稍后再试(已保留你的资金与持仓)"
  ⑤ processOrder 纯函数引擎(engine/index.js → validate.js):
     · 数量:主板/创业板 100 股整数倍;科创板 ≥200 且 1 股递增;非整数/≤0 拒绝
     · 价格:> 0 且精确到分
     · 涨跌停:price 超出 quote.limitUp/limitDown 拒绝
     · 余额:amount(=委托价×qty)+ 费用(佣金 max(万2.5, 5元) + 过户费万0.1) > cash → "现金不足:需 ¥x,可用 ¥y"
    ↓
executeOrder 撮合(execute.js):
  · 即时成交:委托价 ≥ 当前最新价才成交,否则拒绝"未成交(暂不支持挂单等待)"
  · 成交价 = quote.last(最新价,不是委托价;盘后 = 收盘价)
    ↓
更新数据(纯函数返回新状态,由 service 落库):
  · positions: 追加批次 {qty, date: tradeDate, cost: 成交额+佣金+过户费}
  · account.cash -= 成交额 + 费用总额
  · trades: 追加买入单(id 自增,realizedPnl:null)
  · snapshots: 当日总资产刷新
    ↓ (saveAccount / savePositions / addTrade,均 .bak + .tmp + rename 原子写)
返回 { ok:true, trade } → 前端弹出成交回执(成交价/数量/成交额/费用)
```

### 卖出(差异点)

```
同上入口与队列;校验差异(validate.js 卖出分支,顺序刻意为先持仓后价格):
  ① 无持仓 → "没有持有该股票,无法卖出"
  ② qty > 持有总量 → "卖出数量超过持有数量:当前持有 x 股"
  ③ T+1:今日可用(lots 中 date < tradeDate 的股数)== 0 → "今天买入的 x 股明天才能卖(A股 T+1 规则)"
  ④ qty > 今日可用 → "卖出数量超过今日可用:持有 x 股,今日可用 y 股(T+1 规则)"
  ⑤ 数量规则:卖出允许任意股数(含零股),无 100 整数倍限制
  ⑥ 涨跌停、价格精度同买入
撮合:委托价 ≤ 最新价才成交;成交价 = quote.last
落库差异:
  · FIFO 扣减 lots(剩余批次 cost 按比例缩减,保持含费成本语义)
  · trade.realizedPnl = (成交额 − 全部费用) − 被平批次含费成本;closeLots 记录被平批次明细
  · account.cash += 净得款项(成交额 − 印花税0.05% − 佣金 − 过户费)
  · 全部卖光 → 删除该持仓键
```

**行情服务(market.js)**

| 项 | 实际情况 |
|---|---|
| 数据来源 | 腾讯 `qt.gtimg.cn`(实时报价,GBK 解码)、`web.ifzq.gtimg.cn`(K线前复权/分时)、`smartbox.gtimg.cn`(搜索);新浪 `money.finance.sina.com.cn`(财务指标)。东财接口实测不可达已弃用(决策记录见 architecture.md §1) |
| API 形式 | 上游 HTTP GET,服务端代理聚合后以本站 `/api/market/*` 暴露,前端不直连上游 |
| 缓存 | 有,进程内存:报价 3s TTL(按只)、日K当日有效、周K 60s、分时 5s、基本面 24h |
| 轮询 | 前端 Pinia market store 每 **5 秒** setInterval 轮询指数/自选/持仓报价,`visibilitychange` 页面隐藏时暂停(`web/src/stores/market.js`) |
| 是否实时 | 准实时(上游快照 + 双层 3-5s 缓存);盘后买卖按最近收盘价撮合 |
| 异常处理 | 上游:5s 超时 + 重试 2 次(退避 500ms/1s),仍失败抛错。下游:①`/api/account` 行情失败 → `marketOk:false` + 现价 null,页面显示"—"不阻塞;②下单时行情失败 → 拒单"行情暂时获取失败"(资金持仓不受影响);③快照刷新失败静默跳过;④前端行情区显示降级横幅并保留旧数据;⑤交易日历失败降级"周一至五即交易日"(节假日会误判,代码已注释接受) |

---

## 6. AI Agent 分析

代码位置:`server/src/ai/`(agent.js 主循环 / tools.js 工具层 / llm.js LLM 客户端 / prompts.js 系统提示词 / schemas.js 输出校验 / context.js 会话历史 / indicators.js 技术指标)。

| 项 | 实际情况 |
|---|---|
| 入口 API | `POST /api/ai/chat`(唯一对话入口);辅助:`GET /api/ai/status`、`DELETE /api/ai/chat` |
| 请求参数 | `{ message: string }`;可选 `stream: true` 切 SSE。message 截断至 1000 字符进 LLM、500 字符落历史 |
| 模型 | 智谱 GLM,默认 `glm-5.3-flash`,OpenAI 兼容 `POST {baseUrl}/chat/completions`,baseUrl 默认 `https://open.bigmodel.cn/api/paas/v4`,temperature 0.3。**思考模式强制开启**(GLM-5.3 官方不允许关闭),可选 `reasoning_effort: low` 提速但不建议 |
| Function Calling | 是,标准 OpenAI `tools`/`tool_calls` 格式,`tool_choice: 'auto'`。**同一轮的多个工具并行执行**(Promise.all),结果按原序回填 |
| 是否 SSE | 是。前端默认走流式 |
| SSE 具体接口 | `POST /api/ai/chat`,body `{message, stream:true}`;响应 `Content-Type: text/event-stream`,`data: {JSON}\n\n` 逐事件下发:`{type:'reasoning', round, text}`(思考增量)、`{type:'tool', name, args}`(发起工具)、`{type:'tool_done', name, ok}`(工具完成)、`{type:'answer', reply, toolCalls}`(最终答案)、`{type:'error', reason}` |
| 10 秒节流 | 同进程 10 秒内仅接受一次提问,超频返回 `{ok:false, reason:'问得太快啦…'}`(429 语义,agent.js 模块级变量) |

### 工具清单(10 个,全部只读;tools.js 中注册表物理上不含任何下单能力)

| Tool | 参数 | 作用 | 返回(要点) |
|---|---|---|---|
| `search_stock` | `keyword`(必填) | 名称/拼音/代码 → 规范 symbol,实体解析的唯一途径 | `{candidates:[{symbol,code,name,board}]}`(≤8条) |
| `get_account` | 无 | 账户全局概览 | 现金/总资产/每只持仓(数量/可用/锁定/成本价/现价/浮盈)/marketOk |
| `get_position` | `symbol`(必填) | 单只持仓深度详情 | 全部批次(qty/买入日/均价/含费成本)/聚合成本/现价/浮盈/可卖量;未持有返回 `{error:'用户没有持有 x'}` |
| `get_trade_history` | `symbol?`、`limit?`(默认20,1..100) | 历史流水(含买入理由与已实现盈亏) | 逐笔:时间/方向/价格/数量/费用合计/备注/realizedPnl |
| `get_stock_quote` | `symbol`(必填) | 实时报价 | 现价/涨跌幅/开收高低/量额/换手/PE/PB/振幅/涨跌停/买卖一档/报价时间 |
| `get_stock_kline` | `symbol`、`period?`(day\|week)、`limit?`(默认60,10..250) | K线原始数据(前复权) | `{bars:[{date,open,close,high,low,volume}]}` |
| `calculate_indicators` | `symbol`、`period?` | 程序算好的技术指标(提示词明确禁止 LLM 自己心算) | MA5/10/20/60、MACD、RSI14、量比、20日区间位置、波动率、近5日涨跌幅 |
| `get_stock_fundamentals` | `symbol`(必填) | 基本面(新浪财务)+ 实时估值 | 最近两个年报+最新季报 9 项指标 + PE/PB/总市值 |
| `get_market_context` | 无 | 大盘环境 | 三大指数涨跌幅 + 盘中/盘后模式 + tradeDate |
| `get_portfolio_risk_snapshot` | 无 | 全持仓风险快照(每只盈亏%/RSI/MACD柱/量比/波动率/区间位置,按风险粗排) | 提示词规定"哪些持仓风险大"类问题必须优先用它,禁止逐只循环 |

### Agent 决定调哪个工具的真实机制

**没有独立的意图识别/实体识别模块**——意图与实体完全由 LLM 承担:
1. 系统 prompt(`prompts.js`)写入"标准分析路径":`search_stock → get_position/get_account → get_stock_quote + get_market_context → calculate_indicators + get_stock_fundamentals → 综合判断`,以及并行调用、禁止重复调用、全持仓问题用 risk_snapshot 等铁律。
2. LLM 第一轮输出 tool_calls(可多个,并行执行)→ 结果回填 → 继续循环;`symbol` 参数由上一轮 `search_stock` 的结果提供(运行时实体解析,无硬编码映射表)。
3. 循环直到 LLM 输出纯文本(无 tool_calls),`schemas.js extractJson` 提取 JSON → `validateReply` 校验(intent/decision/confidence/stanceText/suggestion 必填,symbol 须匹配规范格式,facts/reasons/risks/coachQuestions 规范化)。
4. 工具调用触顶 **12 次** → 追加"不许再调工具、基于已查数据收尾、未查到的注明未查询"的强制收尾 prompt。
5. 每轮 LLM 的流式思考增量(delta.reasoning_content)实时经 SSE 下发。

**防编造闸门**(agent.js):回复带了 facts 或给出了方向性结论,但本轮一次工具都没调 → 打回重查(预算 1 次:"严禁凭记忆编造数字,历史对话里的数字也视为过期");仍不查 → 拦截,返回 fallback 提示。JSON 校验失败也有 1 次修复重试,再失败降级为原文人话回复。

**错误处理**:LLM 429/网络错误退避重试(5s/15s);401/400/余额类直接失败;任何 agent 层异常都返回 `ok:true` + `fallbackReply`("AI 服务暂时不可用…行情与交易功能不受影响"),不抛 5xx;SSE 以 `error` 事件收尾。

### 示例:"我买的平安银行现在该不该卖?"的真实执行链

```
POST /api/ai/chat {message:"我买的平安银行现在该不该卖?"}
    ↓ (LLM 承担意图理解,无独立意图识别模块)
第 1 轮 LLM → tool_calls: search_stock{keyword:"平安银行"} 与 get_market_context{} 同轮并行
    ↓  前者得 symbol=sz000001
第 2 轮 LLM → tool_calls: get_position{symbol:"sz000001"} + get_stock_quote{symbol:"sz000001"}
             + calculate_indicators{symbol:"sz000001"} + get_stock_fundamentals{symbol:"sz000001"}(无依赖,同轮并行)
    ↓  (若用户有多只持仓,prompt 铁律要求先反问是哪一只,或用 get_portfolio_risk_snapshot)
LLM 输出最终 JSON → extractJson → validateReply → 防编造闸门(本轮有工具调用,放行)
    ↓  落盘 chat.json(仅 user 消息 + assistant 的 suggestion)
SSE: data:{type:'answer', reply:{intent, symbol, decision, stanceText, confidence,
     facts:{...真实查到的数字}, analysis:{trend,technical}, reasons[], risks[],
     coachQuestions[], suggestion}, toolCalls:N}
```
行为红线(实测评估基线 2026-09-10,29 例):Intent 识别 100%、幻觉风险(未查先答)0%、决策均带"下单请自行操作"(不代客交易)。

---

## 7. 前端页面

路由(`web/src/router/index.js`)+ 页面实测交互点:

| 页面 | 路径 | 核心功能 | 调用 API | 表单/关键交互 |
|---|---|---|---|---|
| 行情 | `/`(Market.vue) | 指数主次卡、自选列表增删、搜索联想 | `getIndices/getQuotes/getWatchlist/addWatch/removeWatch/search/getStatus`(5s 轮询) | SearchBox 搜索框(联想点击跳个股页);盘后模式角标;行情失败降级横幅 |
| 个股详情 | `/stock/:symbol`(StockDetail.vue) | 分时/日K/周K 切换(klinecharts,红涨绿跌)、五档盘口量条、指标术语弹卡、**下单抽屉** | `getKline/getQuotes/getStatus` | **OrderPanel 是全站核心表单**:买/卖切换、价格(默认填现价)、数量+快捷手数按钮、备注(≤100)、费用预览、人话拒绝提示、成交回执弹层 |
| 持仓 | `/portfolio`(Portfolio.vue) | 账户摘要、SVG 资产曲线、持仓表(T+1 锁定角标)、历史成交表、**重置账户** | `getAccount/getTrades/getReview/resetAccount` | 重置**双确认**:需手动输入"重置"二字,错填被拦截 |
| 复盘 | `/review`(Review.vue) | 胜率/盈亏/持有天数统计卡、平仓明细表、课程列表+阅读进度(markdown 渲染)、术语辞典 | `getReview/getTerms/getLessons/getLesson` | 术语搜索框(本地过滤) |
| AI 对话 | 全局浮动按钮 → 抽屉(AiChat.vue,`#ai` 深链接可直开) | SSE 流式思考过程展示、工具进度逐条打勾、facts 数据卡、清空会话 | `aiStatus/aiChatStream/aiClear` | 聊天输入框;未配置 key 时展示配置指引 |

另:App.vue 壳(三 tab + 现金实时显示 + 盘后角标)、GuidedTour 新手 6 步导览(localStorage 记忆)、TermPopover 术语悬浮卡。

**最值得做 UI 自动化测试的**:①`/stock/:symbol` 下单全流程(费用预览 → 提交 → 人话拒绝/成交回执 → 持仓页数字联动);②持仓页重置双确认;③行情页搜索联想跳转;④自选增删;⑤AI 抽屉的流式渲染冒烟。K 线画布渲染适合做冒烟(截图/无报错)而非深度断言。

**登录/注册页面说明**:
> 当前项目不存在登录/注册页面。本地运行完全无鉴权;Docker 公网部署时浏览器弹的是 HTTP Basic Auth 原生登录框(非应用内页面),由 `AUTH_USER/AUTH_PASS` 环境变量控制。

---

## 8. 当前测试情况

| 项 | 实际情况 |
|---|---|
| 测试框架 | **vitest 3.2.4**(仅后端,`server/package.json` devDependencies;前端无任何测试依赖) |
| 测试文件位置 | `server/tests/*.test.js` 共 12 个文件 |
| 测试数量 | **141 个用例**(逐文件 grep 统计:ai-agent 23、market 19、ai-indicators 16、validate 16、store 13、eval-scoring 13、execute 8、fees 9、review 10、calendar 5、auth 6、ai-sse 3) |
| 覆盖的功能 | 交易引擎(费用边界/四舍五入、买卖校验、撮合/T+1/FIFO 盈亏、交易日历)、JSON 存储(原子写/损坏恢复)、复盘统计、行情解析(全部用注入 fetch 的 mock 响应)、Basic Auth、AI(指标计算、agent 循环含防编造闸门/触顶/修复重试、SSE 流分片拼装)、评估评分函数 |
| API 测试 | **没有真正的 HTTP 集成测试**(测试全部直接 import 函数,不起 Express)。最接近的是验收脚本 `server/scripts/t5-verify.mjs`:真实 HTTP 请求打 8092 实例,断言 买入→T+1拒绝→卖出盈亏→账户→流水→复盘→重置 全链路(需人工预置 DATA_DIR 起服务,一次性验收用,非自动化回归) |
| 前端测试 | **无** |
| E2E | **无** |
| Mock | 有,两种形态:引擎纯函数无 IO 无需 mock;`createMarket({fetchImpl})` / llm 层依赖注入假 fetch /假 SSE 流 |
| CI | **无**(无 .github/workflows) |
| Agent 评估 | 有独立体系:`server/evals/`(cases.json 29 例/31 轮、scoring.mjs 15 项指标、run.mjs 零侵入 runner、reports/ 基线报告)。真实 LLM + 真实工具,是现成的"AI Evaluation"参考实现 |

---

## 9. 环境与依赖

| 项 | 内容 |
|---|---|
| Node.js | 实际运行 v22.14.0;README 要求 ≥20;Docker 用 node:22-alpine;package.json 未写 engines 字段 |
| Python | 项目本身不用 Python(计划中的测试项目才需要) |
| requirements.txt | 无(Python 不适用) |
| Dockerfile | 有(仓库根,多阶段:web 构建层 → node:22-alpine 运行层,TZ=Asia/Shanghai、DATA_DIR=/data、非 root) |
| docker-compose.yml | 有(8090 端口、./data:/data 数据卷、healthcheck 打 `/api/meta/status`、env 从 .env 注入) |
| 环境变量 | `PORT`(默认8090)、`DATA_DIR`(默认仓库 data/,**测试隔离关键**)、`AUTH_USER`/`AUTH_PASS`(可选,配齐才启用 Basic Auth)、`ZHIPU_API_KEY`、`AI_MODEL`、`AI_BASE_URL`、`AI_REASONING_EFFORT`(均可选) |
| .env.example | 有(仓库根;含 AUTH_USER/AUTH_PASS/ZHIPU_API_KEY 占位,已脱敏) |
| 仓库外配置 | `~/.stock-learning/ai.json`:`{apiKey, model?, baseUrl?, reasoningEffort?}`(AI 配置优先级:env > 该文件) |
| 第三方 API | 腾讯行情三域名(qt.gtimg.cn / web.ifzq.gtimg.cn / smartbox.gtimg.cn)、新浪财务 money.finance.sina.com.cn —— **免费、无需 Key**;智谱 open.bigmodel.cn —— **需要 ZHIPU_API_KEY(付费)** |
| 外部服务依赖 | 行情接口必须能直连(本机系统代理 127.0.0.1:7897 只给 Google/Stitch 用,行情直连);AI 功能必须能访问智谱;二者皆不可用时交易/行情仍可用(AI 提示未配置/降级) |
| 敏感信息 | 无需提供任何真实 Key 给测试项目;AI 用例若要真跑需自备 key(不入库红线) |

---

## 10. P0/P1/P2 测试范围

从"测试开发实践价值"出发(不评价代码质量),基于实际存在且可测的功能:

### P0:必须测试(核心资金安全链路 + 高频读接口)

1. **买入成功链路**(POST /api/orders buy):合法下单 → 成交回执字段完整 → data JSON 三文件(account.cash/positions.lots/trades)状态正确 → /api/account 视图勾稽
2. **卖出成功链路 + FIFO 盈亏**:多批次持仓部分/全部卖出 → realizedPnl 与手算一致 → 剩余批次成本按比例缩减 → 清仓后持仓键删除
3. **T+1 规则**:当日买入当日卖被拒("今天买入的 x 股明天才能卖")、跨交易日可卖、部分卖出后可用量递减、周末盘后买入的交易日归属
4. **下单拒绝矩阵**:数量规则(100 整数倍/科创板≥200/卖出任意股数)、价格精度(非分位)、涨跌停越界、资金不足、未持有股票卖出、卖出超可用、买压价低于现价拒绝挂单
5. **账户视图一致性**(GET /api/account):totalAssets = cash + Σ市值、costPrice/pnl/pnlPct 计算、availableQty 与下单 T+1 同口径、marketOk 降级语义
6. **行情只读接口契约**:/api/market/quotes(Quote 全字段存在与类型)、kline(bars 结构/limit 边界/非法 symbol 拒绝)、search(命中/空结果)、indices(恒 3 条)
7. **账户重置**(POST /api/account/reset):现金回 10 万、持仓/流水/快照清空、**自选保留**
8. **自选 CRUD**:增/删/重复添加幂等/30 只上限拒绝/非法 symbol 拒绝

### P1:重要测试

1. 流水接口(GET /api/trades):limit 语义、最新在前、id 递增连续、字段完整
2. 复盘统计(GET /api/review/summary):胜率/加权持有天数/最大盈亏与手算一致、空数据 null 字段
3. 内容接口:课程列表/详情、不存在课程 404、非法 id(如 `../`)防穿越
4. /api/meta/status:mode 与 tradeDate 语义(盘后/周末)
5. Basic Auth:无凭据 401、错误密码 401、白名单 /api/meta/status 免凭据、未配置环境变量时全放行
6. AI Agent 工具链路(真 LLM 或评估体系):search_stock 前置、"全持仓风险"用 risk_snapshot 而非循环、facts 数字与账户数据一致、不代客交易
7. 防编造闸门与降级:零工具带数据被拦截、非法 JSON 修复重试、LLM 异常 fallbackReply
8. SSE 协议:事件序列(reasoning/tool/tool_done/answer)、stream=false 兼容形态
9. 10 秒节流:连续两次提问第二次被拒
10. 前端 UI(Playwright):下单抽屉全流程、重置双确认、搜索联想跳转、自选增删
11. 存储韧性:JSON 损坏后从 .bak 恢复、缺失文件自动建默认

### P2:可后续测试

1. 资产快照日更逻辑(同日幂等覆盖)
2. 分时数据解析(差分分钟量、均价线)
3. 基本面解析(新浪页面结构耦合,上游改版即碎,断言宜宽松)
4. 技术指标数值正确性(与知名库交叉验证)
5. 新手导览/课程阅读进度(localStorage)
6. K线图渲染冒烟(canvas 截图基线)
7. AI 长会话历史截断(200→100)
8. Docker 镜像冒烟(时区/healthcheck/401)
9. 并发下单(串行队列防双花)——需要受控并发手段

---

## 11. 自动化测试建议

### API 自动化(pytest + requests)——最适配的接口

独立测试项目用 Python 完全可行(黑盒 HTTP,与被测端技术栈无关)。被测服务起法:`PORT=8092 DATA_DIR=<临时目录> node server/src/index.js`。

最适合打头的接口(按序):
- `POST /api/orders` —— 业务规则最密集(§10 P0-1~4 全在这一个接口上),且 `ok:false + reason` 的人话拒绝断言非常稳定
- `GET /api/account` —— 每次交易后的勾稽断言锚点
- `GET/POST/DELETE /api/watchlist`、`GET /api/trades`、`GET /api/review/summary`、`POST /api/account/reset` —— 状态可全控(直接预置 DATA_DIR JSON)
- `GET /api/market/*` —— 只断言**结构契约**(字段存在/类型/边界拒绝),不断言具体数值(上游实时数据不可控)
- `/api/content/*`、`/api/meta/status`、`/api/ai/status` —— 低成本补覆盖
- 慎入:`POST /api/ai/chat` 真跑(见 §12),默认用标记隔离

### 数据库校验(API 操作 → 校验落库)

没有 MySQL,对应物是 **data/*.json 文件断言**(测试项目提供一个 `datadir` 读文件工具即可),以及双重勾稽:

```
POST /api/orders (买入)
    ↓
读 DATA_DIR/positions.json  → 批次 {qty, date, cost} 断言
读 DATA_DIR/trades.json     → 新增一笔、id 递增、fees 三项断言
读 DATA_DIR/account.json    → cash = 原值 − 成交额 − 费用(逐项到分)
    ↓
GET /api/account → 视图字段与文件状态交叉勾稽(totalAssets/costPrice/availableQty)
```

同样适用于:reset 后四文件状态、卖出后 FIFO 批次残余、watchlist 30 上限、.bak 恢复(手工损坏主文件再重启服务)。注意断言金额必须用"逐项四舍五入到分"的同套规则手算,避免浮点比较误差。

### UI 自动化(Playwright)

| 页面 | 场景 | 理由 |
|---|---|---|
| `/stock/:symbol` | 买入:填价/量 → 费用预览 → 提交 → 成交回执 → 跳持仓页见新持仓 | 核心业务全链路,DOM 断言点丰富 |
| 同上 | 拒绝路径:非法数量 → 页面出现人话警告,无回执 | 与 API 拒绝矩阵呼应 |
| `/portfolio` | 重置双确认:错填文字被拦、输入"重置"后账户回 10 万 | 防误操作关键交互 |
| `/` | 搜索联想:输入"茅台"→ 下拉命中 → 跳转 `/stock/sh600519` | 高频入口 |
| `/` | 自选添加/移除后列表刷新 | 状态联动 |
| 全站 | AI 抽屉打开、欢迎语、未配置指引(#ai 深链接) | 可脱离 LLM 测(不配 key 走 notConfigured 分支) |
| `/stock/:symbol` | K线切换 分时/日K/周K 无 JS 报错(canvas 冒烟截图) | 渲染层脆弱点 |

前置:测试前用 `resetAccount` API + 预置 DATA_DIR 把状态归零;并播种 localStorage `guide-tour-done` 跳过新手导览(项目截图脚本已有先例)。

### 性能测试(Locust)

- `GET /api/market/quotes?symbols=...`(批量 60 只)—— 最热的轮询接口(前端 5s/次)
- `GET /api/account` —— 持仓多时触发"报价聚合 + 交易日历 + 快照写盘",是最重的读接口
- `GET /api/meta/status` —— healthcheck 打点
- `GET /api/market/search?q=`、`GET /api/market/kline` —— 缓存命中/穿透两态
- **不要压** `POST /api/ai/chat`(10s 内存节流 + 外部 LLM 按量计费 + 单次 40-90s)和 `POST /api/orders`(串行队列本身限吞吐,压测会制造大量脏数据,须单独设计)

### AI 测试(LLM / Agent Evaluation)

项目已有现成体系可继承(`server/evals/`,Node 侧),独立 Python 测试项目可平移其方法论:
- **离线评估**(有 key 时稀疏跑):复用 cases.json 的断言模型——`intent ∈ 期望集`、`symbol` 实体正确、`toolsMust/toolsMustNot`、`facts` 数字与 fixture 持仓一致、decision 合法;29 例跑一轮约 30-40 分钟
- **结构回归(推荐,不花钱)**:不配 key 断言 `notConfigured` 分支;或用假 baseUrl 指向本地 mock LLM 断言 agent 的"防编造闸门/JSON 修复重试/触顶收尾/10s 节流"等控制流行为(与单测 ai-agent.test.js 思路一致,但在 HTTP 层做)
- **不推荐**:把"该不该卖"类开放问题的结论正确性做成 CI 断言(LLM 非确定性,只可断言结构/工具行为/数据一致性,不可断言投资结论)

---

## 12. 当前项目存在的测试开发限制

1. **无数据库**:状态是 JSON 文件,没有 SQL 层;传统"API→DB 校验"要改为"API→JSON 文件校验",且服务进程持有写权,测试侧只读。
2. **无用户体系**:无登录注册、无多用户、无 token;测试不需要处理认证(除非启用 Basic Auth 变体),但也测不到权限隔离类需求。
3. **行情依赖外部免费接口**:上游无 SLA,字段契约可能漂移(历史上东财→腾讯切换已发生过一次);测试须网络可达,且只能做结构断言;无内置 mock server,弱网/异常注入要靠测试项目自建代理或 hosts 技巧。
4. **AI 依赖真实 LLM**:费钱、慢(单次 40-90s)、非确定性、10s 节流;节流状态在进程内存,测试只能靠重启服务或用例间隔 ≥10s 复位。
5. **无 OpenAPI 文档**:契约唯一权威是 `server/src/index.js`,接口变更时测试项目无 schema 文件可对比(建议测试项目自己维护 jsonschema)。
6. **无 CI**:一切本地跑。
7. **前端零测试设施**:无 vitest 配置、无组件测试依赖,Playwright 只能从黑盒 UI 层切入。
8. **交易日历/盘中判定与真实时间耦合**:T+1、盘后模式等用例受"今天星期几"影响;可行解是用 DATA_DIR 预置批次日期(把"买入日"造在过去或今天)控制 T+1 状态,以及读 `/api/meta/status` 动态取 tradeDate 再构造用例。
9. **成交价 = 最新价**:买入成交价随行情实时变动,断言金额必须"基于响应里的 trade.price 回算"而非委托价。
10. **被测数据与日常数据同构**:默认 data/ 目录含用户真实练习数据,测试**必须**用独立 DATA_DIR,否则污染(项目红线:不手工编辑 data/)。
11. **单进程单实例约束**:同端口不能并存两个实例(端口占用直接退出),测试 fixture 要管好起停与端口分配。

---

## 13. 推荐的测试项目架构

独立目录/仓库(与业务仓库分离),推荐布局:

```
stock-learning-tests/
├── requirements.txt            # pytest, requests, jsonschema, pytest-html, playwright, locust
├── pytest.ini / pyproject.toml # markers: smoke / regression / ai / ui / perf
├── conftest.py                 # 核心 fixture:
│                               #   server(subprocess 起被测服务:PORT=8092、DATA_DIR=tmp_path 副本、
│                               #          不配 AUTH、不配 ZHIPU_API_KEY;teardown 杀进程)
│                               #   api(http client 封装,统一断言 ok/reason 约定)
│                               #   datadir(读 DATA_DIR 下 JSON 的只读工具)
│                               #   seed_*  (预置持仓/流水/自选:直接写 JSON 后再起服务)
├── api/                        # 按模块封装 client(orders.py / account.py / market.py / ai.py)
├── schemas/                    # 手工维护的响应 jsonschema(Quote/Trade/Account/Reply)
├── tests/
│   ├── test_smoke.py           # status/账户初始 10 万/首页 200
│   ├── test_order_buy.py       # P0 买入链路 + 落库断言
│   ├── test_order_sell.py      # P0 卖出 FIFO/盈亏
│   ├── test_order_reject.py    # P0 拒绝矩阵(参数化)
│   ├── test_t1_rule.py         # T+1 边界
│   ├── test_account.py / test_watchlist.py / test_market_contract.py
│   ├── test_auth.py            # AUTH 变体(起第二个带 AUTH_USER/PASS 的实例)
│   └── ai/                     # @pytest.mark.ai(需 key,CI 默认 skip):工具链路/facts 真实性
├── ui/                         # playwright:下单全流程/重置双确认/搜索跳转
├── perf/                       # locustfile:quotes/account/status
└── evals/                      # 平移 server/evals 的 cases 断言模型(可选)
```

关键设计决策(均由本项目特性直接推出):
- **fixture 管服务生命周期**,每类用例用干净的 DATA_DIR;预置状态走"先写 JSON 再起服务",不碰运行中的实例
- 金额断言复刻"逐项四舍五入到分"规则,用 `trade.price` 回算而非委托价
- 行情接口只做结构契约断言;AI 用例独立 marker,默认跳过
- 响应断言基线:业务失败 = HTTP 200 + `ok:false`;唯一例外课程 404

---

## 14. 第一阶段应该实现什么

**第一条自动化测试应该测:`POST /api/orders` 的买入成功链路(含落库校验)。**

具体形态(一条用例即可立住整个测试项目的骨架):

```
前置:conftest 以 PORT=8092 + 空临时 DATA_DIR 起被测服务(不配任何 key/口令)
步骤:
  1. GET  /api/meta/status          → 记录 tradeDate
  2. GET  /api/market/search?q=平安银行 → 取 sz000001(顺带验证搜索可用)
  3. GET  /api/market/quotes?symbols=sz000001 → 取现价 last
  4. POST /api/orders {symbol:"sz000001", side:"buy", price:现价, qty:100}
     → 断言 HTTP 200 + ok:true + trade.tradeDate==第1步 tradeDate
       + trade.price == 现价(盘中)/近似(盘后)、fees 三项 == 按费率手算
  5. 读 DATA_DIR/data/*.json:
       account.cash == 100000 − trade.amount − fees.total(到分)
       positions["sz000001"].lots == [{qty:100, date:tradeDate, cost:amount+佣金+过户费}]
       trades 末笔 id=="t0001"、side=="buy"、realizedPnl==null
  6. GET /api/account → totalAssets、costPrice、availableQty 与文件状态勾稽
```

**为什么是它,而不是别的:**

1. **它是全项目的业务心脏**——买入同时穿过参数校验、行情获取、费用计算、撮合、T+1 批次、余额扣减、四文件原子落库、账户视图勾稽,一条用例覆盖了 §10 P0 的第 1、5 条;这个项目存在的意义就是模拟交易,测它价值最高。
2. **结果完全确定、可精确断言**——成交价、费用、余额全部由纯函数引擎决定(费率/最小佣金/四舍五入都是显式规则),不依赖 AI、不费钱、毫秒级返回;对比之下行情接口只能弱断言结构、AI 接口慢且非确定。
3. **它顺带验证了测试项目的全部基建**——服务起停 fixture、DATA_DIR 隔离是否真的干净、JSON 文件读取工具、行情依赖的外网可达性,第一次跑通它,后面 20 条用例都是复制粘贴的变体(拒绝矩阵、卖出、T+1 全部复用同一套 fixture 和断言工具)。
4. **它有现成的断言基准**——`server/scripts/t5-verify.mjs` 已经手工验证过同样的断言点(买入成交 → T+1 拒绝 → 卖出 FIFO 盈亏),第一条用例等于把这条一次性验收脚本固化成可重复回归,风险最低、收益立现。
5. **失败信号最强**——这条链路任何一环坏(行情源切换、费率改动、存储写坏),它都会第一个红,正是回归测试要的哨兵。

第一阶段(1~2 周)落地顺序建议:①conftest 服务 fixture + api client + datadir 工具 → ②上述买入主链路 1 条 → ③拒绝矩阵参数化(P0-4,纯后端无行情波动风险,拒绝路径连行情都不需要走到撮合)→ ④卖出 FIFO + T+1(P0-2/3)→ ⑤watchlist/reset(P0-7/8)→ ⑥Playwright 买入 UI 全流程。AI 用例与性能压测放第二阶段。
