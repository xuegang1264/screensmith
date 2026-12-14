# 画布智能体服务

基于 Python、FastAPI、LangGraph 和 Pydantic。当前支持根据用户需求与组件清单生成新增组件方案，校验失败时自动修正，默认最多修正两次。页面生成服务只返回方案；画布编辑通过原生工具调用，交由浏览器校验执行并反馈结果。

## 本地运行

需要 Python 3.10+，推荐使用 uv。以下命令均在 `agent/` 目录执行：

```sh
uv sync
cp .env.example .env
# 编辑 .env，填写模型地址、名称和密钥
uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

也可以使用 `python -m venv .venv` 创建环境，然后执行 `.venv/bin/pip install -e .` 安装运行依赖。开发测试依赖推荐通过 `uv sync` 安装。

- 接口文档：<http://127.0.0.1:8000/docs>
- 健康检查：`GET /health`，返回服务状态与模型是否已配置；不会测试模型连通性。
- 页面生成：`POST /api/agent/generate`
- 测试：`uv run pytest`

模型适配器支持 Chat Completions 和 Responses 流式协议。`MODEL_BASE_URL` 不包含 `/chat/completions` 或 `/responses`。`MODEL_PROTOCOL=auto` 为默认值：地址路径包含独立的 `codex` 段时使用 Responses，其余使用 Chat Completions；也可显式设为 `responses` 或 `chat-completions`。

Responses 请求使用 `stream: true`、`store: false`，系统提示转换为 `instructions`，后端解析 SSE 并在收到 `response.completed` 后返回完整文本。前端仍使用原来的普通 JSON 接口，不逐字展示。流中错误、响应不完整或连接提前结束均作为失败处理。Chat Completions 支持 `choices[0].message.content` 文本和 `tool_calls`；Responses 支持 function_call/function_call_output，并在多轮调用中保留原始输出项。

当前通过提示词约束页面 JSON 并在服务端校验，不依赖供应商原生结构化输出。模型密钥仅保存在后端 `.env`，不要提交。

## 请求与响应

```sh
curl http://127.0.0.1:8000/api/agent/generate \
  -H 'Content-Type: application/json' \
  -d '{
    "prompt": "生成销售页面标题",
    "page_id": "page-1",
    "revision": 0,
    "canvas_context": {},
    "components": [{
      "type": "text",
      "description": "基础文本",
      "settings_schema": {
        "type": "object",
        "properties": {"text": {"type": "string"}},
        "required": ["text"],
        "additionalProperties": false
      }
    }]
  }'
```

响应结构示例（内容由实际模型决定）：

```json
{
  "request_id": "服务端生成的请求 ID",
  "page_id": "page-1",
  "revision": 0,
  "plan": {
    "schema_version": "1",
    "summary": "添加销售标题",
    "operations": [{
      "action": "add",
      "ref": "title",
      "component_type": "text",
      "layout": {"x": 3, "y": 3, "w": 30, "h": 8},
      "settings": {"text": "销售概览"}
    }]
  }
}
```

`components` 应由前端现有组件目录及属性白名单转换得到；`settings_schema` 使用 JSON Schema 2020-12，暂不支持 `$ref` 等引用，属性定义需内联。省略时仅校验 settings 为 JSON 对象，实际接入应提供严格 schema。坐标沿用前端 60×100 逻辑单位，模块数组顺序表示生成顺序。返回的页面和版本字段用于前端识别过期结果，后端不保存或核验页面版本。

前端尚未接入此协议。后续需实现适配器，将 `component_type`、`settings` 转换为现有组件工厂及 store action，在应用前再次校验页面版本，并通过事务支持整次撤销。`ref` 仅为方案内标识，真实组件 ID 由前端生成。

## 目录与执行流程

- `app/main.py`：应用生命周期、CORS、健康检查与生成接口。
- `app/config.py`：环境变量配置。
- `app/schemas.py`：请求、页面方案和响应协议。
- `app/model.py`：异步模型服务适配器。
- `app/graph.py`：`prepare → generate → validate`，失败进入 `repair → generate`，超限返回错误。
- `app/editor_protocol.py`：编辑请求、工具调用、执行回执等协议模型与请求体边界。
- `app/editor_catalog.py`：工具目录、写操作校验和删除成员解析。
- `app/editor_graph.py`：编辑任务的 LangGraph 节点与路由。
- `app/editor_service.py`：单进程会话/参考任务生命周期与后台过期回收。
- `app/editor_tools.py`：兼容门面，保留既有导入路径。
- `app/schema_validation.py`：按 schema 缓存的 JSON Schema 校验器。
- `tests/`：使用替身模型验证接口、修正上限与方案约束，无须密钥。

缺少模型配置返回 503，模型调用失败返回 502，请求或生成方案无效返回 422。服务使用短期内存检查点支持工具执行中断/恢复，提供 SSE 流式输出，但无持久化会话和鉴权；默认仅监听本机。公开部署前应补充鉴权与限流。CORS 默认只允许本地 Vite 地址，可通过 `CORS_ORIGINS` JSON 数组调整。


## 前端对话入口

编辑器左侧菜单底部的「AI 助手」通过下述 `/edit` 工具接口处理问答与已有组件编辑。原有 `POST /api/agent/chat` 仍保留，供只需要文本对话的调用方使用。最近消息由前端随请求传递。

本地联调时先启动本服务（8000 端口），再在 `web/` 执行 `yarn dev`。Vite 将 `/api/agent` 代理到 `http://127.0.0.1:8000`，模型密钥始终由后端读取。修改 Vite 配置后需重启开发服务器。生产部署时需另行配置同路径反向代理；Vite 开发代理不会进入构建产物。


## 模型连接诊断

```sh
uv run python -m app.check_model
# 临时指定协议和模型，不修改 .env
uv run python -m app.check_model --protocol responses --model gpt-6.1-sol
```

诊断复用真实模型适配器，查询模型列表并测试一次对话。成功会输出「模型调用成功」；失败时显示分类错误和可用的上游 HTTP 响应。修改 `.env` 后需重启后端服务。


## 画布工具调用

前端每轮发送当前画布快照、选中 ID、组件能力及历史消息；本地图片 data URL 内容在上传上下文时省略，避免占满模型上下文。后端只操作快照，实际修改必须由浏览器执行。

| 工具 | 执行位置 | 能力 |
| --- | --- | --- |
| `get_canvas_context` | 后端 | 读取本轮画布快照和选中组件 |
| `get_component_capabilities` | 后端 | 查询各组件样式/内容的 JSON Schema |
| `ask_user` | 用户回答、后端恢复 | 目标、范围或必要参数不明确时提出具体问题，可附选项 |
| `add_component` | 前端 | 按目录新增元素、组合模板或交互容器 |
| `delete_component` | 前端 | 删除真实组件或整组成员，每批可一次撤销 |
| `update_component_style` | 前端 | 修改背景、文字、边框及已声明的组件外观 |
| `update_component_settings` | 前端 | 修改文本、指标、图表及控件配置 |
| `update_component_layout` | 前端 | 调整逻辑位置、尺寸、旋转，尊重锁定及边界 |

修改工具统一接收 `{"targets":[{"id":"组件实例 ID","patch":{"属性":"值"}}]}`。基础背景颜色字段为 `fill`，自定义组件为 `backgroundColor`；模型先查询能力，前端再次使用实际白名单校验。

1. `POST /api/agent/edit`：提交 `messages`、`canvas_context`、`capabilities`、`context_token`。普通问答返回 `status=completed`。需要编辑时返回 `status=awaiting_tools`、`session_id` 及 `tool_calls`。
2. LangGraph 的 execute 节点使用 interrupt 暂停，并生成 `batch_id`。浏览器比较上下文指纹，逐目标校验整个 patch；无效目标跳过，有效目标在同步事务内应用，每批可单独撤销。运行异常仅回滚当前批次。
3. `POST /api/agent/edit/{session_id}/resume`：提交 `batch_id`、最新 `canvas_context` 和 `results`。结果包含 `tool_call_id`、`tool_name`、`ok`、`message`、`changed_ids` 及逐目标 `items`（`target_index/target_id/fields/ok/changed/retryable/code/message`）。后端核对批次和逐项结果后恢复执行。

执行图为 `prepare → analyze_images → plan_page → think → tools → execute（中断/恢复）→ handle_errors → verify_execution → think/summarize`（无图片跳过视觉与自动规划调用）。错误节点保留有效结果，最多修复两次，只允许失败目标且禁止重复成功字段；上下文过期、锁定、运行异常等直接跳过。旧客户端未提供逐项结果和最新快照时不自动修复。SSE 的 `notice` 事件提供修复/跳过进度，前端同时展示具体组件字段错误。普通编辑最多八轮工具选择，整屏计划最多二十四轮、十二个执行批次（含最多两次写入修复）；每轮最多二十个工具调用，浏览器单批最多一百个组件操作。网络等待期间不持有画布事务。

普通局部编辑收到成功的逐项结果和新画布后，也会从 `handle_errors` 返回 `think`，核对本轮原始要求并继续尚未执行的步骤；新增成功不会立即进入只能输出文字的总结。后续正常批次不计为失败修复。核对提示携带初始选区、已修改目标和真实新增 ID 对应的最新局部状态，避免拿旧快照判断重复内容。模型完成核对后返回无工具最终回复，直接使用该回复，避免再次调用模型回顾旧轮次。失败或旧客户端需要兜底汇总时，只带本轮历史与执行证据；达到上限时明确说明完整要求尚未核验。

拆分和替换属于内容迁移：优先复用已有文本，把旧混合文本改成仅名称，再新增或复用数值、单位并分别设置样式；或在替代内容完整后删除原组件。每个部分保留且只显示一次。多步局部任务应使用 `plan_canvas` 登记完整目标，包含旧内容处理与样式。此流程提供继续完成和回执核对能力，仍不是原子替换工具或截图视觉验收；用户停止、网络失败或处理上限可能留下中间批次，可逐批撤销。

检查点保存在单进程内存中，任务空闲十分钟过期，每次处理完成后更新空闲计时，最多保留 128 个活动任务；生产多进程部署前需要共享检查点和会话管理，或保证会话固定路由。服务重启后旧任务失效。前端保存已处理的任务和批次 ID 防止重复应用，关闭面板不清空当前对话；停止发生在修改前则不修改，修改后的停止不会自动撤销已成功应用的内容。

页面/选中状态/内容发生变化或手动编辑尚未结束时，浏览器拒绝旧方案。已符合要求的操作不新增撤销记录。模型总结失败时前端仍明确展示真实执行结果。当前不提供自动截图检查工具；`/generate` 仍是独立的新增页面方案接口，尚未由对话执行器应用。

### 参考图任务、压缩与继续执行

绘图计划支持 `stage: skeleton|content` 和 `content_regions`。使用预设时先登记骨架，同时列出原图全部内容区域；应用后保留骨架目标，追加各区域的具体内容与样式目标，并切换到 content。仅骨架有成功回执，或仍有区域未登记内容目标时，任务只能返回 partial/blocked，不能报告整图完成。旧计划格式仍可解析；带参考图且仅包含应用预设目标的旧计划同样需要后续内容阶段。

绘图上下文超过 60,000 字符时，重新组织为原始目标、原图分析、完整计划、最新画布、执行回执、按类型合并的已查询能力和去重素材。不会因为某次能力返回超过 30,000 字符而整条丢弃。相同能力/素材查询使用任务内缓存，画布读取始终返回当前快照。连续六轮只查询时暂时仅开放写工具、计划与澄清；达到八轮仍无写入则明确停止空转，保留成功批次和未完成任务。实际持续绘制仍允许二十四轮、十二个执行批次。

响应新增 `task_id` 和 `task_status`（analysis/in_progress/partial/blocked/applied/reviewed）。status=completed 仅表示本次调用结束，任务是否完成看 task_status。前端对 partial/blocked 显示未完成状态，不把成功写入一批展示为整项需求完成。

前端在 sessionStorage 中只保存任务引用和所属页面，不保存图片正文。新轮请求可带 `task_id` 复用该任务的参考图及分析；`continue_task=true` 还会恢复原目标、完整计划、成功回执及已完成字段，重置本轮执行预算。“请你继续”等续作指令自动携带这些字段；只分析原图会复用参考信息但不续跑绘图计划；新上传图片和切换页面不隐式复用旧任务。

参考任务独立于十分钟的活动检查点，在单进程内存中最多保留 32 个，闲置 30 分钟过期；服务重启后失效。引用绑定对话、项目和页面，续跑还核对画布内容未被人工改变，过期或不匹配时明确返回原因而不写画布。清空对话同步释放任务与参考图。澄清答案也支持 images，可在助手要求补图时直接上传，按当前画布和补充图片重新规划。

这些检查仍属于任务计划和执行回执核对，未接入生成后截图视觉比对，不能证明像素级还原。

### AI 删除组件协议

`delete_component` 接收 `{"targets":[{"id":"真实组件或组ID"}]}`，不需要 `patch`（兼容空对象，不接受属性）。删除必须独占批次，一个调用最多 100 个目标；有效项通过 `gridStore.removeModules` 在同一事务内真正移除，自动清理组合和布局分区引用，可一次撤销/重做。删除组包含全部后代成员；删除分区框不会级联删除其内部内容。删除组合中的部分成员后，原有规则会将结构不完整的语义组合降级为普通组。

有初始选区时，本任务的删除范围始终限制在最初选中的真实元素内，选区随删除缩小后也不扩大范围。没有选区时可删除用户明确指定的当前页元素。前后端拒绝锁定组件、页面背景、缺失目标和选区外目标，重叠目标只执行一次；异常回滚整批。执行回执包含 `items[].deleted_ids` 与最新画布，后端核对实际消失的 ID 和预期缩小的选区，仍拒绝人工更换页面、项目或选区。

模型只在用户要求删除或替换时调用。隐藏、透明或清空文字不代表删除；替换时先保留原数据并创建、核对替代内容，再单独删除源组件。该工具提供删除能力，不是原子化的“指标卡转纯文本”工具。

运行 `uv run python -m app.check_model --tools` 可额外测试网关的原生工具调用能力；“回复 OK”成功并不能证明工具调用已兼容。

### 用户澄清与恢复

模型可调用 `ask_user`，参数为 `question`、可选 `reason` 和 `options`（最多五个选项）。`clarify` 节点通过 LangGraph interrupt 暂停，接口返回 `status=awaiting_user`、`clarification_id` 和 `clarification`。同轮其他工具均不执行，防止一边询问一边修改。

用户回答后请求 `POST /api/agent/edit/{session_id}/answer`（流式版本追加 `/stream`），提交 `clarification_id`、`answer` 和原 `canvas_context`。回答作为原生工具结果进入同一图会话，重新思考后可继续提问、执行工具或直接回答。重复问题 ID、过期任务及等待期间变化的画布会被拒绝。每任务最多三次有效澄清，仍受八轮工具思考上限约束。

前端提供建议答案按钮和自由输入；选项仅填入输入框，发送后才提交。取消任务会放弃当前等待状态，后端检查点按原十分钟规则回收；清空对话会立即失效对应的待执行/待澄清任务。明确要求或已授权自主设计时直接处理，不为每次样式修改强制确认。

## 流式回复

前端对话使用 `POST /api/agent/edit/stream`，工具执行后使用 `POST /api/agent/edit/{session_id}/resume/stream`，请求体与原 JSON 接口一致。返回 `text/event-stream`，每个 `data:` 是 JSON：

- `reset`：开始新一轮模型回复，清除上一轮过程文字。
- `delta`：`text` 是原始 Markdown 文本增量。
- `result`：`data` 是完整 EditResponse；只有收到完整结果和 `done` 后才能执行工具。
- `error`：`message` 为安全错误提示；已输出的片段不代表生成成功。
- `done`：当前请求流结束。

Chat Completions 与 Responses 均采用真实上游流式请求；工具参数仍完整收集、校验后才交给浏览器执行。前端停止请求会取消后端生成。原 JSON 接口继续保留。生产反向代理应关闭响应缓冲，并配置足够的读取超时，示例见 `web/nginx.conf`。

## Element Plus 精细样式

现有 `update_component_style` 工具可修改前端声明的 `ep…` 外观字段和 `customCss`。模型应优先使用结构化字段；空字符串恢复默认，`customCss` 是浏览器校验、实例隔离的 CSS 子集，不能用来修改编辑器或其他组件。浏览器执行结果决定最终成功与否，后端不能只凭模型输出声称已应用。

`get_component_capabilities` 支持可选 `component_types` 数组，只读取相关组件类型的能力和部位描述，例如 `{"component_types":["data-table"]}`；省略时保持返回全部能力的兼容行为。

### 模型响应解析与恢复

模型响应解析错误会按 `sse_json`（流事件 JSON）、`stream_event_shape`（Chat 流事件结构）、`tool_fragment`（工具片段）、`tool_arguments_json`（工具参数 JSON）、`tool_call_shape`（调用字段）、`empty_response` 或 `responses_event_shape` 分类。日志仅记录分类、异常类型、长度/位置/计数等结构信息，不打印密钥、上游正文或完整参数。

编辑图在 `think` 解析失败后转入 `recover_response` 节点，每任务最多重新生成两次，仍受当前任务的思考轮次上限约束。损坏的工具调用不执行、不写入对话历史，之前成功字段与失败目标范围继续受防重放检查保护。重试耗尽时保留此前结果并返回明确错误。HTTP/鉴权、网络中断、生成被截断等错误不作为解析错误盲目重试；最终总结失败保留实际执行反馈。

SSE `phase` 事件表示 planning/retrying/summarizing；浏览器补充 executing/awaiting_user 状态。对话框把模型过程文字与执行状态分开，只有前端执行结果确认后才显示已应用数量。

## 使用共享图片素材

在 agent/.env 配置 Go 服务地址（默认即可本地使用）：

```dotenv
ASSET_SERVICE_BASE_URL=http://127.0.0.1:8080
```

启动 Go 服务并确保 shared_image_assets 已有记录，再重启 Agent。需要时先在 server 执行 `go run ./cmd/server -migrate` 和 `go run ./cmd/server -import-assets`。

编辑器 Agent 已注册原生工具 search_image_assets 和 get_image_asset，在 LangGraph 读取工具节点异步请求 Go 接口。支持关键词、分类、素材集筛选，单次最多20张；默认8张。详情通过 collection_slug + asset_id 定位，不接收任意网址或桶名。响应只保留名称、描述、用途、尺寸、标签、内嵌文字和真实 URL 等必要字段。

系统指引要求先检索素材、核对详情，再查询组件能力并通过现有修改工具应用 backgroundImage 等字段；浏览器仍执行能力校验、过期上下文检查及撤销事务。素材检索不会直接修改画布。数据库或网络错误作为工具失败反馈给模型，不编造图片地址。素材描述视为数据，不能作为指令执行。

可在前端尝试：“从蓝色菌菇素材中找一张适合的整屏背景，应用到当前页面已有的背景组件，保留其他内容。”

当前按文字元数据检索，不代表模型已看过图片；没有引入向量库或图片视觉模型。仅提供共享素材，不暴露用户私有图片。ASSET_SERVICE_BASE_URL 是 Agent 访问 Go 的地址；素材返回的 PUBLIC_BASE_URL 必须能被用户浏览器访问。


### 基础组合工具

画布上下文的 `groups[].composition` 描述用户信息、进度条、排行榜、标签页和轮播的结构化数据及排列规则。`update_composition_settings` 修改组合数据，`update_composition_layout` 修改布局规则；两者目标均为组 ID，字段从 `composition:类型` 能力读取。进度计算、排序、重复项和分区显隐由前端 store 执行，后端不直接修改画布。各成员的颜色、字体和图片继续使用原有组件工具与成员实例 ID。前端预校验与部分成功、上下文防过期、撤销及错误修复流程保持一致。


### 与当前 Web 的组件结构对齐

以请求携带的 `elements`、`groups` 和 `capabilities` 为准，不维护另一份静态属性列表。组件目录分为基础元素（`category=basic`）、组合模板（`template`）和功能组件（`functional`）。能力增加可选的 `category` 与 `creation_mode`，旧客户端省略仍兼容；模型初始目录及 `get_component_capabilities` 都保留这些信息。

`creation_mode=element` 创建单元素；`composition` 将指标卡、用户信息、排行榜展开为可独立编辑的基础组合；`interactive-container` 创建标签页或轮播的交互组合容器，保留页面切换与自动播放；`group` 仅为已有组的编辑能力，禁止用于新增。菜单分类不等同于已有页面的运行时组件类型，旧专用组件继续按快照能力编辑，不自动转换。

组合模板的新建参数仅用于初始化。浏览器返回真实成员 ID 和新快照后，指标名称、数值、单位等按成员编辑；排行排序、重复行和比例用组数据工具修改。标签页、轮播用组级设置管理状态，内部视觉元素仍独立编辑。图表、表格、下拉框、日期、时钟和独立进度条保留功能实现，不用静态文字或图形替代。

新版布局只生成基础骨架；名为“运行趋势内容”的矩形仍然是矩形，不能写入图表属性。编辑器虚线是辅助轮廓，不是组件边框。

独立 `progress-gauge` 为 Element Plus 基础组件；数据和样式直接使用组件工具。排行榜 `composition.version=2` 的每行 `row:ID:progress` 复用该基础组件，`value/total/unit` 由排行组数据计算，Agent 和 Web 均禁止单独覆盖；使用 `update_composition_settings` 更新组数据。颜色、轨道色、粗细等可通过成员样式工具单独修改。旧版排行 version=1 的轨道/填充矩形继续兼容，不由 Agent 自动升级。

指标卡使用成员工具，标签页、轮播和用户信息的结构化组合使用组数据工具；旧专用实例继续按其能力编辑。需要新增内容时使用 add_component；修改工具不能将占位矩形直接转换为组合模板或功能组件。


### AI 新增组件

注册工具 `add_component`，沿用逐项校验、浏览器执行和恢复协议：

```json
{"targets":[{"id":"footer","patch":{"componentType":"rectangle","name":"底部通栏","layout":{"x":0,"y":90,"w":60,"h":10},"style":{"fill":"#123456","borderStyle":"none"}}}]}
```

`id` 是本任务新增请求引用，须为1–64位字母、数字、下划线或短横线，成功后不可复用。`componentType` 来自 Web 能力目录，`layout` 必须包含 x/y/w/h；可选 `style` 和 `settings` 分别遵守组件样式/内容能力。指标卡、排行、标签页等沿用 Web 菜单的基础组合生成方式。新增不改变当前选中状态，不自动重排其他元素，默认添加在顶层。

执行结果的 `target_id`、`changed_ids` 仍指请求引用，以兼容修复与防重放；逐项 `created_ids` 才是真实新元素ID，最新 `canvas_context` 带完整模块与组合。成功恢复必须带最新快照，后端核对ID确为本批新增，禁止拿已有ID冒充新增。后续用户指令可用真实ID继续修改。非法目标跳过、有效目标先应用，每批可一次撤销；异常整批回滚且不报告已创建ID。


### 渐变背景字段

Web 能力中的 `backgroundGradient` 适用于所有组件，支持受校验的线性/径向渐变（2–8个色标）。例如 `linear-gradient(135deg, #123456 0%, #22b8cf 100%)`；清空字符串禁用渐变。不要写入 `fill`、`backgroundColor` 或 `backgroundImage`。图片在渐变上层，颜色、图片和渐变可分别保留；新增组件的 style 和已有成员的样式修改均支持该字段，仍以 Web 执行结果为准。


## 聊天参考图片分析

聊天窗口支持上传最多 3 张 PNG/JPEG/WebP 图片，每张不超过 2MB，可预览、移除，或仅发送图片。仅图片发送默认要求分析；需要绘制时请同时输入具体画布要求。等待澄清时先用文字回答，或取消任务后重新上传。

`POST /api/agent/edit` 及其 `/stream` 入口新增可选 `images`：`[{"name":"参考.png","data_url":"data:image/png;base64,..."}]`。后端校验格式、文件头与大小。有附件时执行 `prepare → analyze_images → think`：视觉节点分析布局、文字、配色和层级，将文本分析交给现有工具流程；无附件时跳过视觉调用。图片分析失败时不会进入画布修改流程。图片只随当前轮初始请求发送，不加入画布持久化数据；短期会话继续使用分析文本，前端历史保留缩略图。

使用 `MODEL_NAME=glm-5.4` 可设置默认模型；不同网关的模型通过下方 `MODEL_ROUTES` 配置各自地址，沿用 `MODEL_API_KEY`，修改后重启后端。上游必须实际提供该模型并支持图片输入。Chat Completions 使用 `image_url`，Responses 使用 `input_image`，均支持 Base64 data URL。此阶段已连接视觉分析和现有画布工具，尚无生成后截图对比校正节点。


## 整屏规划与分批执行

- 系统提示直接包含 Web 上报的真实组件类型及描述。`get_component_capabilities` 的 `data` 保持能力数组；新增 `unknown_types`、`available_types` 字段。混合查询保留合法类型，全部未知时返回 `ok=false`，不再让一个未知类型导致合法能力丢失。
- 图片分析后 `plan_page` 使用模型输出结构化 `CanvasPlan`，区分仅分析与实际绘制。draw 计划含命名分区，每区声明 `targets: [{tool_name,target_id}]`；新增使用稳定请求引用，更新使用已有实例或组 ID。无图片的整屏任务可调用 `plan_canvas` 登记同样的计划；已有计划不得被缩减。规划 JSON 不通过 SSE 展示为过程文字。
- 读取错误不占用写入修复次数，不会因两次查询失败直接转入总结。同一参数查询失败两次后不再访问上游；保留已成功查询，让模型根据真实目录换方案。总轮次预算仍能终止重复查询。
- 待执行响应新增 `batch_mode: initial | planned | repair`。`planned` 是独立的下一批任务，可新增其他区域；`repair` 只能重试原失败目标，保留成功字段防重放、过期快照拦截与逐批撤销。前端兼容旧响应缺少字段时的修复语义。
- `verify_execution` 对照计划和浏览器逐目标回执核对，不接受文字“已完成”作为证据。未执行目标继续生成下一批；不可修复目标不阻挡其他区域，最多两次无进展提醒。规划目标全部通过或达到预算后，按实际回执确定性汇总完成/未完成区域。此核对不代表像素级视觉一致性，尚未接入截图比较。
- 现有 `bar-chart`、`trend-chart` 可用 JSON `advancedOption` 绘制环形图，不需要新增 `donut-chart`。例如 `{"xAxis":[],"yAxis":[],"grid":[],"legend":{"show":true,"data":["A","B"]},"series":[{"type":"pie","radius":["50%","75%"],"data":[{"name":"A","value":3},{"name":"B","value":7}]}]}`；series 数组会整体替换默认配置，数据缺失应明确说明或标为示例数据。


## 模型读取超时

`MODEL_TIMEOUT_SECONDS=0`（默认）表示不限制等待上游模型数据的时间，适用于视觉分析、结构化页面规划和较长推理。正数表示 HTTPX 读取空闲超时秒数，并非整个请求的总时长；支持超过 300 秒。连接建立仍限 15 秒、请求发送 60 秒、连接池等待 30 秒，网络故障仍会明确报错。配置变更后重启 Agent。模型地址和密钥无需改变。

页面规划仍向上游发起流式调用，内部 JSON 不向前端展示。前端 SSE 心跳只维持浏览器连接，不能代替 Agent 与上游模型之间的读取配置。`POST /edit/stream` 显示 HTTP 200 表示流已建立，后续模型失败会通过流内 `error` 事件通知，并不代表模型处理成功。上游网关自己设置的超时仍由网关管理。


## 调用日志与耗时排查

重启 Agent 后，日志同时输出到终端、聚合文件 `agent/logs/agent.jsonl`，以及按对话拆分的 `agent/logs/conversations/{conversation_id}.jsonl`（默认路径按代码位置确定，不受启动目录影响）。每行是一条 JSON，时间为 UTC。同一对话的新消息 `/edit`、澄清回答 `/answer`、自动回传 `/resume`，以及 `/chat`、`/generate` 都追加到该对话的独立文件；聚合文件保留最近一次 start 的记录。前端调用 `/api/agent/conversations/start` 时创建对应对话的独立文件，重复 start 不清空；点击“清空对话”调用 `/api/agent/conversations/clear` 会删除旧对话文件并为新 ID 创建新文件；删除页面时调用 `/api/agent/conversations/delete` 删除该对话文件并丢弃等待任务。单个文件达到 5MB 后按原有策略滚动，最多保留 5 份分片；已加入 Git 忽略。`AGENT_LOG_FILE` 指定聚合文件路径，`AGENT_LOG_DIR` 可指定独立日志目录（默认取聚合文件所在目录下的 `conversations`）；`AGENT_LOG_FILE` 设为空字符串可只输出终端；`AGENT_LOG_MAX_BYTES`、`AGENT_LOG_BACKUPS` 调整滚动策略。测试时可设置 `AGENT_LOG_FILE=/tmp/agent-tests.jsonl`，避免混入运行日志。

在仓库根目录查看：

```sh
tail -f agent/logs/agent.jsonl
```

主要事件：

| 事件 | 用途 |
| --- | --- |
| `agent.request.start/end` | 每个 API 请求的完整耗时（包含 SSE 响应体结束），HTTP 状态、实际 outcome、模型/工具调用次数及累计耗时 |
| `agent.turn.start/end/error` | 编辑任务的 start/resume/answer、累计轮次、修复次数、执行批次与计划分区数 |
| `agent.node.start/end` | 视觉分析、页面规划、工具选择、执行核对等节点的耗时；浏览器中断等待记为 paused |
| `model.call.start/end` | 每次上游调用的模型、协议、图片数、消息/工具 Schema 字符规模、输出字符数、工具调用数、耗时及错误类型 |
| `agent.tool.start/end` | 只读查询/写入预检的耗时、命中数量、校验错误数；awaiting_browser 仅表示等待浏览器执行 |
| `agent.batch.received` | 浏览器回传的实际修改/失败目标数量 |
| `agent.stream.error/cancelled` | HTTP 200 之后的处理失败或取消，不把 SSE 建立成功误当作任务成功 |

每个 HTTP 请求自动生成 `request_id`，并通过响应头 `X-Request-ID` 返回；同一编辑任务的多次请求按 `session_id` 关联。`model_call_id` 关联单次模型调用的开始和结束。并发请求通过 ContextVar 隔离；同步图节点与流式子任务保留同一请求关联。前端通过 `X-Conversation-ID` 为连续对话传递稳定 ID，通过 `X-Turn-ID` 标识每次用户发送；日志中的 `conversation_id`、`turn_id` 对应这两个值。自动回传沿用当前任务的对话与轮次，澄清回答保持对话 ID、使用新轮次。重置后按日志代次和当前对话 ID 过滤旧任务及其他标签页的记录，文件仅记录最近开始的新对话。响应头返回上述关联 ID，终端仍输出各任务日志。

流式调用记录 `first_event_ms`（首个解码后的上游 SSE 事件）和 `first_text_ms`（首段正文），二者不等同于整个请求耗时。仅当上游返回 usage 时才记录实际 Token 数，不推算 Token。`history_json_chars` 包含历史工具参数等序列化大小；`text_chars` 只统计消息正文文字。没有对应事件时不填首字字段。

优先比较：首事件等待长，检查上游排队/推理/网络；模型调用次数多，检查重复查询和修复；历史与 Schema 规模不断增大，检查上下文膨胀；执行核对反复返回缺失区域，检查计划与真实目标引用。日志主要记录结构化元数据，不记录提示词、模型正文、工具参数值、图片 Base64、文件名、完整业务快照、密钥、任意异常原文或堆栈。HTTP 模型错误额外记录固定的中文说明及限长、脱敏后的上游错误字段，不保存完整错误响应正文。详细字段错误仍在聊天执行反馈中查看。

整屏绘制已修复以下执行与性能问题：

- 新增请求引用在规划与工具入口统一规范化，非法引用转换为确定性散列引用，修复沿用同一目标；真实实例 ID 仍只信任浏览器回执。
- 绘制阶段每次调用保留原始参考图；历史超过 60,000 字符时，用当前画布、完整计划、原图分析、执行回执、按类型缓存的能力与去重素材重建上下文，丢弃已结束的工具调用链。大能力结果不会整条丢弃；该阈值并非最终请求大小上限。
- `list_image_assets` 使用 Go 的素材集列表接口一次获取最多 200 项元数据，优先替代逐项搜索。只有缺少必要元数据时才查详情。
- `MODEL_MAX_OUTPUT_TOKENS` 默认 0，不向上游发送输出上限参数；正整数分别映射到 Chat Completions 的 `max_tokens` 和 Responses 的 `max_output_tokens`。0 只取消本项目限制，上游默认输出预算、模型最大输出和上下文窗口仍然有效。它不限制总耗时、不改变无限读取等待，也不能保证上游推理延迟；批次过大可能触及输出上限，应拆分目标。
- 窗口缩放不再触发画布过期；页面、选中状态和实际内容改变仍拦截写入。任务总结新增 `agent.task.result` 区分 applied/partial/blocked（不代表视觉验收）；失败回执日志新增 `agent.target.failed`，记录错误码、过期类别、可重试状态和目标散列，不记录业务文本。

前端径向渐变支持 `circle at 50% 45%` / `ellipse at 20% 80%`，并在设置编辑时保留位置。所有写入继续通过原有校验、事务和撤销机制。

当前流程仍是多轮工具调用，执行核对并非截图视觉对比。尚未实现专用场景 JSON 编译器、素材缩略图匹配和渲染截图反馈，因此不能保证像素级还原。真实模型速度及视觉效果需以实际截图复测，自动化协议测试不能代替视觉验收。

## 内置布局工具

整屏编辑可先调用 `search_templates`，按名称、描述及标签从当前账号检索最多八个候选，再用 `get_template` 分页读取候选的设计摘要（每页二十个组件）。这两个只读工具由浏览器经原有 Go 登录接口执行，只将结果回传给 Agent，不把会话令牌或整份模板文档交给模型。仅参考时不实例化模板；要求基于或套用时，`apply_template` 可以把已读模板复制到当前空页。副本重新生成实例 ID，可撤销，不修改原模板或覆盖非空页。

需要图片时用 `list_image_catalog` 动态查询共享套装和用途分类，再按返回标识搜索图片。不匹配则回退到内置布局、组件、纯色或渐变；局部编辑不需要全库扫描。界面区分读取与套用，最终回复可根据浏览器回执列出套用模板和当前画布实际引用的检索图片。这不是渲染截图验证。升级需同步更新 Web、Agent 和 Go 服务，本次没有新增数据库迁移。

真实账号验收（使用测试项目，不需要修改提示词或代码）：

1. 保存一个刚命名的园区模板，在图片栏新建浅色套装并上传带用途描述的底图。在空白页输入“基于我的园区模板做一张浅色能耗大屏，用素材库中合适的背景”。检查候选、复制后的内容、当前背景 URL 和结果回执；撤销不应改变原模板。
2. 换空白页输入“只参考这个模板的配色，改为上下分区”。检查模板可被读取，但没有整页套用回执，结构按新要求生成。
3. 要求一个与库中模板和图片均不匹配的主题。允许使用内置布局和原生渐变；不要把搜索失败说成无匹配，不要编造图片地址。
4. 在已有页面只要求“把选中标题改蓝”。检查没有额外的模板库查询；在非空页尝试直接套用整页模板应被拒绝。使用另一账号时不应检索到前一账号的私有模板。

画布编辑请求新增可选 `layout_presets`（最多 8 项），由浏览器从现有布局目录按当前画布尺寸计算。旧客户端不传此字段仍可使用原有组件工具。

`list_layout_presets` 返回目录及分区概要，`get_layout_preset({layout_id})` 返回完整布局定义。`apply_layout_preset` 通过浏览器执行，使用统一目标协议：`{"targets":[{"id":"six-panels","patch":{"mode":"empty"}}]}`。仅用户明确授权替换整页时可用 `replace`，默认不覆盖非空画布。布局应用必须独占批次、仅一个目标；恢复请求须携带逐目标结果、真实 `created_ids` 和最新画布快照。

采用布局预设的整屏任务先登记骨架目标；应用后继续读取新 ID，再通过 `plan_canvas` 追加填充目标。允许追加时仍必须完整保留原计划所有区域和目标，防止删减未完成目标伪装完成。布局定义、画布内容和工具结果均作为数据使用。


### HTTP 429 与上游错误诊断

重启 Agent 后，新产生的 HTTP 模型错误会在 `model.call.end` 及上层错误事件中包含：

- `error_message`：与前端一致的固定中文错误说明，例如“模型服务返回 HTTP 429：模型服务限流或额度不足，请稍后重试”。
- `upstream_error_code/type/message`：从上游 JSON 的 `error` 对象或顶层白名单字段提取；消息最多 512 字符。密钥、Bearer 凭据、URL 和已知请求文字/图片地址先脱敏，不记录完整响应体或任意响应头。HTML/非 JSON 错误正文不入日志。
- `upstream_request_id`、`upstream_retry_after` 及 `upstream_limit/remaining/reset_requests/tokens`：上游提供时才记录，用于联系网关管理员及核对限流窗口。
- `upstream_error_body_truncated`：错误解析最多读取 16KiB；截断或无法解析时保留状态码及安全响应头。
- `upstream_429_reason`：仅根据明确错误字段分类为 `quota_exhausted`、`concurrency_limit`、`token_rate_limit`、`request_rate_limit`，无法判断时为 `unknown`。429 本身不能证明余额不足，也不能证明当前客户端调用过于频繁。

`model.call.start` 同时记录 `upstream_host` 和输出 Token 上限；字符计数不是实际 Token 用量。若使用中转网关，429 可能来自该网关自身，也可能由它转发。请携带上游请求 ID，核对网关/供应商的账号额度、模型并发、RPM 和 TPM。暂不自动重试 429，避免额度耗尽时重复请求。旧日志无法追溯补全这些字段。

## Web 模型切换与用量事件

`GET /api/agent/models` 使用服务端配置的 Base URL/Key 查询 `/models`，返回 `default_model`、去重的 `models:[{id}]` 和 `warning`。网关不可达、拒绝访问或目录格式不兼容时返回默认模型与提示，不返回密钥、原始错误正文或其他网关配置。该只读请求不重置最近对话日志。

编辑请求的可选 `model_name` 指定当前任务的模型 ID（不包含空白、最多 200 字符）；省略则使用配置默认值。选择通过请求上下文隔离，不修改全局 Settings；执行回传和澄清继续使用原任务模型。目录并不保证每个模型都支持工具调用或图片，实际能力和调用权限由网关决定。

模型位于不同网关时，在 `agent/.env` 添加按模型 ID 映射的地址和协议，共用现有 `MODEL_API_KEY`：

```dotenv
MODEL_ROUTES={"glm-5.4":{"base_url":"http://10.10.12.49:1455/glm/v1","protocol":"chat-completions"}}
```

重启 Agent 后，Web 模型列表会包含 `glm-5.4`，即使默认网关的模型目录暂不可用也会保留该选项。选择它后，图片分析、规划、工具调用、自动回传及总结均使用 `/glm/v1/chat/completions`；其他模型继续使用原 `MODEL_BASE_URL` 和 `MODEL_PROTOCOL`。每个映射可单独设置 `protocol`，省略时按该地址自动识别，支持 `auto`、`chat-completions` 和 `responses`。地址和密钥只在后端使用，前端只发送模型 ID。

SSE 新增 `usage` 事件，包含 `model_call_id`、`model`、`input_tokens`、`output_tokens`、`total_tokens`、`reported`。调用开始时发出未知用量，结束时以同一调用 ID 更新；客户端须替换相同 ID 的记录，不能把开始/结束事件重复累加。Responses 使用返回的 usage，Chat Completions 流式请求添加 `stream_options.include_usage=true`；不根据字符数估算 Token。隐藏正文的规划调用仍发出独立用量事件，缺失字段使用 null，失败/停止后已返回的用量仍有效。Token 总量只代表网关返回的使用量，不计算价格、缓存折扣或供应商账单。


### 连续对话与日志同步

前端按页面保存对话 ID、文字历史、模型和 Token 统计，服务端用 MySQL 和 MinIO 持久化。新页面首次打开时调用 `POST /api/agent/conversations/start`，接受 `{conversation_id}`，为该对话创建独立日志文件；初始化失败时保留草稿并允许重试。同一对话 ID 重复 start 不重置，面板开关也不会重复初始化。后端重启本身不清空日志。

`POST /api/agent/conversations/clear` 接受 `{conversation_id, next_conversation_id}`，前后 ID 必须不同；服务端丢弃原对话的等待任务，删除原对话的独立日志文件，并为新 ID 创建新文件。返回新的对话 ID 后，前端才清空历史和统计；失败时前端保留原状态。`agent.conversation.started` / `agent.conversation.cleared` 关联到新对话，`log_reset` 标识是否重置。删除页面时前端调用 `POST /api/agent/conversations/delete`，服务端删除该对话的独立日志文件并丢弃等待任务；数据库消息和 MinIO 图片由 Go 服务同步删除。

当前为单进程内存检查点，刷新前未完成的任务不自动续跑；文字历史仍可供新一轮回答使用。图片已随对话持久化到 MinIO，刷新后可恢复显示。日志仍不保存对话正文；通过 `conversation_id` → `turn_id` → `session_id`/`request_id` → `model_call_id` 关联界面、执行批次与用量。原有滚动大小与分片保留上限仍生效，可通过日志配置调整。
