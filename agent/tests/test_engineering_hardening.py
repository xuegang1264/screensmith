import asyncio
from contextlib import suppress
from pathlib import Path
from time import monotonic

import pytest
from pydantic import ValidationError

from app.config import Settings
from app.editor_catalog import TOOL_SCHEMAS, TOOLS
from app.editor_protocol import (
    ClarificationAnswer,
    EditRequest,
    ResumeRequest,
    TargetPatch,
    ToolCall,
)
from app.editor_service import EditorService
from app.model import ChatModel
from app.schema_validation import validator_for


def edit_payload(**overrides):
    return {
        'messages': [{'role': 'user', 'content': '修改标题'}],
        'context_token': 'token-1',
        'canvas_context': {'pageId': 'page-1', 'elements': []},
        'capabilities': [{'type': 'text', 'settings_schema': {}, 'style_schema': {}}],
        **overrides,
    }


def test_validator_cache_reuses_compiled_schema():
    schema = {'type': 'object', 'properties': {'color': {'type': 'string'}}, 'additionalProperties': False}
    first = validator_for(schema)
    assert validator_for(dict(schema)) is first
    first.validate({'color': '#1677ff'})
    with pytest.raises(Exception):
        first.validate({'color': 1})


def test_edit_request_rejects_oversized_payloads():
    with pytest.raises(ValidationError):
        EditRequest.model_validate(edit_payload(canvas_context={'pad': 'x' * 2_000_001}))
    with pytest.raises(ValidationError):
        EditRequest.model_validate(edit_payload(capabilities=[{
            'type': 'text',
            'settings_schema': {'type': 'object', 'properties': {'x': {'description': 'x' * 2_000_001}}},
        }]))
    with pytest.raises(ValidationError):
        EditRequest.model_validate(edit_payload(layout_presets=[{'pad': 'x' * 500_001}]))


def test_resume_and_clarification_reject_oversized_context():
    with pytest.raises(ValidationError):
        ResumeRequest.model_validate({
            'results': [{'tool_call_id': 'c1', 'ok': True, 'message': 'ok'}],
            'canvas_context': {'pad': 'x' * 2_000_001},
        })
    with pytest.raises(ValidationError):
        ClarificationAnswer.model_validate({
            'clarification_id': 'q1', 'answer': '整个页面',
            'canvas_context': {'pad': 'x' * 2_000_001},
        })


def test_tool_arguments_and_patch_have_size_limits():
    with pytest.raises(ValidationError):
        ToolCall.model_validate({
            'id': 'call-1', 'name': 'add_component',
            'arguments': {'targets': [{'id': 'new-1', 'patch': {'pad': 'x' * 500_001}}]},
        })
    with pytest.raises(ValidationError):
        TargetPatch(id='title-1', patch={'pad': 'x' * 50_001})


def test_tool_schemas_cover_the_whole_catalog():
    assert set(TOOL_SCHEMAS) == {tool['function']['name'] for tool in TOOLS}


async def test_cleanup_loop_expires_idle_sessions_without_a_new_request():
    service = EditorService(model=None)
    service.sessions['old'] = {'created': monotonic() - 601, 'lock': asyncio.Lock()}
    task = asyncio.create_task(service.cleanup_loop(0))
    await asyncio.sleep(0.01)
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task
    assert 'old' not in service.sessions


def test_error_redaction_ignores_short_prompt_text():
    model = ChatModel(Settings(_env_file=None), None)
    secrets = model._error_secrets([
        {'role': 'user', 'content': '好'},
        {'role': 'user', 'content': '这是一段足够长的用户提示文本'},
    ])
    assert '好' not in secrets
    assert '这是一段足够长的用户提示文本' in secrets


def test_env_file_is_resolved_from_package_directory():
    env_file = Path(Settings.model_config['env_file']).resolve()
    assert env_file == Path(__file__).resolve().parents[1] / '.env'
