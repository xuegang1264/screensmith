# 仓库贡献指南

## 项目结构与模块划分

应用位于 `web/`，是基于 Vue 3、Vite、Pinia、Element Plus、ECharts、Moveable 和 Selecto 构建的可视化编辑器。`agent/` 是基于 Python、FastAPI 和 LangGraph 的智能体后端，入口为 `agent/app/main.py`，测试位于 `agent/tests/`。

- `web/src/components/editor/`：编辑器外壳、面板和设置表单。
- `web/src/components/screen/`：画布渲染；`web/src/components/widgets/`：组件实现及组件目录。
- `web/src/stores/`：项目、画布、查询和主题状态。
- `web/src/utils/` 与 `web/src/composables/`：校验、几何计算、持久化和交互逻辑。
- `web/src/themes/`：编辑器主题；`web/public/assets/`：静态图片、图标和资源集合清单。
- `web/tests/`：自动化回归测试；`web/dist/`：生成的构建产物。

详细架构约束见 `web/CLAUDE.md`，已有功能说明见 `web/README.md`。

## 构建、测试与开发命令

以下命令均在 `web/` 目录执行：

- `yarn install`：根据 `yarn.lock` 安装依赖。
- `yarn dev`：启动 Vite 开发服务器，支持网络访问。
- `yarn test`：执行 `node --test tests/*.test.mjs`。
- `yarn build`：生成生产构建，输出到 `dist/`。
- `yarn preview`：在本地预览生产构建。

后端命令在 `agent/` 执行：`uv sync` 安装依赖，`uv run uvicorn app.main:app --reload` 启动服务，`uv run pytest` 执行测试。配置和接口说明见 `agent/README.md`。

## 代码风格与命名约定

后端 Python 使用四空格缩进、类型注解和 snake_case 命名。

前端使用 JavaScript ES 模块及 Vue 组合式 API，组件采用 `<script setup>`。遵循相邻代码风格：使用两个空格缩进，JavaScript 字符串使用单引号，通常省略分号。新增 Vue 组件使用 PascalCase 命名，工具函数使用 camelCase，Pinia 状态访问函数采用 `use…Store` 命名。当前未配置代码检查或格式化命令。

画布修改必须通过带校验的 store action 完成，确保撤销、重做和持久化行为一致。仅持久化渲染器标识和 JSON 数据，不保存 Vue 组件对象。保留 60 × 100 的逻辑坐标体系。

## 测试指南

测试使用 Node 内置的 `node:test` 和 `node:assert/strict`，文件命名为 `*.test.mjs`。修改状态管理、校验、几何计算或持久化逻辑时，应补充针对实际行为的回归测试。当前未设置测试覆盖率门槛。

提交前执行 `yarn test` 和 `yarn build`。涉及界面或手势交互的修改，还需在浏览器中手动验证；现有组件测试不能证明浏览器布局正确。

## 提交与合并请求规范

当前工作副本没有可读取的 Git 历史，无法确认既有提交约定。提交标题应简洁，并以动作描述修改内容。合并请求应说明行为变化、关联相关问题、列出验证结果；涉及编辑器界面时，附上截图或操作录像。不要手动修改生成的 `dist/` 产物。

## 协作语言

后续沟通默认使用中文；代码标识、文件路径和命令保留原文。
