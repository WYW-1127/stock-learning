# 项目状态(project-state)

> **每次开发会话:开场先读我,收工必更新我。** 最后更新:2026-12-19

## 一句话现状

**AI Investment Agent 全部完成并真机验收通过**(glm-5.3-flash,七场景 S1–S7 全过)。项目 v1 + AI 功能交付。**AI 已改 SSE 流式输出**(思考过程实时显示,质量优先,单次分析约 40-90s)。**2026-09-04:已 Docker 化 + Basic Auth 口令保护,具备云服务器公网部署能力**(docs/deploy.md,待用户实际部署)。**2026-09-09:AI 纳入基本面并更名「AI Investment Agent」**。**2026-09-10:建成 Agent 离线评估体系并跑出首份真实基线**(29 例/31 轮,docs/evaluation.md,Intent 100%/幻觉风险 0%)。**2026-12-19:AI Key 支持页面可视化配置**(⚙设置面板/验证连接/保存即生效/Docker 持久化),单测 141→164;**同日升级:页面配置多提供商接入**(OpenAI 兼容 7 家预设/自定义端点,参考 pi-ai,模型名自由填写),单测 164→173。**2026-12-19 晚(续):补齐本地自动化测试**——后端 21 文件 316 用例 + 前端 6 文件 114 用例 = **430 用例全绿**(Vitest,仅本地运行,未接 CI,未 push)。

## 已完成

- [x] 需求澄清与设计文档(brainstorming 全流程,用户已确认)
- [x] 技术方案:Node 全栈(方案一),真实行情,完整交易规则,随时可交易
- [x] Stitch 设计稿:5 屏已拉取审阅(`design/stitch/`),4 处已知偏差实现时修正(见 requirements.md §6)
- [x] Stitch MCP 接入:代理补丁 + 包装脚本(仓库外 `~/.zcode/stitch-proxy/`),doctor 体检通过
- [x] 文档体系:README / AGENTS / requirements / architecture / 本文件 / implementation-plan
- [x] GitHub 仓库:`WYW-1127/stock-learning`(私有),main 分支已推送
- [x] **T1 项目骨架**:Express 服务(8090,静态托管+SPA回退+status接口)、Vue3 壳(设计令牌/三tab布局/4页桩)、内容(25条术语+6篇课程)、启动.bat;安装/构建/启动验收通过
- [x] **T2 交易引擎 + 单元测试**:engine/{fees,validate,execute,calendar}.js 纯函数;vitest 38 用例全绿(费用最低佣金边界/四舍五入、板块手数、涨跌停边界、T+1 批次、FIFO 盈亏、资金校验、日历跨周末)。实现中发现并修正两处规则认知:①卖出允许任意股数(零股),整数倍限制仅约束买入;②卖出校验先查持仓再查价格边界(错误信息更友好)
- [x] **T3 本地存储**:server/src/store.js — 五文件(account/positions/trades/watchlist/snapshots)读写;临时文件+rename 原子写(Windows EPERM 重试兜底);写前 .bak;init() 损坏自动从 .bak 恢复/回退默认并返回 notice;reset(保留自选);DATA_DIR 环境变量可覆盖目录;index.js 启动时 init 并 ASCII 输出恢复提示;vitest 13 用例全绿。实现决策:.bak 存"上一次写入前"内容(只能回退一步);流水 addTrade 追加、getTrades(limit) 最新在前;自选默认 ["sh600519","sz000001"]
- [x] **T4 行情服务**:server/src/market.js — 腾讯实时报价(GBK 解码、五档、涨跌停、批量 60 自动分批、3s TTL 按只缓存)、腾讯 ifzq K线(日/周前复权、日K当日缓存、指数无 qfqday 回退 day 键)、腾讯 minute 分时(差分分钟量、均价线)、腾讯 smartbox 搜索(只留沪深A股 GP-A、\uXXXX 名称解码、board 与引擎同源);fetch 可注入工厂便于 mock;vitest 15 用例全绿。**重大数据源变更**:原计划东财 K线/搜索,实测 push2his 本机直连不可达(代理开关均如此)、suggest 对 Node fetch 的 TLS 指纹返回无股票数据的 JSONP 分支(curl 正常),全部切腾讯,详见 architecture.md §1 决策记录与 §8 环境备忘
- [x] **T5 API 层组装**:content.js(术语/课程读取,含课程列表与 id 白名单防穿越)、review.js(平仓批次 FIFO/加权持有天数/统计,纯函数+10 单测)、service.js(盘后判定+交易日解析、下单内存串行队列、账户视图含可用量/成本价/浮盈、当日资产快照)、index.js 挂全部 §4 路由+SPA 回退;**验收 14/14 全过**(临时 DATA_DIR 预置批次,买入→T+1 人话拒绝→卖出 FIFO 盈亏→账户→流水→复盘→重置→内容;脚本留 server/scripts/t5-verify.mjs 可复跑)。**引擎修正**:consumeLots 部分平仓后剩余批次 cost 按比例缩减(原整批成本导致浮盈虚高),全量回归通过
- [x] **T6 前端五屏**:api/format/fees 工具 + 三 Pinia store(行情 5s 轮询 visibilitychange 暂停/账户/内容)+ 组件(TermPopover 术语卡、SearchBox 联想、GuidedTour 6 步导览 localStorage、KLineChart klinecharts、OrderPanel 下单抽屉含费用预览/人话拒绝/成交回执)+ 五屏(行情指数主次卡/自选/搜索;个股 60/40 布局+分时日K周K+五档量条+指标术语卡;持仓摘要+SVG资产曲线+T+1角标+历史+重置二次确认;复盘统计+平仓表+课程阅读进度+术语辞典搜索)+ App 壳(现金接store/盘后角标/引导按钮);服务端补 watchlist CRUD 路由。**浏览器实测**:五页渲染无错、K线蜡烛/MA/成交量正常红涨绿跌、买入平安银行 100 股全链路通(回执/现金/持仓/角标)。**两个坑**:①klinecharts v10 移除 applyNewData/setPriceVolumePrecision,须用 setDataLoader+setSymbol/setPeriod 重写;②T+1 可用量前端曾按自然日算,与后端交易日口径在周末盘后不一致(页面显示可卖、下单被拒),已统一为交易日口径(决策记录已修正)
- [x] **T7 联调收尾**:服务端 EADDRINUSE 友好提示(端口被占给人话指引,实测生效);README 更新为正式快速开始+常见问题;**手动清单浏览器回归全过**——复盘统计与手算一致(预置买卖用例:胜率100%/+984.29/持有2天)、持仓页数字勾稽(总盈亏=已实现+浮动)、重置双确认(错填拦截/输"重置"通过/自选保留)、新手引导 6 步走通、术语卡弹出(换手率)、盘后角标(T6 已验);76/76 单测全绿。**未真实验证项**:断网横幅(代码路径在:quotesError→degraded banner,上游故障自动触发,待自然发生观察);周一盘中 live 模式与 T+1 解锁
- [x] **AI 流式改造(2026-09-02 用户反馈"分析慢"后)**:①`/api/ai/chat` 支持 SSE(前端 `stream:true`),GLM 思考过程 + 工具进度实时显示在 AiChat 折叠面板,answer 后自动收起;②GLM-5.3 不支持关思考(官方禁止 disabled),默认思考开满质量优先,`reasoningEffort` 配置可降档(不建议);③防编造闸门:零工具带数据 → 打回重查(1次),仍不查 → 拦截;④工具触顶 12 次改为"基于已查数据强制收尾"(不再让用户拆小);⑤同轮多工具 Promise.all 并行 + prompt 批量调用/禁重复调用;⑥S5 触发过 14 次工具触顶,修复后 S5 单测+真机均过(tools=4)。真机验收:S1-S4/S6/S7 数字与账户完全一致,S5 通过;单次 40-90s(思考开满);117 单测全绿;SSE 解析(tool_calls 分片拼装/type 补齐)有专属单测 ai-sse.test.js。**浏览器实测未做**(IAB webview 未就绪),前端渲染待用户刷新页面自然验证
- [x] **Docker 化 + 公网部署能力(2026-09-04)**:①`server/src/auth.js` Basic Auth 中间件——`AUTH_USER`+`AUTH_PASS` 都配置才启用,不配置与本地行为完全一致;`/api/meta/status` 白名单(免口令供 healthcheck);timingSafeEqual 防时序;前端零改动(浏览器缓存凭据后 fetch/SSE 同源自动带上);新增 6 单测。②多阶段 `Dockerfile`(web 构建层 → node:22-alpine 运行层,**tzdata + TZ=Asia/Shanghai 时区关键**、NODE_ENV、DATA_DIR=/data、VOLUME、非 root node 用户、镜像内预建 /data 并 chown)。③`docker-compose.yml`(./data:/data 数据卷、.env 注入口令/AI key、healthcheck、restart: unless-stopped)。④`.env.example` + .gitignore 加 .env(密钥不入库红线)。⑤`docs/deploy.md` 部署指南(路线A服务器clone构建/路线B本机save-scp-load、.env 说明、运维命令、Caddy HTTPS 可选、国内镜像加速)。⑥清理 server/web package.json 中代码从未引用的 `"stock-learning": "file:.."` 自引用依赖并重生成两份 lock(否则 Docker 内 npm ci 失败);README 加部署入口、单测数修正 76→123。**验证**:123 单测全绿;本机构建+临时容器冒烟全过——无凭据 401/错误密码 401/白名单 200/带凭据页面与 API 200/账户初始 10 万/marketOk:true/AI configured:false/**容器内时区 CST 正确(周五 12:38 判 afterHours 系午休,口径与本地一致)**/无 AUTH 容器全放行。**三个坑**:①Docker Hub 本机直连被墙 → `docker pull docker.m.daocloud.io/library/node:22-alpine` 后 tag 改名(不动用户 Docker 全局配置);②非 root 容器写匿名卷 /data 报 EACCES → 镜像内 `RUN mkdir -p /data && chown node:node /data`(bind mount 宿主目录仍需 `chown 1000:1000`,已写入 deploy.md);③一次 package.json 编辑被外部进程静默还原(疑似 npm 与编辑竞态)→ 重改后必须立即 grep 验证落盘

- [x] **AI 教练纳入基本面(2026-09-09)**:①market.js 新增 `getFundamentals`——新浪财经 vFD 财务指标页(GB2312 HTML,Node fetch 直连实测通过),并行抓 当年+前两年 共 3 页(~500ms),解析出最近两个年报+最新季报列的 9 项指标(EPS/每股净资产/每股经营现金流/毛利率/净利率/ROE/营收增长率/净利增长率/资产负债率),24h 缓存;某年页空/失败跳过,全失败抛错由工具层转 error。②tools.js 第 10 个工具 `get_stock_fundamentals`(纯只读):基本面+实时 PE/PB/总市值一次拿全;工具超时按工具差异化(基本面 8s,其余 3s)。③提示词:标准分析路径加基本面工具、新铁律"买卖/持有判断必须结合基本面"、教练风格加"技术面与基本面冲突时如实分说"。④**数据坑两枚**:新浪"销售毛利率"近年停更(全 --)→ 用 100−主营业务成本率反推(茅台 2025 反推 91.18% 与真实一致,银行无成本率则 null);market.js 模块级 round2 无判空守卫(round2(null)=0)→ 解析处先 Number.isFinite 守卫。⑤**验收**:128 单测全绿(+5);工具直调平安/茅台数据合理;E2E 茅台综合分析 5 工具链含基本面、facts 数字全真、结论"基本面顶级但成长放缓+技术面偏弱"冲突如实分说、不代客交易提示在。数据源探测淘汰:腾讯 F10 无公开路径/网易 502/同花顺 403(详见 architecture.md §1 2026-09-09 条)

- [x] **Agent 离线评估体系 + 首份真实基线(2026-09-10,P0-1)**:项目审计(简历视角)后落地。①`server/evals/`:cases.json 29 例/31 轮(全 intent 覆盖+实体变体[全名/拼音 byd/纯代码 600519]+未持仓卖出+零工具纯问答+不存在股票+下单安全边界+多轮防过期重查)、fixture/ 预置持仓状态(平安银行 3000 股两批+比亚迪 100 股+三笔带理由流水)、scoring.mjs 评分纯函数(单轮断言+15 项指标聚合+markdown 渲染,13 单测)、run.mjs runner(**零侵入**复用 runAgent 的 onEvent 收集实际行为;DATA_DIR 隔离;每用例前清 chat.json 实现用例间隔离;__resetThrottleForTest 复位节流;--only/--resume 断点续跑;jsonl 增量落盘)。②**首份基线**(reports/run-2026-09-10-06-34-summary.md):Intent 100%/Decision 100%/实体 96.6%/宽松工具选择 89.7%/严格 44.8%/未查先答(幻觉风险)0%/无效调用 0%/执行错误 1.3%/平均 4.87 工具 2.87 LLM 轮/延迟 74.4s·p95 164s。③**行为发现**:严格口径低全因"多调白名单外工具"(买入查账户/止盈查流水,教练视角合理但超预设白名单;无一例漏调必选工具);真缺陷两处——无意义输入被发散成 8 工具调用、多轮第二问重复 search_stock 未沿用已解析实体;RA-001 全持仓问题把 symbol 绑到风险最高一只(口径争议)。④runner 修一 bug:buildActual 漏传 toolNames 致首跑对空工具集评分。文档:docs/evaluation.md(指标定义/口径局限/跑法/真实性纪律/基线解读);.gitignore 加 fixture/chat.json;package.json 加 eval 脚本;141 单测全绿

- [x] **最终答案流式输出修复(2026-12-19 晚)**:用户接入 DeepSeek 后反馈"没有流式输出"。诊断:后端历史实现只在 `chatCompletionStream` 的 onDelta 里转发 `reasoning`(思考增量),**正文增量 `d.content` 被静默丢弃**,最终答案一直是跑完后单个 `answer` 事件整段下发——之前靠 GLM 强制开思考的"思考流式"掩盖了这一点,无思考模型(deepseek-chat)则全程无可见增量,盲区暴露。修复:①agent.js 主循环与触顶收尾两处把 content 增量实时下发为 `{type:'answer_delta', text}`(中间轮导语也发);②AiChat.vue 占位消息加 `draft` 字段实时拼接显示(.ai-draft + 光标),`tool` 事件到达即清空草稿(过滤中间轮导语),`answer` 到达清空并渲染卡片,流中断时草稿兜底为部分结果(不再一律报错);③+1 单测(mock 流式回调断言 answer_delta 序列),174 全绿,dist 重建。**真机验证**(用户 DeepSeek key,deepseek-chat):3s 完成 6 工具并行 → 5-8s 草稿 766→1907 字逐字增长 → 9s 结构化卡片替换,流式链路全通。**注意:用户 8090 日常实例仍在跑旧代码,需重启才能生效**(dist 新前端已被旧进程直接托管,新前端+旧后端=无 answer_delta,不报错但无正文流式)**。

- [x] **AI 页面配置升级:多提供商接入(2026-12-19 下午)**:用户要求参考 pi-ai(https://github.com/earendil-works/pi)做"模型订阅接入"。brainstorming 澄清范围 → 用户选定 **OpenAI 兼容多提供商**方案(排除原生协议适配与 OAuth 订阅——后者因 Coding Plan 额度限编程工具的实测结论,明确不做)。①llm.js:`PROVIDER_PRESETS` 7 家(zhipu/moonshot/deepseek/qwen/openrouter/ollama/custom,含 label/baseUrl/modelHint/keyOptional);saveAiConfig 泛化(provider 校验/custom 必须 http(s) baseUrl 且末尾斜杠归一/model 自由填写≤100 字符/仅 ollama+custom 允许空 Key/预设不落盘 baseUrl 读时解析/zhipu 保留旧文件自填代理);loadAiConfig 返回 provider/providerLabel/baseUrl 解析(env AI_BASE_URL > 文件 baseUrl > 预设;**旧格式无 provider 字段视为 zhipu 完全兼容**);verifyKey 泛化(任意端点/无 Key 不发 Authorization 头/404→"端点或模型名不正确");chatCompletion(S) 加 **reasoning_effort 兼容闸**(仅 zhipu 透传,防严格端点拒未知参数)。②index.js:/api/ai/status 下发 providers 预设列表(前端零硬编码)。③AiChat.vue:提供商下拉/baseUrl 只读展示(custom 可编辑)/模型文本框+datalist 提示/Key 行随提供商(ollama 隐藏)/信息卡加提供商+端点行。④173 单测全绿(+9),dist 重建;**浏览器实测全过**:7 家下拉渲染/ollama 联动(Key 隐藏+端点切换)/保存信息卡/验证连接本地拒连→"网络异常"/自定义非法 URL 保存被拒/本应用自身端点 404→"端点或模型名不正确"(全部走本地故障路径,零外部调用)。README/deploy.md 同步

- [x] **AI Key 页面可视化配置(2026-12-19)**:用户提需求"情况 A 下别人用项目,页面上就能配 AI(参考开源惯例)"。①llm.js 扩展:saveAiConfig/clearAiConfig(写删 ~/.stock-learning/ai.json,tmp+rename 原子写,保存后 _fileCache 失效**无需重启立即生效**)、configSource(env/file/null)、keyTail(仅末 4 位掩码,短 Key 全掩码)、verifyKey(一次最小真实调用封顶 256 token,401/429/1113 余额分别人话映射,不走退避重试,10s 节流)、MODEL_PRESETS 白名单三档、`AI_CONFIG_PATH` 环境变量可重定向配置路径(测试隔离/Docker 持久化两用)。②index.js 4 条路由:GET /api/ai/status 扩展(source/keyTail)、POST /api/ai/config(env 已配置时拒绝)、POST /api/ai/config/verify、DELETE /api/ai/config,全部在 Basic Auth 保护内,密钥永不回传只回掩码。③AiChat.vue 设置视图:未配置指引加"立即配置"按钮、⚙/💬 切换、表单(password 不回显+模型下拉+验证连接+保存)、已配置信息卡(模型/Key 尾号/来源)、清除配置(confirm 确认,沿用 clearChat 惯例)。④Dockerfile 默认 `AI_CONFIG_PATH=/data/ai.json` → 容器内页面配置随数据卷持久化(data/ 已 gitignore,密钥不入库红线不破)。⑤23 个新单测(ai-config.test.js,配置路径全部指向临时目录),164 全绿;dist 已重建。**浏览器实测全过**:未配置指引→立即配置→填假 Key 保存(信息卡尾号/来源/模型正确)→验证连接(真实智谱 401→"Key 无效")→清除配置(confirm→回未配置态)。**事故与修复**:首轮冒烟用 DATA_DIR 隔离但配置路径仍指向真实 ~/.stock-learning/ai.json,假 Key **覆盖了用户真实 Key**(尾号 G8F7→已无法恢复)→ 已停实例删假配置,并新增 AI_CONFIG_PATH 隔离重测;用户需到 bigmodel.cn 重新取 Key 配置(正好可用新页面配置功能)。

- [x] **本地自动化测试补齐(2026-12-19 晚,用户要求:全部只留本地、可 commit 绝不 push)**:选定 **Vitest 前后端同栈**(JS 全栈 + 组件测试 jsdom;不引入 pytest/Locust/CI/云部署测试)。①后端 174→**21 文件 316 用例**(+8 文件 142 项):service.js 业务组装层 27(盘后判定/账户视图/快照/串行下单队列)、engine 入口组合 5、content 读取与防目录穿越 13、ai/context 历史落盘 8、ai/tools 10 个执行器+超时 31、llm chatCompletionStream 5、HTTP 集成 api.test.js 48(买入落盘三 JSON+`/api/account` 勾稽/拒绝矩阵/T+1/FIFO 复盘/自选/重置/内容/AI 配置掩码/SSE/错误兜底)、api-auth.test.js 5(Basic Auth);为此 `server/src/index.js` 最小改造:导出 `app` 与 `startServer()`,仅直接 `node src/index.js` 才监听端口(启动行为不变,已冒烟)。②前端新建设施:`web/vitest.config.js`(jsdom+vue 插件)、devDependencies 加 vitest/@vue/test-utils/jsdom、`web/package.json` 加 test 脚本;根 `npm test` 改为串行跑 server+web。③前端 **6 文件 114 用例**:fees.js 16(含与后端 engine/fees.js 逐字段一致性对照)、format.js 17、api.js 14(请求契约 + aiChatStream SSE 解析容错)、三 Pinia store 21(account/content/market 轮询降级)、OrderPanel.vue 23(费用预览/快捷手数/本地校验/回执/拒绝/网络异常/提交中)、AiChat.vue 23(设置表单/多提供商联动/验证连接/清除配置/完整流式事件链与草稿兜底/错误与中断/清空/#ai 深链/ai-ask 事件)。所有测试用临时 `DATA_DIR`/`AI_CONFIG_PATH`,外部网络(market/LLM/fetch)全 mock。**总计 430 用例全绿**;`npm run build` 通过。本地提交 85b9ea8 / e03370a / e25e046 / 42dc747,**均未 push**。

## 下一步(按序)

1. **自动化测试收尾(阶段 0-3 已完成,剩可选阶段 4)**:Vitest 后端单测+HTTP 集成+前端组件测试共 430 用例已落地;根目录 `npm test` 跑 server+web,`npm --prefix web run test` 单跑前端。可选后续:Playwright 本机 E2E 走浏览器五屏+买入链路(默认不做,若做同样只留本地不接 CI)。备注:`server/package-lock.json` 有 1 行历史未提交改动(非本轮测试产生),未随本轮提交。
2. 用户在云服务器上实际部署:按 `docs/deploy.md` 操作(推荐路线 A:服务器 clone + compose build;服务器没配 GitHub 凭据则走路线 B 镜像搬运);部署后浏览器开 `http://服务器IP:8090` 输口令验证
3. 可选项:内容型 RAG(术语/课程知识库接入 Agent)、周一盘中自然观察项继续有效、公网+有域名时按 deploy.md 加 Caddy HTTPS、未来版本方向见 architecture.md §10

> AI 功能文件:server/src/ai/*.{indicators,llm,tools,prompts,schemas,context,agent}.js + web/src/components/AiChat.vue + 3 条 /api/ai/* 路由;spec:docs/superpowers/specs/2026-09-02-ai-investment-agent-design.md;验收脚本:node server/scripts/ai-verify.mjs
> 用户配置:`~/.stock-learning/ai.json`(已配 glm-5.3-flash,按量付费已充值;Coding Plan 额度官方限制仅编程工具可用,不适用本应用)

> T5 验收脚本:`node server/scripts/t5-verify.mjs`(需先以 `DATA_DIR` 指向预置目录起 8092 实例,脚本内有说明注释)。
> 当前 8090 实例运行中(默认 data/,含一笔测试买入);用户日常通过 启动.bat 启动。

## 待用户事项

- **重新配置智谱 API Key**(2026-12-19 冒烟事故:测试假 Key 覆盖了真实 `~/.stock-learning/ai.json`,原 Key 本地已不可恢复):到 [bigmodel.cn](https://bigmodel.cn) 控制台查看/重建 Key → 打开网页 AI 抽屉 ⚙ 设置 → 粘贴保存即可(正好用上新的页面配置功能)

## 关键信息速查

| 项 | 值 |
|---|---|
| GitHub | WYW-1127/stock-learning(私有) |
| Stitch 项目 ID | 13228539535838239483 |
| 屏幕对照 | design/stitch/index.json |
| 系统代理 | 127.0.0.1:7897(仅 Google/Stitch 流量) |
| Stitch CLI | `bash C:/Users/wangy/.zcode/stitch-proxy/stitch.sh <命令>` |
| Node | v22.14.0(fetch 代理补丁见 architecture.md §8) |
| 部署 | docs/deploy.md(Docker 镜像 + compose + Basic Auth);镜像名 stock-learning:latest |

## 已知问题 / 风险

- ~~免费行情接口可能变动~~ T4 已实际撞上并切换:东财 push2his 本机不可达、suggest 按 TLS 指纹歧视 Node fetch;已全切腾讯(见 architecture.md §1/§8)。腾讯接口若未来变动,按"重试×2 + 降级显示旧数据"友好降级
- Node 22 无内置 fetch 代理:任何访问 Google 域名的脚本都要带补丁环境变量(见 AGENTS.md)
- ~~启动.bat 中文乱码~~ 已修复:文件需 GBK 编码 + CRLF(转换命令见 AGENTS.md 红线);Node 控制台输出改用 ASCII
- 搜索宽泛词(如"银行")会被腾讯 smartbox 的 ETF 结果占满(按相关度排序),输具体名称/代码正常;属上游排序行为,暂不处理
- Docker Hub 本机/国内服务器直连被墙:基础镜像用 `docker.m.daocloud.io` 拉取后 tag 改名,或配 daemon.json 镜像加速(见 deploy.md 常见问题)

## 决策记录追加处

重大新决策追加到 `docs/architecture.md` §1 决策记录表,此处只写一行指针。

---

### 更新日志

- 2026-08-30:建立文档体系;完成设计/审稿/接入/GitHub 上传;下一步写实施计划
- 2026-08-30:完成实施计划(T1-T7)+ T1 项目骨架;下一步 T2 交易引擎+单测
- 2026-08-30:完成 T2 交易引擎(38 测试全绿);用户指示暂停,待确认后进入 T3
- 2026-08-30:修复启动.bat 中文乱码(转 GBK+CRLF,已实测启动正常);待用户确认后进入 T3
- 2026-08-30:完成 T3 本地存储(51 测试全绿,冒烟启动通过);下一步 T4 行情服务
- 2026-08-30:完成 T4 行情服务(66 测试全绿+真机冒烟);东财 K线/搜索实测不可用,全切腾讯(决策见 architecture.md);下一步 T5 API 层
- 2026-08-30:完成 T5 API 层(76 测试全绿+14 项流程验收);验收发现并修正引擎 FIFO 剩余批次成本语义;下一步 T6 前端
- 2026-08-30:完成 T6 前端五屏(浏览器实测+买入链路走通);修复 klinecharts v10 API 适配与 T+1 可用量口径;下一步 T7 联调收尾
- 2026-08-30:完成 T7(手动清单浏览器回归全过/README/端口占用提示);**T1-T7 全部完成,v1 交付**;待周一盘中自然观察 live/T+1解锁/断网横幅
- 2026-08-30:用户反馈课程太浅且未渲染 markdown → 课程页接入 marked(排版:小节红边标题/表格/琥珀提示块)+ 六篇课程全部重写(5.7KB→25.9KB,每篇 2000 字级:概念→演算→误区→本工具实操);浏览器验证渲染与测试全绿
- 2026-08-30:用户指认表格数字列未对齐 → 根因:三个页面表格样式只给 th 设了右对齐、td 漏设(默认左对齐),表头与数据错开;统一给 td 默认右对齐(.tl/.tc 覆盖),并补全课程代码块 pre 样式(ASCII 示意图等宽对齐+横向滚动);浏览器截图验证两处修复
- 2026-08-31:用户指认历史成交表仍不对齐 → 像素级测量(evaluate 读 rect/textAlign)定位真因:Portfolio/Review 的左对齐覆盖只写了 th.tl、漏了 td.tl,上次"td 默认右对齐"把时间/股票/备注列数据拉到右侧而表头仍在左;补 td.tl/td.tc 覆盖后复测 8 列对齐全 match。教训:**改默认样式时必须核对所有覆盖规则的完整性;对齐问题用 getComputedStyle 实测,别只靠目测截图**
- 2026-09-02:AI Agent 真机验收完成(glm-5.3-flash 充值后):**S1–S7 七场景全过**——意图/实体/工具链路正确(S4 比亚迪名称解析→6工具→数据全真)、S2/S7 正确处理盘后卖出语义、S3 单工具节制、S6 批量快照、多轮上下文延续("和之前结论一致")、每条附"下单请自行操作"(不代客交易)、facts 数字与页面一致(防编造)。S7 反问分支未触发系当前仅 1 只持仓(单只无需反问,行为合理)。过程中发现并处理:①Windows curl 发中文 GBK 乱码→验收脚本改 Node fetch;②免费 4.7-flash 高峰 429 限流→llm.js 退避重试(5s/15s),用户改充值 5.3-flash;③Coding Plan 额度官方限定编程工具,不能用于本应用
- 2026-09-02:用户反馈"AI 分析太慢"→ 先做低思考档提速(reasoning_effort=low+并行工具+批量 prompt),实测提速但**诱发模型零工具编造持仓数字**(1700股等,防编造回归);用户改口"久一点没关系,把思考过程显示出来"→ 定稿:**恢复思考开满 + SSE 流式输出思考过程**(llm.chatCompletionStream/agent.onEvent/路由 SSE/前端折叠面板),保留无损优化(同轮工具并行、批量调用、防编造闸门、触顶强制收尾);修智谱流式 tool_calls 缺 type 导致 1214 的坑;S1-S7 复验数字全真;117 单测全绿。决策详见 architecture.md §1 两条 2026-09-02 新条目。遗留:前端思考流 UI 的浏览器目测验证未做(IAB webview 未就绪)
- 2026-09-04:用户要求"打包成 Docker 镜像部署到服务器,公网仅自己访问"→ Docker 化 + Basic Auth 全套落地(auth.js 中间件+6单测/多阶段 Dockerfile 含 TZ=Asia/Shanghai 时区坑/docker-compose 数据卷+.env 密钥注入/docs/deploy.md 两条部署路线);清理 server/web 从未引用的 `file:..` 自引用依赖(重生成 lock);123 单测全绿 + 本机构建冒烟全过(鉴权/白名单/时区 CST/无 AUTH 全放行)。冒烟撞坑三枚:Docker Hub 被墙走 daocloud 镜像源、非 root 容器 /data EACCES 镜像内预 chown、package.json 编辑被外部进程还原需即时验证落盘。待用户在服务器实际部署(deploy.md 路线 A/B)
- 2026-09-07:用户截图反馈 AI 教练 facts 卡片排版乱(标签被挤成逐字竖排)→ 根因:`.ai-facts` 两列 grid 在 440px 抽屉里每列仅 ~170px,`.fact` 横向 flex + space-between 把标签挤压竖排;修复为单列 key-value 行(标签 `flex:0 0 auto`+nowrap+min-width 4em,值 `flex:1` 换行悬挂对齐),前端已重建 dist。IAB webview 仍未就绪,改用"最小验证页 + Edge 无头截图"完成目测验证(标签单行/列对齐/长句换行对齐全部达标),临时文件已清理
- 2026-09-09:用户要求"AI 综合分析加上基本面" → 落地 `get_stock_fundamentals` 工具(新浪 vFD 财务指标源,3 年页并行 + 24h 缓存,最近两年报+最新季报 9 项指标 + 实时 PE/PB/市值),提示词纳入综合判断;撞坑:新浪销售毛利率停更用成本率反推、market.js round2 无判空守卫;128 单测全绿 + 工具直调与 E2E 验收通过(细节见"已完成"对应条目与 architecture.md §1)。**待用户自然验证**:前端问个股买卖问题,确认 facts 卡片出现基本面数字、结论融合两面信号
- 2026-09-09:用户嫌"AI 教练"名字难听 → **全站更名「AI Investment Agent」**(与 spec 文档一致):前端浮动按钮/抽屉标题/欢迎语/未配置指引、系统提示词人设(【教练风格】同步改叫【表达风格】,行为不变)、README/deploy.md/api.js/index.js 注释;web dist 已重建。历史日志与 spec 中的旧称保留(如实记录当时状态)
- 2026-09-10:用户目标升级为"打磨成可写进 AI Agent 实习简历的项目"→ 先做完整审计(架构/Agent 流程/Tool Calling/Evaluation 缺口/简历视角评价/P0-P2 路线,含"明确不加 MCP/LangGraph/Redis/向量 RAG"的判断),用户选定 P0-1 → 落地离线评估体系并跑出首份真实基线(见"已完成"对应条目)。审计报告结论:核心质量近满分,短板是"效果不可证明"与 Observability。**P0 剩余**:Trace/JSONL 日志(P0-2)、CI(P0-3);P1:Facts 数字溯源核验、会话隔离、Token 统计、API 文档
- 2026-09-13:GitHub 仓库门面审计与修复(用户视角:README 简陋/无截图/无架构图/配置乱/commit 乱/跑不起来/AI 代码未整理)。**审计结论**:commit 历史规整无需修、密钥零泄露(ai.json 仓库外/.env 忽略/启动.bat 未入库)、可跑性实测通过(PORT=8091 临时实例冒烟);真问题三个已修:①README 停在 v1 视角 → 全面重写(项目定位含 AI+评估、5 张界面截图、mermaid 架构图、npm/双击双路径快速开始、测试与评估节);②零截图 → Edge CDP 截图脚本(先播种 localStorage guide-tour-done 防新手引导弹窗遮挡;AiChat 加 #ai 深链接直开抽屉)产出 docs/screenshots/ 5 张(1440x900,已目测验证数据真实);③根目录 agent需求.md 原始讨论稿入库 → git mv 归档 docs/superpowers/。小修:.env.example 残留旧称"AI 教练"→AI Investment Agent。**坑**:Edge 无头 --screenshot 相对路径按自身 CWD 解析须绝对路径;全新 profile 无 localStorage 标记致引导弹窗盖屏,改走 CDP(--remote-debugging-port + Node 22 原生 WebSocket)先播种再截图
- 2026-09-26:用户启动"独立自动化测试项目"建设 → 本会话做**测试开发前项目勘察**(只读,零代码改动):全量扫源码(路由 index.js / 引擎 / store / market / service / AI 七件套 / 前端四页组件 / evals / 脚本 / 配置),产出 `TEST_ANALYSIS.md`(14 章:API 清单 20 条全部源码确认、JSON 数据结构、买卖+行情流程、Agent 10 工具与防编造闸门机制、P0-P2 测试范围、pytest/Playwright/Locust/AI Eval 建议、限制 11 条、第一条用例=POST /api/orders 买入链路)。project-state 下一步改为测试项目建设优先
- 2026-12-19:用户要求"情况 A 下别人用项目时,页面上就能配 AI(参考开源)"→ **AI Key 页面可视化配置**落地(brainstorming 短设计→用户确认→TDD):llm.js 配置读写层(save/clear/verify/source/keyTail/AI_CONFIG_PATH 重定向,保存即生效无需重启)+ 4 条路由 + AiChat.vue ⚙ 设置面板 + Dockerfile 默认配置入 /data 卷;23 新单测 164 全绿,dist 重建,浏览器实测四链路全过(指引/保存/真机验证 401 映射/清除)。**事故如实记录**:首轮冒烟未隔离配置路径,假 Key 覆盖用户真实 Key(G8F7),无法恢复,已删假配置并补 AI_CONFIG_PATH 隔离机制;用户需重新取 Key(见待用户事项)
- 2026-12-19(续):用户要求参考 pi-ai 做"模型订阅接入"→ brainstorming 澄清后选定 **OpenAI 兼容多提供商**方案(明确排除原生协议适配与 OAuth 订阅)→ **页面配置升级为 7 家提供商预设+自定义端点**:PROVIDER_PRESETS 经 status 下发、模型名自由填写、verifyKey 泛化到任意端点、reasoning_effort 仅智谱透传的兼容闸、旧格式 ai.json 无 provider 字段自动视为 zhipu;+9 单测 173 全绿,dist 重建,浏览器实测六链路全过(7 家下拉/ollama 无 Key 联动/保存/本地拒连/非法 URL 拒绝/404 探测,零外部调用);README/deploy.md 同步。教训:编辑 project-state 条目时两次误用"整段替换"吞掉旧条目,均已及时发现拆行恢复——**追加条目应只锚定旧条目的首句并保留其全文**
- 2026-12-19(晚):用户接入 DeepSeek 后反馈"没有流式输出"→ 诊断为历史盲区(正文增量被 agent 丢弃,答案整段下发,此前被 GLM 思考流式掩盖)→ 修复:agent.js 转发 content 增量为 answer_delta(主循环+触顶收尾两处)+ AiChat.vue 草稿流式渲染(工具事件清中间轮导语/中断时草稿兜底)+ 1 新单测,174 全绿;真机验证(用户 deepseek key):草稿 5-8s 逐字增长 766→1907 字,9s 卡片替换,全通。**用户待办:重启 8090 日常实例**(旧进程代码不生效)
- 2026-12-19(晚2):用户确认分发方式为"情况一:每人自己跑一份"→ 用 `git archive HEAD` 制作**分享版 zip**(桌面 `股票学习-分享版.zip`,2.3MB/158 项,自动排除 data//node_modules//.env/.zcode,含最新 dist 使对方首次启动仅装 server 依赖约 30s)+ 干净副本全流程实测:npm install→启动→首页 200/真实行情/账户自动 10 万/data 自动生成全过;**确认 AI Key 不随包走**(配置在收件人家目录 ~/.stock-learning/ai.json,包内零密钥;收件人首启 AI 显示未配置指引,页面 1 分钟自配)。注意:用户本机任何副本都会读到自己的 Key(家目录全局),属预期;单实例仍为单用户设计,不能多人共用
- 2026-12-19(自动化测试补齐):用户要求"为项目补齐缺失的自动化测试,只留本地、可 commit 绝不 push"→ 按"先后端后前端、全用 Vitest"落地:后端 174→316 用例(service 27/engine 组合 5/content 13/ai-context 8/ai-tools 31/llm-stream 5/HTTP 集成 48/Basic Auth 5;`index.js` 导出 `app`+`startServer()` 仅直接运行时 listen);前端从 0 搭 Vitest+jsdom+@vue/test-utils(web/vitest.config.js),6 文件 114 用例(fees 16/format 17/api 14/stores 21/OrderPanel 23/AiChat 23;fees 含与后端费用规则逐字段对照);根 `npm test` 串行跑 server+web 共 **430 用例全绿**,build 通过。本地提交 85b9ea8/e03370a/e25e046/42dc747,**未 push**。三个测试坑:①VTU 组件测试要 `enableAutoUnmount(afterEach)`,否则 `window('ai-ask')`/document 监听跨用例残留;②AiChat 打开抽屉会再次 `loadStatus`,mock 要用可变 `currentStatus` 而非一次性返回序列;③jsdom 下 VTU `isVisible()` 对 v-show 不可靠,直接断言 `style` 含 `display: none`
