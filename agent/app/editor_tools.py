"""Compatibility facade for the editor protocol, catalog, graph and service.

New code should import from the specific module. This facade keeps the public
surface stable for existing callers and tests.
"""
from .editor_catalog import (
    MAX_PAGE_BATCHES,
    MAX_PAGE_ROUNDS,
    MAX_READ_ONLY_ROUNDS,
    READ_TOOLS,
    TEMPLATE_READS,
    TOOL_SCHEMAS,
    TOOLS,
    WRITE_TOOLS,
    deletion_ids,
    validate_write,
)
from .editor_graph import EditState, build_editor_graph
from .editor_protocol import (
    CanvasPlan,
    Clarification,
    ClarificationAnswer,
    DeleteArguments,
    DeleteTarget,
    EditRequest,
    EditResponse,
    EditorCapability,
    PlannedTarget,
    PlanSection,
    ResumeRequest,
    TargetPatch,
    TargetResult,
    ToolCall,
    ToolResult,
    UpdateArguments,
    canonical_add_ref,
    write_arguments,
)
from .editor_service import EditorService, SessionError

__all__ = [
    'MAX_PAGE_BATCHES', 'MAX_PAGE_ROUNDS', 'MAX_READ_ONLY_ROUNDS',
    'READ_TOOLS', 'TEMPLATE_READS', 'TOOL_SCHEMAS', 'TOOLS', 'WRITE_TOOLS',
    'CanvasPlan', 'Clarification', 'ClarificationAnswer', 'DeleteArguments',
    'DeleteTarget', 'EditRequest', 'EditResponse', 'EditState', 'EditorCapability',
    'EditorService', 'PlannedTarget', 'PlanSection', 'ResumeRequest',
    'SessionError', 'TargetPatch', 'TargetResult', 'ToolCall', 'ToolResult',
    'UpdateArguments', 'build_editor_graph', 'canonical_add_ref',
    'deletion_ids', 'validate_write', 'write_arguments',
]
