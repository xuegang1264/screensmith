"""Redacted JSON diagnostics for HTTP requests, graph nodes, tools and upstream calls."""
import asyncio
import json
import logging
import re
import threading
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import datetime, timezone
from functools import wraps
from inspect import iscoroutinefunction
from logging.handlers import RotatingFileHandler
from pathlib import Path
from time import perf_counter
from uuid import uuid4


logger = logging.getLogger('canvas_agent')
phase_context = ContextVar('agent_log_phase', default='')
trace_context = ContextVar('agent_log_trace', default=None)
_file_generation = 0
_conversation_generations: dict[str, int] = {}


@dataclass
class RequestTrace:
    request_id: str
    session_id: str = ''
    conversation_id: str = ''
    turn_id: str = ''
    conversation_generation: int | None = None
    log_generation: int | None = None
    outcome: str = 'ok'
    counts: dict = field(default_factory=dict)


class JsonFormatter(logging.Formatter):
    def format(self, record):
        payload = getattr(record, 'payload', None)
        if payload is None:
            payload = {'message': record.getMessage()}
        return json.dumps({'timestamp': datetime.fromtimestamp(record.created, timezone.utc).isoformat(),
                           'level': record.levelname, **payload}, ensure_ascii=False)


class ConversationFileHandler(RotatingFileHandler):
    active_conversation_id = ''

    def emit(self, record):
        # Handler.handle already holds its lock: an old queued record cannot pass a reset.
        generation = getattr(record, 'log_generation', None)
        conversation_id = getattr(record, 'conversation_id', '')
        conversation_generation = getattr(record, 'conversation_generation', None)
        current = _conversation_generations.get(conversation_id, 0)
        if ((not self.active_conversation_id or conversation_id == self.active_conversation_id)
                and (generation is None or generation == _file_generation)
                and (conversation_generation is None or conversation_generation == current)):
            super().emit(record)


class ConversationDirectoryHandler(logging.Handler):
    """每个 conversation_id 独立一个滚动文件，页面之间互不覆盖。"""
    def __init__(self, directory, max_bytes, backup_count, encoding='utf-8'):
        super().__init__()
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)
        self.max_bytes = max_bytes
        self.backup_count = backup_count
        self.encoding = encoding
        self._handlers = {}
        self._active = set()
        self._lock = threading.RLock()

    def _handler(self, conversation_id):
        with self._lock:
            handler = self._handlers.get(conversation_id)
            if handler is None:
                path = self.directory / f'{conversation_id}.jsonl'
                handler = RotatingFileHandler(path, maxBytes=self.max_bytes,
                                              backupCount=self.backup_count, encoding=self.encoding)
                handler.setFormatter(JsonFormatter())
                self._handlers[conversation_id] = handler
            return handler

    def ensure(self, conversation_id):
        if not conversation_id:
            return
        with self._lock:
            self._active.add(conversation_id)
            (self.directory / f'{conversation_id}.jsonl').touch()
            self._handler(conversation_id)

    def remove(self, conversation_id):
        with self._lock:
            self._active.discard(conversation_id)
            handler = self._handlers.pop(conversation_id, None)
            if handler is not None:
                handler.close()
            for index in range(self.backup_count + 1):
                suffix = '' if index == 0 else f'.{index}'
                (self.directory / f'{conversation_id}.jsonl{suffix}').unlink(missing_ok=True)

    def emit(self, record):
        conversation_id = getattr(record, 'conversation_id', '')
        if not conversation_id:
            return
        generation = getattr(record, 'conversation_generation', None)
        with self._lock:
            if conversation_id not in self._active:
                return
            if generation is not None and generation != _conversation_generations.get(conversation_id, 0):
                return
            self._handler(conversation_id).handle(record)

    def close(self):
        with self._lock:
            for handler in self._handlers.values():
                handler.close()
            self._handlers.clear()
        super().close()


def conversation_generation(conversation_id: str) -> int:
    return _conversation_generations.get(conversation_id, 0)


def start_conversation_log(conversation_id: str):
    """An empty Web conversation owns a fresh file; retries must not erase its records."""
    handlers = [handler for handler in logger.handlers if isinstance(handler, ConversationFileHandler)]
    if handlers and all(handler.active_conversation_id == conversation_id for handler in handlers):
        _ensure_conversation_log(conversation_id)
        return _file_generation, False
    generation = reset_user_log()
    for handler in handlers:
        handler.active_conversation_id = conversation_id
    _ensure_conversation_log(conversation_id)
    return generation, True


def _ensure_conversation_log(conversation_id: str):
    for handler in logger.handlers:
        if isinstance(handler, ConversationDirectoryHandler):
            handler.ensure(conversation_id)


def delete_conversation_log(conversation_id: str):
    """删除页面时同时删除该对话的独立日志文件和聚合日志中的对应行。"""
    return reset_user_log(conversation_id)


def reset_user_log(conversation_id: str | None = None):
    global _file_generation
    if conversation_id is None:
        _file_generation += 1
    else:
        _conversation_generations[conversation_id] = _conversation_generations.get(conversation_id, 0) + 1
    for handler in logger.handlers:
        if isinstance(handler, ConversationDirectoryHandler):
            if conversation_id is not None:
                handler.remove(conversation_id)
            continue
        if not isinstance(handler, ConversationFileHandler):
            continue
        handler.acquire()
        try:
            if handler.stream:
                handler.flush()
            if conversation_id is None:
                if handler.stream:
                    handler.stream.seek(0)
                    handler.stream.truncate(0)
                for index in range(1, handler.backupCount + 1):
                    Path(f'{handler.baseFilename}.{index}').unlink(missing_ok=True)
            else:
                # Only an explicit clear removes this conversation. Keep other tabs and legacy logs.
                for index in range(handler.backupCount + 1):
                    path = Path(handler.baseFilename if index == 0 else f'{handler.baseFilename}.{index}')
                    if not path.exists():
                        continue
                    kept = []
                    for line in path.read_text(encoding='utf-8').splitlines(keepends=True):
                        try:
                            belongs = json.loads(line).get('conversation_id') == conversation_id
                        except (ValueError, AttributeError):
                            belongs = False
                        if not belongs:
                            kept.append(line)
                    if index and not kept:
                        path.unlink()
                    else:
                        path.write_text(''.join(kept), encoding='utf-8')
                if handler.stream:
                    handler.stream.seek(0, 2)
        finally:
            handler.release()
    return _file_generation


def configure_logging(settings):
    """Own only our handlers; leave Uvicorn/root logging untouched."""
    handlers = [logging.StreamHandler()]
    if settings.agent_log_file:
        path = Path(settings.agent_log_file)
        path.parent.mkdir(parents=True, exist_ok=True)
        handlers.append(ConversationFileHandler(path, maxBytes=settings.agent_log_max_bytes,
                                           backupCount=settings.agent_log_backups, encoding='utf-8'))
    log_dir = settings.agent_log_dir or (str(Path(settings.agent_log_file).parent / 'conversations') if settings.agent_log_file else '')
    if log_dir:
        handlers.append(ConversationDirectoryHandler(log_dir, max_bytes=settings.agent_log_max_bytes,
                                                     backup_count=settings.agent_log_backups, encoding='utf-8'))
    previous_level = logger.level
    previous_propagate = logger.propagate
    logger.propagate = False
    for handler in handlers:
        handler.setFormatter(JsonFormatter())
        logger.addHandler(handler)
    logger.setLevel(logging.INFO)

    def close():
        for handler in handlers:
            logger.removeHandler(handler)
            handler.close()
        logger.setLevel(previous_level)
        logger.propagate = previous_propagate
    return close


def log_event(event, **fields):
    trace = trace_context.get()
    payload = {'event': event}
    if trace:
        payload.update(request_id=trace.request_id, session_id=trace.session_id,
                       conversation_id=trace.conversation_id, turn_id=trace.turn_id)
    phase = phase_context.get()
    if phase:
        payload['phase'] = phase
    payload.update(fields)
    level = logging.ERROR if fields.get('outcome') == 'error' or event.endswith('.error') else logging.INFO
    logger.log(level, '', extra={'payload': payload, 'log_generation': trace.log_generation if trace else None,
                               'conversation_id': trace.conversation_id if trace else '',
                               'conversation_generation': trace.conversation_generation if trace else None})


def count(name, amount=1):
    trace = trace_context.get()
    if trace:
        trace.counts[name] = trace.counts.get(name, 0) + amount


def mark_outcome(outcome):
    trace = trace_context.get()
    if trace:
        trace.outcome = outcome


def error_fields(exc):
    # Only the model adapter may attach explicitly sanitized diagnostics. Never serialize arbitrary exceptions.
    fields = {'error_type': type(exc).__name__}
    if exc.__cause__:
        fields['cause_type'] = type(exc.__cause__).__name__
    response = getattr(exc, 'response', None) or getattr(exc.__cause__, 'response', None)
    if response is not None and isinstance(getattr(response, 'status_code', None), int):
        fields['upstream_http_status'] = response.status_code
    diagnostics = getattr(exc, 'log_diagnostics', {})
    allowed = {'error_message', 'upstream_http_status', 'upstream_error_body_truncated', 'upstream_error_code',
               'upstream_error_body_read_failed', 'upstream_error_type', 'upstream_error_message', 'upstream_request_id', 'upstream_retry_after',
               'upstream_limit_requests', 'upstream_remaining_requests', 'upstream_reset_requests',
               'upstream_limit_tokens', 'upstream_remaining_tokens', 'upstream_reset_tokens', 'upstream_429_reason'}
    fields.update({key: value for key, value in diagnostics.items() if key in allowed})
    code = getattr(exc, 'code', None)
    if code in {'sse_json', 'stream_event_shape', 'tool_fragment', 'tool_arguments_json', 'tool_call_shape', 'empty_response', 'responses_event_shape'}:
        fields['error_code'] = code
    return fields


@contextmanager
def node_span(name):
    token = phase_context.set(name)
    started = perf_counter()
    count('node_calls')
    log_event('agent.node.start', node=name)
    outcome, error = 'ok', {}
    try:
        yield
    except BaseException as exc:
        if type(exc).__name__ in {'GraphInterrupt', 'NodeInterrupt'}:
            outcome = 'paused'
        elif isinstance(exc, asyncio.CancelledError):
            outcome = 'cancelled'
        else:
            outcome = 'error'
        error = error_fields(exc)
        raise
    finally:
        log_event('agent.node.end', node=name, outcome=outcome,
                  duration_ms=round((perf_counter() - started) * 1000, 2), **error)
        phase_context.reset(token)


def observed_node(name, node):
    if iscoroutinefunction(node):
        @wraps(node)
        async def asynchronous(*args, **kwargs):
            with node_span(name):
                return await node(*args, **kwargs)
        return asynchronous

    @wraps(node)
    def synchronous(*args, **kwargs):
        with node_span(name):
            return node(*args, **kwargs)
    return synchronous


class RequestLoggingMiddleware:
    """Pure ASGI middleware measures the complete SSE body, including errors after HTTP 200."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http' or not scope.get('path', '').startswith('/api/agent/'):
            return await self.app(scope, receive, send)
        started = perf_counter()
        status, response_bytes = None, 0
        path = re.sub(r'(/api/agent/edit/)[^/]+(?=/(?:resume|answer)(?:/|$))', r'\1{session_id}', scope['path'])
        # Do not log arbitrary unmatched URLs or query strings.
        route = path if re.fullmatch(r'/api/agent/(?:conversations/(?:start|clear|delete)|models|chat|generate|edit(?:/\{session_id\}/(?:resume|answer))?)(?:/stream)?', path) else '/api/agent/unknown'
        headers = dict(scope.get('headers', []))

        def client_id(name):
            value = headers.get(name, b'').decode('ascii', errors='ignore')
            return value if re.fullmatch(r'[A-Za-z0-9_-]{1,100}', value) else ''

        conversation_id = client_id(b'x-conversation-id') or str(uuid4())
        turn_id = client_id(b'x-turn-id') or (str(uuid4()) if scope['method'] == 'POST' else '')
        generation = _file_generation
        conversation_generation = _conversation_generations.get(conversation_id, 0)
        session_id = ''
        match = re.fullmatch(r'/api/agent/edit/([^/]+)/(resume|answer)(?:/stream)?', scope['path'])
        if match:
            state = getattr(scope.get('app'), 'state', None)
            editor = getattr(state, 'editor', None)
            session = editor.sessions.get(match[1]) if editor else None
            if session:
                session_id = match[1]
                conversation_id = session.get('conversation_id', conversation_id)
                conversation_generation = session.get('conversation_generation', _conversation_generations.get(conversation_id, 0))
                generation = session.get('log_generation', generation)
                if match[2] == 'resume':
                    turn_id = session.get('turn_id', turn_id)
            else:
                # Unknown continuations cannot acquire ownership of current conversation logs.
                generation = -1
        trace = RequestTrace(str(uuid4()), session_id=session_id, conversation_id=conversation_id,
                             turn_id=turn_id, log_generation=generation,
                             conversation_generation=conversation_generation)
        token = trace_context.set(trace)
        log_event('agent.request.start', method=scope['method'], route=route, log_reset=False)

        async def traced_send(message):
            nonlocal status, response_bytes
            if message['type'] == 'http.response.start':
                status = message['status']
                message = {**message, 'headers': [*message.get('headers', []),
                                                 (b'x-request-id', trace.request_id.encode()),
                                                 (b'x-conversation-id', trace.conversation_id.encode()),
                                                 (b'x-turn-id', trace.turn_id.encode())]}
            elif message['type'] == 'http.response.body':
                response_bytes += len(message.get('body', b''))
            await send(message)

        try:
            await self.app(scope, receive, traced_send)
        except BaseException as exc:
            trace.outcome = 'cancelled' if isinstance(exc, asyncio.CancelledError) else 'error'
            log_event('agent.request.error', **error_fields(exc))
            raise
        finally:
            outcome = 'error' if status is not None and status >= 400 else trace.outcome
            log_event('agent.request.end', method=scope['method'], route=route, http_status=status,
                      outcome=outcome, duration_ms=round((perf_counter() - started) * 1000, 2),
                      response_bytes=response_bytes, **trace.counts)
            trace_context.reset(token)
