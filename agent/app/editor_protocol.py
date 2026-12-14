"""Editor protocol models shared by the graph, service and HTTP layer."""
import hashlib
import json
import re
from typing import Literal

from pydantic import Field, model_validator

from .schemas import ChatMessage, ComponentCapability, ImageAttachment, StrictModel


MAX_CANVAS_CONTEXT_CHARS = 2_000_000
MAX_CAPABILITIES_CHARS = 2_000_000
MAX_LAYOUT_PRESETS_CHARS = 500_000
MAX_TOOL_ARGUMENTS_CHARS = 500_000
MAX_PATCH_CHARS = 50_000


def _json_chars(value) -> int:
    return len(json.dumps(value, ensure_ascii=False, default=str))


class EditorCapability(ComponentCapability):
    category: Literal['basic', 'template', 'functional'] | None = None
    creation_mode: Literal['element', 'composition', 'interactive-container', 'group'] | None = None
    style_schema: dict = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_style_schema(self):
        ComponentCapability(type=self.type, settings_schema=self.style_schema)
        return self


class EditRequest(StrictModel):
    task_id: str | None = Field(default=None, max_length=100, pattern=r'^[\w-]+$')
    continue_task: bool = False
    model_name: str | None = Field(default=None, min_length=1, max_length=200, pattern=r'^[^\s]+$')
    layout_presets: list[dict] = Field(default_factory=list, max_length=8)
    images: list[ImageAttachment] = Field(default_factory=list, max_length=3)
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)
    context_token: str = Field(min_length=1, max_length=100)
    canvas_context: dict = Field(default_factory=dict)
    capabilities: list[EditorCapability] = Field(min_length=1, max_length=100)

    @model_validator(mode='after')
    def bounded_payload(self):
        if _json_chars(self.canvas_context) > MAX_CANVAS_CONTEXT_CHARS:
            raise ValueError('canvas_context 过大，请精简画布快照')
        if _json_chars([cap.model_dump() for cap in self.capabilities]) > MAX_CAPABILITIES_CHARS:
            raise ValueError('capabilities 过大，请精简组件能力')
        if _json_chars(self.layout_presets) > MAX_LAYOUT_PRESETS_CHARS:
            raise ValueError('layout_presets 过大，请精简布局预设')
        return self


class TargetResult(StrictModel):
    target_index: int = Field(ge=0, le=99)
    target_id: str = Field(max_length=200)
    fields: list[str] = Field(default_factory=list, max_length=100)
    ok: bool = False
    changed: bool = False
    created_ids: list[str] = Field(default_factory=list, max_length=1000)
    deleted_ids: list[str] = Field(default_factory=list, max_length=1000)
    retryable: bool = False
    stale_reason: Literal['page', 'selection', 'content'] | None = None
    code: str = Field(default='validation_error', max_length=100)
    message: str = Field(max_length=2000)

    @model_validator(mode='after')
    def changed_requires_success(self):
        if self.changed and not self.ok:
            raise ValueError('失败的目标不能报告已应用修改')
        return self


def canonical_add_ref(value: str) -> str:
    """Stable protocol reference; never use model-provided labels as instance IDs."""
    if re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', value):
        return value
    return 'new_' + hashlib.sha256(value.encode()).hexdigest()[:48]


class ToolCall(StrictModel):
    id: str = Field(min_length=1, max_length=200)
    name: str
    arguments: dict
    validation_errors: list[TargetResult] = Field(default_factory=list, max_length=100)

    @model_validator(mode='after')
    def normalize_refs(self):
        if _json_chars(self.arguments) > MAX_TOOL_ARGUMENTS_CHARS:
            raise ValueError('工具参数过大')
        if self.name == 'add_component':
            for target in self.arguments.get('targets', []):
                if isinstance(target, dict) and isinstance(target.get('id'), str) and target['id']:
                    target['id'] = canonical_add_ref(target['id'])
        return self


class ToolResult(StrictModel):
    resource: dict | None = None
    tool_call_id: str
    ok: bool
    message: str = Field(max_length=2000)
    changed_ids: list[str] = Field(default_factory=list, max_length=100)
    tool_name: str = ''
    items: list[TargetResult] = Field(default_factory=list, max_length=100)


class ResumeRequest(StrictModel):
    results: list[ToolResult] = Field(min_length=1, max_length=20)
    batch_id: str | None = Field(default=None, max_length=100)
    canvas_context: dict | None = None

    @model_validator(mode='after')
    def bounded_context(self):
        if self.canvas_context is not None and _json_chars(self.canvas_context) > MAX_CANVAS_CONTEXT_CHARS:
            raise ValueError('canvas_context 过大，请精简画布快照')
        return self


class Clarification(StrictModel):
    question: str = Field(min_length=1, max_length=1000)
    reason: str = Field(default='', max_length=1000)
    options: list[str] = Field(default_factory=list, max_length=5)

    @model_validator(mode='after')
    def meaningful_text(self):
        if not self.question.strip() or any(not option.strip() or len(option) > 200 for option in self.options):
            raise ValueError('问题和选项必须是有效文本，选项最长 200 字')
        return self


class ClarificationAnswer(StrictModel):
    images: list[ImageAttachment] = Field(default_factory=list, max_length=3)
    clarification_id: str = Field(min_length=1, max_length=100)
    answer: str = Field(min_length=1, max_length=10000)
    canvas_context: dict

    @model_validator(mode='after')
    def nonblank_answer(self):
        if not self.answer.strip():
            raise ValueError('请填写回答')
        if _json_chars(self.canvas_context) > MAX_CANVAS_CONTEXT_CHARS:
            raise ValueError('canvas_context 过大，请精简画布快照')
        return self


class PlannedTarget(StrictModel):
    tool_name: Literal['apply_template', 'apply_layout_preset', 'add_component', 'delete_component', 'update_component_style', 'update_component_settings', 'update_component_layout', 'update_composition_settings', 'update_composition_layout']
    target_id: str = Field(min_length=1, max_length=200)

    @model_validator(mode='after')
    def normalize_ref(self):
        if self.tool_name == 'add_component':
            self.target_id = canonical_add_ref(self.target_id)
        return self


class PlanSection(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    targets: list[PlannedTarget] = Field(min_length=1, max_length=100)


class CanvasPlan(StrictModel):
    mode: Literal['analysis', 'draw']
    stage: Literal['skeleton', 'content'] = 'content'
    content_regions: list[str] = Field(default_factory=list, max_length=30)
    sections: list[PlanSection] = Field(default_factory=list, max_length=30)

    @model_validator(mode='after')
    def valid_sections(self):
        if any(not name.strip() or len(name) > 100 for name in self.content_regions):
            raise ValueError('内容区域名称不能为空且不得超过100字')
        if (self.mode == 'draw') != bool(self.sections):
            raise ValueError('绘制任务必须列出区域与目标，分析任务不得包含修改目标')
        keys = [(target.tool_name, target.target_id) for section in self.sections for target in section.targets]
        if len(set(keys)) != len(keys):
            raise ValueError('计划目标不能重复')
        return self


class EditResponse(StrictModel):
    task_id: str | None = None
    task_status: Literal['analysis', 'in_progress', 'partial', 'blocked', 'applied', 'reviewed'] = 'analysis'
    session_id: str
    context_token: str
    batch_mode: Literal['initial', 'planned', 'repair'] = 'initial'
    status: Literal['awaiting_tools', 'awaiting_user', 'completed']
    reply: str = ''
    tool_calls: list[ToolCall] = Field(default_factory=list)
    batch_id: str | None = None
    clarification: Clarification | None = None
    clarification_id: str | None = None


class TargetPatch(StrictModel):
    id: str = Field(min_length=1, max_length=200)
    patch: dict = Field(min_length=1, max_length=100)

    @model_validator(mode='after')
    def bounded_patch(self):
        if _json_chars(self.patch) > MAX_PATCH_CHARS:
            raise ValueError('单个目标 patch 过大')
        return self


class UpdateArguments(StrictModel):
    targets: list[TargetPatch] = Field(min_length=1, max_length=100)


class DeleteTarget(StrictModel):
    id: str = Field(min_length=1, max_length=200)
    patch: dict = Field(default_factory=dict, max_length=0)


class DeleteArguments(StrictModel):
    targets: list[DeleteTarget] = Field(min_length=1, max_length=100)


def write_arguments(call):
    return (DeleteArguments if call['name'] in {'apply_template', 'delete_component'} else UpdateArguments).model_validate(call['arguments'])

