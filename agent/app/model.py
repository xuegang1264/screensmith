import asyncio
import json
from time import perf_counter
from uuid import uuid4
from urllib.parse import urlsplit
import logging
from contextvars import ContextVar

import httpx

from .config import Settings
from .model_catalog import ModelCatalog
from .upstream_errors import check_status
from .observability import count, error_fields, log_event


logger = logging.getLogger(__name__)
# 每个请求独立，asyncio/LangGraph 子任务继承上下文，不存入检查点。
stream_sink = ContextVar("stream_sink", default=None)
model_metrics = ContextVar('model_call_metrics', default=None)
selected_model = ContextVar('selected_model', default=None)
usage_sink = ContextVar('model_usage_sink', default=None)


def record_usage(usage):
    metrics = model_metrics.get()
    if metrics is not None and isinstance(usage, dict):
        metrics['usage'] = {key: value for key, value in usage.items()
                            if key in {'input_tokens', 'output_tokens', 'prompt_tokens', 'completion_tokens', 'total_tokens'}
                            and type(value) is int and value >= 0}


def record_upstream_event(event):
    metrics = model_metrics.get()
    if metrics is not None:
        metrics.setdefault('first_event_ms', round((perf_counter() - metrics['started']) * 1000, 2))
        metrics['sse_events'] = metrics.get('sse_events', 0) + 1
        if isinstance(event, dict):
            response = event.get('response')
            record_usage(event.get('usage') or (response.get('usage') if isinstance(response, dict) else None))


def emit_stream(kind, **data):
    metrics = model_metrics.get()
    if metrics is not None and kind == 'delta' and data.get('text'):
        metrics.setdefault('first_text_ms', round((perf_counter() - metrics['started']) * 1000, 2))
    sink = stream_sink.get()
    if sink:
        sink({"type": kind, **data})


class ModelUnavailable(Exception):
    def __init__(self, message, *, diagnostics=None):
        super().__init__(message)
        self.log_diagnostics = diagnostics or {}



class ModelResponseError(ModelUnavailable):
    """只记录结构元数据，禁止将上游正文、参数或密钥写入诊断日志。"""
    def __init__(self, code, message, *, retryable=True, **metadata):
        self.code = code
        self.retryable = retryable
        logger.warning('模型响应解析失败 code=%s metadata=%s', code, metadata)
        super().__init__(f'{message}（{code}）')


def model_request_timeout(settings: Settings) -> httpx.Timeout:
    # 0 disables the upstream read-idle timeout; connection/write/pool failures still terminate.
    return httpx.Timeout(connect=15, read=settings.model_timeout_seconds or None, write=60, pool=30)


class ChatModel:
    """兼容 Chat Completions 和 Responses SSE，保留完整结果接口，同时按请求上下文推送文本增量。"""

    def __init__(self, settings: Settings, client: httpx.AsyncClient, model_catalog: ModelCatalog | None = None):
        self.settings = settings
        self.client = client
        self.model_endpoint = model_catalog.model_endpoint if model_catalog else settings.model_endpoint

    @property
    def model_name(self) -> str:
        return selected_model.get() or self.settings.model_name

    @property
    def base_url(self) -> str:
        return self.model_endpoint(self.model_name)[0]

    @property
    def protocol(self) -> str:
        return self.model_endpoint(self.model_name)[1]

    async def generate(self, messages: list[dict[str, str]]) -> str:
        emit_stream("reset")
        result = await self._generate(messages)
        if not result["text"].strip():
            raise ModelUnavailable("模型未返回文本回复")
        return result["text"]

    async def generate_tools(self, messages: list[dict], tools: list[dict]) -> dict:
        emit_stream("reset")
        return await self._generate(messages, tools)

    async def _generate(self, messages: list[dict], tools=None) -> dict:
        call_id = uuid4().hex
        started = perf_counter()
        metrics = {'started': started}
        token = model_metrics.set(metrics)
        images, text_chars = 0, 0
        for message in messages:
            content = message.get('content')
            if isinstance(content, str):
                text_chars += len(content)
            elif isinstance(content, list):
                images += sum(part.get('type') == 'image_url' for part in content if isinstance(part, dict))
                text_chars += sum(len(part.get('text', '')) for part in content if isinstance(part, dict) and isinstance(part.get('text', ''), str))
        count('model_calls')
        log_event('model.call.start', model_call_id=call_id, model=self.model_name,
                  upstream_host=urlsplit(self.base_url).hostname,
                  max_output_tokens=self.settings.model_max_output_tokens,
                  protocol=self.protocol, streaming=bool(stream_sink.get()) or self.protocol == 'responses',
                  message_count=len(messages), text_chars=text_chars, history_json_chars=len(json.dumps(messages)), image_count=images,
                  tool_count=len(tools or []), tool_schema_chars=len(json.dumps(tools or [])),
                  read_timeout_seconds=self.settings.model_timeout_seconds)
        sink = usage_sink.get()
        if sink:
            sink({'type': 'usage', 'model_call_id': call_id, 'model': self.model_name,
                  'input_tokens': None, 'output_tokens': None, 'total_tokens': None, 'reported': False})
        outcome, extra = 'ok', {}
        try:
            result = await self._generate_impl(messages, tools)
            extra = {'output_chars': len(result.get('text', '')), 'tool_calls': len(result.get('tool_calls', []))}
            return result
        except BaseException as exc:
            outcome = 'cancelled' if isinstance(exc, asyncio.CancelledError) else 'error'
            extra = error_fields(exc)
            raise
        finally:
            count('model_duration_ms', round((perf_counter() - started) * 1000, 2))
            log_event('model.call.end', model_call_id=call_id, outcome=outcome,
                      duration_ms=round((perf_counter() - started) * 1000, 2),
                      **{key: value for key, value in metrics.items() if key != 'started'}, **extra)
            model_metrics.reset(token)
            sink = usage_sink.get()
            if sink:
                raw = metrics.get('usage', {})
                input_tokens = raw.get('input_tokens', raw.get('prompt_tokens'))
                output_tokens = raw.get('output_tokens', raw.get('completion_tokens'))
                total_tokens = raw.get('total_tokens')
                if total_tokens is None and input_tokens is not None and output_tokens is not None:
                    total_tokens = input_tokens + output_tokens
                sink({'type': 'usage', 'model_call_id': call_id, 'model': self.model_name,
                      'input_tokens': input_tokens, 'output_tokens': output_tokens, 'total_tokens': total_tokens,
                      'reported': input_tokens is not None and output_tokens is not None and total_tokens is not None})

    def _error_secrets(self, messages):
        secrets = [self.settings.model_api_key.get_secret_value()]
        for message in messages:
            content = message.get('content')
            # Short prompt fragments are not secrets; redacting them corrupts diagnostics.
            if isinstance(content, str) and len(content) >= 12:
                secrets.append(content)
            elif isinstance(content, list):
                for part in content:
                    if not isinstance(part, dict):
                        continue
                    if isinstance(part.get('text'), str) and len(part['text']) >= 12:
                        secrets.append(part['text'])
                    if part.get('type') == 'image_url':
                        secrets.append(part.get('image_url', {}).get('url', ''))
        return secrets

    async def _generate_impl(self, messages: list[dict], tools=None) -> dict:
        try:
            if self.protocol == 'responses':
                return await self._generate_responses(messages, tools)
            if stream_sink.get():
                return await self._generate_chat_stream(messages, tools)
            response = await self.client.post(
                f"{self.base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {self.settings.model_api_key.get_secret_value()}"},
                json={"model": self.model_name, **({"max_tokens": self.settings.model_max_output_tokens} if self.settings.model_max_output_tokens else {}),
                      "messages": [{k: v for k, v in message.items() if not k.startswith("_")} for message in messages],
                      **({"tools": tools, "tool_choice": "auto"} if tools else {})},
                timeout=model_request_timeout(self.settings),
            )
            await check_status(response, self._error_secrets(messages))
        except httpx.TimeoutException as exc:
            logger.warning("模型请求超时，异常类型=%s", type(exc).__name__)
            if isinstance(exc, httpx.ReadTimeout):
                raise ModelUnavailable("等待上游模型数据超时，可将 MODEL_TIMEOUT_SECONDS 设为 0 取消读取超时，修改后重启 Agent") from exc
            raise ModelUnavailable(f"模型连接或发送请求超时（{type(exc).__name__}），请检查模型服务网络与网关") from exc
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            hints = {
                400: "请检查模型名称及服务支持的请求参数",
                401: "模型密钥无效或已过期",
                403: "没有访问该模型的权限",
                404: "请检查 MODEL_BASE_URL 路径及 MODEL_NAME",
                429: "模型服务限流或额度不足，请稍后重试",
            }
            hint = hints.get(status, "请检查模型网关及上游服务状态")
            logger.warning("模型服务返回 HTTP %s", status)
            message = f"模型服务返回 HTTP {status}：{hint}"
            details = {**exc.response.extensions.get('agent_error_diagnostics', {}),
                       'error_message': message, 'upstream_http_status': status}
            raise ModelUnavailable(message, diagnostics=details) from exc
        except httpx.RequestError as exc:
            logger.warning("模型连接失败，异常类型=%s", type(exc).__name__)
            raise ModelUnavailable(
                f"无法连接模型服务（{type(exc).__name__}），请检查后端到 MODEL_BASE_URL 的网络、端口及代理配置"
            ) from exc

        try:
            body = response.json()
            record_usage(body.get("usage"))
            message = body["choices"][0]["message"]
            content = message.get("content") or ""
            calls = message.get("tool_calls") or []
            if not isinstance(content, str) or (not content.strip() and not calls):
                raise ValueError("empty model content")
            return {"text": content, "tool_calls": _parse_calls(calls)}
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            logger.warning("模型响应格式不兼容，异常类型=%s", type(exc).__name__)
            raise ModelUnavailable(
                "模型服务响应格式不兼容：需要非空的 choices[0].message.content 文本，请确认支持 Chat Completions 协议"
            ) from exc


    async def _generate_chat_stream(self, messages, tools=None):
        payload = {"model": self.model_name, "stream": True, "stream_options": {"include_usage": True}, **({"max_tokens": self.settings.model_max_output_tokens} if self.settings.model_max_output_tokens else {}),
                   "messages": [{k: v for k, v in m.items() if not k.startswith("_")} for m in messages],
                   **({"tools": tools, "tool_choice": "auto"} if tools else {})}
        async with self.client.stream(
            "POST", f"{self.base_url.rstrip('/')}/chat/completions",
            headers={"Authorization": f"Bearer {self.settings.model_api_key.get_secret_value()}"},
            json=payload, timeout=model_request_timeout(self.settings),
        ) as response:
            await check_status(response, self._error_secrets(messages))
            chunks, calls = [], {}
            finished = False
            stage = 'stream_event_shape'
            event_count = 0
            try:
                async for event in _sse_events(response):
                    event_count += 1
                    stage = 'stream_event_shape'
                    if not isinstance(event, dict):
                        raise ValueError('invalid event object')
                    if event.get("error"):
                        raise ModelUnavailable("模型流式生成失败，请检查上游服务")
                    choices = event.get("choices", [])
                    if not choices:
                        continue
                    choice = choices[0]
                    delta = choice.get("delta", {})
                    text = delta.get("content") or ""
                    if not isinstance(text, str):
                        raise ValueError("invalid text")
                    if text:
                        chunks.append(text)
                        emit_stream("delta", text=text)
                    stage = 'tool_fragment'
                    for part in delta.get("tool_calls") or []:
                        index = part["index"]
                        if type(index) is not int or not 0 <= index < 20:
                            raise ValueError("invalid tool index")
                        call = calls.setdefault(index, {"id": "", "function": {"name": "", "arguments": ""}})
                        call["id"] += part.get("id") or ""
                        for key in ("name", "arguments"):
                            call["function"][key] += part.get("function", {}).get(key) or ""
                    reason = choice.get("finish_reason")
                    if reason:
                        if reason not in ("stop", "tool_calls"):
                            raise ModelUnavailable("模型回复未完成，请缩小请求后重试")
                        finished = True
                if not finished:
                    raise ModelUnavailable("模型流式连接提前结束，请重试")
                text = "".join(chunks)
                parsed = _parse_calls([calls[i] for i in sorted(calls)])
                if not text.strip() and not parsed:
                    raise ModelResponseError('empty_response', '模型返回空响应', event_count=event_count)
                return {"text": text, "tool_calls": parsed}
            except (ValueError, KeyError, TypeError, AttributeError, IndexError) as exc:
                labels = {'stream_event_shape': '模型流事件结构不兼容', 'tool_fragment': '模型工具调用片段格式无效'}
                raise ModelResponseError(stage, labels[stage], event_count=event_count,
                                         exception_type=type(exc).__name__, tool_count=len(calls)) from exc

    async def _generate_responses(self, messages: list[dict], tools=None) -> dict:
        instructions = "\n\n".join(item["content"] for item in messages if item["role"] == "system")
        inputs = []
        for item in messages:
            if item["role"] == "system":
                continue
            if item["role"] == "tool":
                inputs.append({"type": "function_call_output", "call_id": item["tool_call_id"], "output": item["content"]})
            elif item.get("_response_items"):
                inputs.extend(item["_response_items"])
            else:
                if item.get("content"):
                    content = item['content']
                    if isinstance(content, list):
                        parts = []
                        for part in content:
                            if part['type'] == 'image_url':
                                parts.append({'type': 'input_image', 'image_url': part['image_url']['url']})
                            else:
                                parts.append({'type': 'input_text', 'text': part['text']})
                    else:
                        parts = [{"type": "output_text" if item["role"] == "assistant" else "input_text", "text": content}]
                    inputs.append({"role": item["role"], "content": parts})
                for call in item.get("tool_calls", []):
                    inputs.append({"type": "function_call", "call_id": call["id"], **call["function"]})
        payload = {
            "model": self.model_name, "instructions": instructions,
            "input": inputs, "stream": True, "store": False, **({"max_output_tokens": self.settings.model_max_output_tokens} if self.settings.model_max_output_tokens else {}),
            **({"include": ["reasoning.encrypted_content"]} if tools else {}),
            **({"tools": [{"type": "function", **tool["function"], "strict": False} for tool in tools], "tool_choice": "auto"} if tools else {}),
        }
        async with self.client.stream(
            "POST", f"{self.base_url.rstrip('/')}/responses",
            headers={
                "Authorization": f"Bearer {self.settings.model_api_key.get_secret_value()}",
                "Accept": "text/event-stream",
            },
            json=payload, timeout=model_request_timeout(self.settings),
        ) as response:
            await check_status(response, self._error_secrets(messages))
            chunks = []
            output_items = []
            try:
                async for event in _sse_events(response):
                    kind = event.get("type")
                    if kind in ("error", "response.failed", "response.incomplete"):
                        raise ModelUnavailable("模型流式生成失败或未完成，请检查上游服务状态并重试")
                    if kind == "response.output_item.done":
                        output_items.append(event["item"])
                    if kind == "response.output_text.delta":
                        chunks.append(event["delta"])
                        emit_stream("delta", text=event["delta"])
                    if kind == "response.completed":
                        result = event.get("response", {})
                        if result.get("status") in ("failed", "incomplete", "cancelled"):
                            raise ModelUnavailable("模型流式生成未完成，请重试")
                        output = result.get("output") or output_items
                        # 优先读取最终结果，避免与 delta 重复拼接；部分代理只在 delta 中提供正文。
                        final = "".join(
                            part["text"] for item in output
                            if item.get("type") == "message"
                            for part in item.get("content", []) if part.get("type") == "output_text"
                        )
                        text = final or "".join(chunks)
                        calls = _parse_calls([{
                            "id": item["call_id"], "type": "function",
                            "function": {"name": item["name"], "arguments": item["arguments"]},
                        } for item in output if item.get("type") == "function_call"])
                        if not text.strip() and not calls:
                            raise ValueError("empty response")
                        return {"text": text, "tool_calls": calls, "response_items": output}
            except (ValueError, KeyError, TypeError, AttributeError) as exc:
                raise ModelResponseError('responses_event_shape', '模型 Responses 流事件结构不兼容',
                                         exception_type=type(exc).__name__) from exc
            raise ModelUnavailable("模型流式连接提前结束，未收到 response.completed，请重试")


async def _sse_events(response: httpx.Response):
    """按 SSE 空行分帧，支持注释、多行 data 和跨网络块传输。"""
    data = []
    async for line in response.aiter_lines():
        if not line:
            if data:
                value = "\n".join(data)
                data = []
                if value != "[DONE]":
                    event = _decode_sse(value)
                    record_upstream_event(event)
                    yield event
        elif line.startswith("data:"):
            data.append(line[5:].removeprefix(" "))
    if data:
        value = "\n".join(data)
        if value != "[DONE]":
            event = _decode_sse(value)
            record_upstream_event(event)
            yield event


def _decode_sse(value):
    try:
        return json.loads(value)
    except json.JSONDecodeError as exc:
        raise ModelResponseError('sse_json', '模型流事件不是合法 JSON',
                                 length=len(value), line=exc.lineno, column=exc.colno) from exc


def _parse_calls(calls):
    if not isinstance(calls, list) or len(calls) > 20:
        raise ModelResponseError('tool_call_shape', '模型工具调用列表格式无效')
    parsed = []
    ids = set()
    for call in calls:
        try:
            call_id = call['id']
            function = call['function']
            raw = function['arguments']
            if not isinstance(raw, str):
                raise TypeError('arguments must be JSON text')
            try:
                args = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise ModelResponseError('tool_arguments_json', '模型工具参数不是合法 JSON',
                                         tool_index=len(parsed), length=len(raw), line=exc.lineno, column=exc.colno) from exc
            if not isinstance(call_id, str) or not call_id or call_id in ids or not isinstance(function['name'], str) or not function['name'] or not isinstance(args, dict):
                raise ValueError('invalid tool call')
        except (ValueError, KeyError, TypeError) as exc:
            raise ModelResponseError('tool_call_shape', '模型工具调用字段格式无效', tool_index=len(parsed), exception_type=type(exc).__name__) from exc
        ids.add(call_id)
        parsed.append({"id": call_id, "name": function["name"], "arguments": args})
    return parsed
