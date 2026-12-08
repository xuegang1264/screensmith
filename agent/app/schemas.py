import base64
import binascii

from typing import Literal

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError

from pydantic import BaseModel, ConfigDict, Field, JsonValue, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ImageAttachment(StrictModel):
    name: str = Field(min_length=1, max_length=200)
    data_url: str = Field(max_length=2800000)

    @model_validator(mode="after")
    def valid_image(self):
        header, separator, body = self.data_url.partition(',')
        if not separator or header not in ('data:image/png;base64', 'data:image/jpeg;base64', 'data:image/webp;base64'):
            raise ValueError('只支持 PNG、JPEG、WebP 图片')
        try:
            data = base64.b64decode(body, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ValueError('图片编码无效') from exc
        valid = (header == 'data:image/png;base64' and data.startswith(b'\x89PNG\r\n\x1a\n')
                 or header == 'data:image/jpeg;base64' and data.startswith(b'\xff\xd8\xff')
                 or header == 'data:image/webp;base64' and data.startswith(b'RIFF') and data[8:12] == b'WEBP')
        if not valid or len(data) > 2 * 1024 * 1024:
            raise ValueError('图片格式无效或超过 2MB')
        return self


class ComponentCapability(StrictModel):
    type: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=1000)
    settings_schema: dict[str, JsonValue] = Field(default_factory=dict)

    @model_validator(mode="after")
    def valid_schema(self):
        def check_references(value):
            if isinstance(value, dict):
                if any(key in value for key in ("$ref", "$dynamicRef", "$recursiveRef")):
                    raise ValueError("settings_schema 暂不支持引用，请内联属性定义")
                for child in value.values():
                    check_references(child)
            elif isinstance(value, list):
                for child in value:
                    check_references(child)

        check_references(self.settings_schema)
        try:
            Draft202012Validator.check_schema(self.settings_schema)
        except SchemaError as exc:
            raise ValueError("组件 settings_schema 不是有效的 JSON Schema") from exc
        return self


class GenerateRequest(StrictModel):
    prompt: str = Field(min_length=1, max_length=10000)
    page_id: str = Field(min_length=1, max_length=200)
    revision: int = Field(default=0, ge=0)
    canvas_context: dict[str, JsonValue] = Field(default_factory=dict)
    components: list[ComponentCapability] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def unique_types(self):
        if len({item.type for item in self.components}) != len(self.components):
            raise ValueError("组件类型不能重复")
        return self


class Layout(StrictModel):
    x: float = Field(ge=0, le=60)
    y: float = Field(ge=0, le=100)
    w: float = Field(gt=0, le=60)
    h: float = Field(gt=0, le=100)

    @model_validator(mode="after")
    def within_canvas(self):
        if self.x + self.w > 60 or self.y + self.h > 100:
            raise ValueError("组件超出 60 × 100 画布边界")
        return self


class AddOperation(StrictModel):
    action: Literal["add"] = "add"
    ref: str = Field(min_length=1, max_length=100)
    component_type: str = Field(min_length=1, max_length=100)
    layout: Layout
    settings: dict[str, JsonValue] = Field(default_factory=dict)


class PagePlan(StrictModel):
    schema_version: Literal["1"] = "1"
    summary: str = Field(min_length=1, max_length=2000)
    operations: list[AddOperation] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def unique_refs(self):
        refs = [op.ref for op in self.operations]
        if len(refs) != len(set(refs)):
            raise ValueError("操作 ref 不能重复")
        return self


class GenerateResponse(StrictModel):
    request_id: str
    page_id: str
    revision: int
    plan: PagePlan


class ChatMessage(StrictModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=20000)


class ChatRequest(StrictModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)

    @model_validator(mode="after")
    def ends_with_user(self):
        if self.messages[-1].role != "user":
            raise ValueError("最后一条消息必须来自用户")
        return self


class ChatResponse(StrictModel):
    request_id: str
    reply: str
