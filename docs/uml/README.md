# UML 2.x 建模（课程报告第 5 章 / 16.5）

本目录是《软件工程》课程大作业要求的 **UML 2.x 三件套**，全部用 PlantUML 源码维护，
可随时改图、重新渲染，避免截图无法修改的问题。

| 文件 | 图类型 | 建议放报告位置 | 说明 |
|---|---|---|---|
| `use-case.puml` | 用例图 | 第 5 章 5.1 | 参与者、系统边界、include/extend 关系 |
| `class-diagram.puml` | 核心业务类图 | 第 5 章 5.2 / 第 7 章 | 服务层、交易引擎、持久化、数据实体 |
| `class-agent.puml` | 智能体类图 | 第 16.3 / 16.5 | Agent 编排、LLM、工具注册、上下文、回复校验 |
| `sequence-buy.puml` | 顺序图 | 第 5 章 5.3 / 第 9 章 | 买入主链路：前端→API→引擎→原子写 |
| `sequence-agent.puml` | 顺序图 | 第 5 章 5.4 / 第 16.5 | Agent 感知-决策-执行-反馈闭环（SSE） |
| `sequence-market.puml` | 顺序图 | 第 5 章（可选） | 行情轮询、缓存与降级 |

> 纲要只要求“用例图、类图、顺序图缺一不可”。这里给了 1 张用例图 + 2 张类图 + 3 张顺序图：
> 类图拆成“核心业务”和“Agent”两张，避免 25 个类挤在一起，答辩时也更好讲。
>
> 渲染产物在 `out/`，文件名与源文件同名（`use-case` / `class-diagram` / `class-agent` / `sequence-*`）；
> 打开 `preview.html` 可在浏览器里一次看完全部图（也方便给老师演示）。

## 怎么渲染

### 方式一：VS Code 插件（推荐日常改图）

1. 安装扩展 **PlantUML**（jebbs.plantuml）；
2. 打开任意 `.puml` 文件，按 `Alt + D` 预览；
3. 右键 → `Export Current Diagram` 导出 PNG/SVG。

### 方式二：命令行（本目录已提供脚本）

```powershell
# 需要本机有 Java（本机已装 Java 25）
powershell -ExecutionPolicy Bypass -File docs/uml/render.ps1
```

脚本会把 `plantuml.jar` 下载到系统临时目录（不入库），
并在 `docs/uml/out/` 生成同名 `.svg` 与 `.png`（150 DPI）。

手动渲染单张：

```bash
java -jar plantuml.jar -charset UTF-8 -tsvg docs/uml/use-case.puml
```

### 方式三：在线

把 `.puml` 内容粘贴到 <https://www.plantuml.com/plantuml/uml/> 即可预览/导出。
（涉及未公开内容时建议用本地方式。）

## 写进报告的格式建议

- 图题统一编号：`图 5-1 系统用例图`、`图 5-2 核心业务类图`、`图 5-3 买入下单顺序图`、`图 5-4 Agent 分析顺序图`（Agent 类图可放第 16 章）；
- 每张图配 1 段文字说明，按“参与者/前置条件/主流程/异常分支”四段写；
- 类图只画**核心类**（核心业务约 17 个、Agent 约 12 个），不要把每个 Vue 组件都塞进去；
- 顺序图的消息名要与真实接口一致（`POST /api/orders`、`POST /api/ai/chat`），答辩时可直接对着代码讲；
- 如果后续把存储从 JSON 换成 SQLite，只需把类图中 `Store` 的注释改为 `SQLite`，并在第 6 章补表结构，图本身不用重画。

## 与代码的对应关系

- 用例图：`server/src/index.js` 路由 + `web/src/views/*`；
- 核心业务类图：`server/src/{store,service,market,review,content}.js`、`server/src/engine/*`；
- Agent 类图：`server/src/ai/{agent,llm,tools,context,indicators}.js`；
- 买入顺序图：`web/src/components/OrderPanel.vue` → `server/src/index.js` → `service.placeOrder` → `engine/index.js` → `store.js`；
- Agent 顺序图：`web/src/components/AiChat.vue` → `/api/ai/chat` → `ai/agent.js` → `ai/llm.js` / `ai/tools.js` / `ai/context.js`；
- 行情顺序图：`web/src/stores/market.js` → `/api/market/quotes` → `market.js`。

## 注意

- 类图/用例图使用了 `!pragma layout smetana`（PlantUML 内置布局），**不需要安装 Graphviz**；
- 顺序图不需要 Graphviz；
- 修改代码接口后，记得同步本目录并在报告里更新图号；
- `out/` 下是渲染产物，可随报告一起提交；`plantuml.jar` 不提交（脚本自动下载到临时目录）。
