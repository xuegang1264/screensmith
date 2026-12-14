"""Tool catalog, write validation and deletion resolution."""
import re

from .asset_tools import ASSET_SCHEMAS, ASSET_TOOLS
from .editor_protocol import CanvasPlan, Clarification, DeleteArguments, UpdateArguments, write_arguments
from .schema_validation import validator_for


def deletion_ids(context, target_id, scope=None):
    """Resolve a real element/group without cascading layout-section metadata."""
    elements = {item['instanceId']: item for item in context.get('elements', [])}
    groups = {group['id']: group for group in context.get('groups', [])}
    seen = set()

    def members(group_id):
        if group_id in seen:
            return []
        seen.add(group_id)
        group = groups[group_id]
        return [member['elementId'] for member in group.get('members', [])] + [
            element_id for child in groups.values() if child.get('parentId') == group_id
            for element_id in members(child['id'])]

    ids = list(dict.fromkeys([target_id] if target_id in elements else members(target_id) if target_id in groups else []))
    if not ids or any(element_id not in elements for element_id in ids):
        raise ValueError('目标组件或组合不存在于当前页面')
    allowed = context.get('selectedElementIds', []) if scope is None else scope
    if allowed and any(element_id not in allowed for element_id in ids):
        raise ValueError('删除目标超出本轮初始选区，不允许删除选区外组件')
    if any(elements[element_id].get('semanticRole') == 'page-background'
           or elements[element_id].get('layout', {}).get('draggable') is False for element_id in ids):
        raise ValueError('不能删除锁定组件或页面背景，请先在编辑器解锁或处理背景')
    return ids


MAX_PAGE_ROUNDS = 24
MAX_PAGE_BATCHES = 12
MAX_READ_ONLY_ROUNDS = 8

TEMPLATE_READS = {'search_templates', 'get_template'}
READ_TOOLS = {'list_layout_presets', 'get_layout_preset', 'plan_canvas', 'get_canvas_context', 'get_component_capabilities', *ASSET_SCHEMAS, *TEMPLATE_READS}
WRITE_TOOLS = {'apply_template', 'apply_layout_preset', 'add_component', 'delete_component', 'update_component_style', 'update_component_settings', 'update_component_layout', 'update_composition_settings', 'update_composition_layout'}
TOOLS = [
    {'type': 'function', 'function': {'name': name, 'description': description, 'parameters': schema}}
    for name, description, schema in [
        ('get_canvas_context', '读取当前页面组件、实例 ID、选中状态和逻辑坐标。仅返回本次请求快照。', {'type': 'object', 'properties': {}, 'additionalProperties': False}),
        ('search_templates', '在当前账号的模板菜单中按名称、描述、标签搜索，返回少量候选；只读。', {'type': 'object', 'properties': {'query': {'type': 'string', 'maxLength': 100}}, 'required': ['query'], 'additionalProperties': False}),
        ('get_template', '读取候选模板的组件、位置、配色与标题摘要，不套用。offset可翻页。', {'type': 'object', 'properties': {'id': {'type': 'string', 'pattern': '^[a-f0-9]{32}$'}, 'offset': {'type': 'integer', 'minimum': 0, 'maximum': 1000}}, 'required': ['id'], 'additionalProperties': False}),
        ('list_layout_presets', '查询内置布局目录、适用场景及分区概要。无匹配模板或需要重新布局时选择骨架。', {'type': 'object', 'properties': {}, 'additionalProperties': False}),
        ('get_layout_preset', '读取指定布局的完整区域和内部元素定义。坐标为60×100，按当前画布计算5px间距。', {'type': 'object', 'properties': {'layout_id': {'type': 'string'}}, 'required': ['layout_id'], 'additionalProperties': False}),
        ('get_component_capabilities', '读取组件分类 category、创建方式 creation_mode 以及样式和内容 JSON Schema。可用 component_types 只查询相关类型；修改前先查询，不要猜属性。', {'type': 'object', 'properties': {'component_types': {'type': 'array', 'items': {'type': 'string'}, 'minItems': 1, 'maxItems': 100, 'uniqueItems': True}}, 'additionalProperties': False}),
        ('plan_canvas', '整屏绘制前登记分区计划。mode=draw，sections列出各区域和将执行的工具及目标ID；新增用稳定请求引用，修改用已有真实ID。登记不是修改。不得缩减已有计划来伪装完成。纯分析mode=analysis。', CanvasPlan.model_json_schema()),
        ('ask_user', '当目标、范围或关键参数无法从上下文确定时向用户提出一个具体问题，可提供选项。等待回答后再修改；不要与修改工具同时调用。用户已明确授权自由设计时无需机械确认。', Clarification.model_json_schema()),
        ('delete_component', '真正删除当前页组件或整个组合。targets 仅需 id（真实实例ID或组ID），不需要 patch；删除组会移除其全部后代成员。必须独占批次，一个调用可列多个目标，每批可一次撤销。有初始选区时只能删除该选区内成员；不级联删除布局分区内容，拒绝锁定组件和页面背景。仅在用户明确要求删除或替换时使用；替换时先完成并核对替代内容，不能用隐藏或清空文字冒充删除。返回 deleted_ids 和最新画布。', DeleteArguments.model_json_schema()),
        *[(name, description, {
            'type': 'object', 'properties': {'targets': {'type': 'array', 'minItems': 1, 'maxItems': 100,
                'items': {'type': 'object', 'properties': {'id': {'type': 'string', **({'pattern': '^[a-zA-Z0-9_-]{1,64}$'} if name == 'add_component' else {})}, 'patch': {'type': 'object'}},
                          'required': ['id', 'patch'], 'additionalProperties': False}}},
            'required': ['targets'], 'additionalProperties': False,
        }) for name, description in [
            ('apply_template', '仅用户要求套用或基于模板制作时使用；将已读取的模板实例化为独立副本，限空页，独占批次，target.id为模板ID，patch={}。参考风格不能调用本工具。'),
            ('apply_layout_preset', '应用内置布局到当前页。必须独占批次且targets仅一项，id为预设ID，patch={mode:empty}用于空页；仅用户明确授权替换或重建整页时用mode=replace。整体可撤销。成功后读取新画布真实ID，再填充标题、图片与样式，不重复创建骨架。'),
            ('add_component', '新增基础元素、组合模板或功能组件。targets[].id 是本次新增请求的唯一引用（1–64位字母数字下划线短横线），不是已有实例ID。patch 必填 componentType、layout（x/y/w/h，60×100逻辑坐标），可选 name、style、settings；按该类型 style_schema/settings_schema 校验。creation_mode=composition 的指标卡、排行榜、用户信息展开为基础组合；interactive-container 的标签页、轮播保留交互并展开内部元素；element 创建单元素。group 仅用于编辑已有组，不能新增。成功结果 items[].created_ids 为真实成员ID，后续读取新画布后按真实成员ID或组ID编辑。'),
            ('update_component_style', '修改已有组件的样式。纯色背景基础组件使用 fill，其他组件使用 backgroundColor；所有组件的渐变背景使用 backgroundGradient；Element Plus 精细外观使用 ep 字段，高级覆盖使用受限 customCss。所有属性必须符合 style_schema。'),
            ('update_composition_settings', '修改基础组合的数据和交互设置，目标 id 使用 groups 中的组 ID；按 composition:类型 的 settings_schema 校验。进度百分比、排行榜排序及重复行由前端联动更新，不要单独伪造计算文字。'),
            ('update_composition_layout', '修改基础组合的 mode/direction/gap/padding/align 自动布局规则；目标为组 ID，按 composition:类型 的 style_schema 校验。'),
            ('update_component_settings', '修改已有组件内容配置，属性必须符合 settings_schema。'),
            ('update_component_layout', '修改位置尺寸旋转，仅允许 x/y/w/h/rotation。60×100 逻辑单位，不得越界，不可移动锁定组件。'),
        ]],
    ]
]

TOOLS.extend(ASSET_TOOLS)
TOOL_SCHEMAS = {tool['function']['name']: tool['function']['parameters'] for tool in TOOLS}

def validate_write(call, request, deletion_scope=None):
    args = write_arguments(call)
    elements = {item['instanceId']: item for item in request.canvas_context.get('elements', [])}
    capabilities = {item.type: item for item in request.capabilities}
    for target in args.targets:
        if call['name'] == 'apply_template':
            if target.patch or not re.fullmatch('[a-f0-9]{32}', target.id) or elements:
                raise ValueError('套用模板只允许空页、真实模板 ID 和空 patch')
            continue
        if call['name'] == 'delete_component':
            deletion_ids(request.canvas_context, target.id, deletion_scope)
            continue
        if call['name'] == 'apply_layout_preset':
            validator_for({'type': 'object', 'properties': {'mode': {'enum': ['empty', 'replace']}}, 'required': ['mode'], 'additionalProperties': False}).validate(target.patch)
            if not any(preset.get('id') == target.id for preset in request.layout_presets):
                raise ValueError('布局预设不存在')
            if target.patch['mode'] == 'empty' and request.canvas_context.get('elements'):
                raise ValueError('当前页面已有内容，不能按空页应用布局')
            continue
        if call['name'] == 'add_component':
            if not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', target.id):
                raise ValueError('新增请求 id 格式无效')
            patch = target.patch
            validator_for({
                'type': 'object', 'required': ['componentType', 'layout'],
                'properties': {
                    'componentType': {'type': 'string'},
                    'name': {'type': 'string', 'minLength': 1, 'maxLength': 80, 'pattern': r'\S'},
                    'layout': {'type': 'object', 'required': ['x', 'y', 'w', 'h'],
                        'properties': {key: {'type': 'number'} for key in ('x', 'y', 'w', 'h')}, 'additionalProperties': False},
                    'style': {'type': 'object'}, 'settings': {'type': 'object'},
                }, 'additionalProperties': False,
            }).validate(patch)
            capability = capabilities.get(patch['componentType'])
            if not capability or capability.type.startswith('composition:') or capability.creation_mode == 'group':
                raise ValueError('新增组件类型不存在于当前组件目录')
            x, y, w, h = (patch['layout'][key] for key in ('x', 'y', 'w', 'h'))
            if not (0 <= x and 0 <= y and .1 <= w <= 60 and .1 <= h <= 100 and x+w <= 60 and y+h <= 100):
                raise ValueError('新增组件布局超出60×100画布')
            for key, schema in [('style', capability.style_schema), ('settings', capability.settings_schema)]:
                value = patch.get(key, {})
                if value and not schema.get('properties'):
                    raise ValueError(f'该组件不支持{key}配置')
                validator_for(schema).validate(value)
            continue
        if call['name'] in {'update_composition_settings', 'update_composition_layout'}:
            group = next((group for group in request.canvas_context.get('groups', []) if group.get('id') == target.id), None)
            descriptor = (group or {}).get('composition')
            if not descriptor:
                raise ValueError('目标组合不存在或组合成员不完整')
            capability = capabilities.get(f"composition:{descriptor.get('type')}")
            if not capability:
                raise ValueError('目标组合没有声明编辑能力')
            schema = capability.settings_schema if call['name'] == 'update_composition_settings' else capability.style_schema
            validator_for(schema).validate(target.patch)
            continue
        module = elements.get(target.id)
        if not module:
            raise ValueError('目标组件不存在于当前页面')
        # 与 Web 的排行数据绑定保持一致；类型级能力不能表达成员级只读字段。
        if call['name'] == 'update_component_settings':
            for group in request.canvas_context.get('groups', []):
                descriptor = group.get('composition') or {}
                if descriptor.get('type') != 'ranking-list':
                    continue
                member = next((m for m in group.get('members', []) if m.get('elementId') == target.id), None)
                part = (member or {}).get('part', '')
                if part.startswith('row:') and part.endswith(':progress') and {'value', 'total', 'unit'} & target.patch.keys():
                    raise ValueError('排名进度条的 value/total/unit 由排行榜数据计算，请使用 update_composition_settings 修改所属组的数据')
        capability = capabilities.get(module.get('componentType'))
        if not capability:
            raise ValueError('目标组件没有声明编辑能力')
        if call['name'] == 'update_component_layout':
            layout = module.get('layout', {})
            if module.get('semanticRole') == 'page-background' or layout.get('draggable') is False:
                raise ValueError('不能调整锁定组件的布局')
            if layout.get('resizable') is False and any(k in target.patch for k in ('w', 'h')):
                raise ValueError('组件不允许调整尺寸')
            validator_for({'type': 'object', 'properties': {key: {'type': 'number'} for key in ('x', 'y', 'w', 'h', 'rotation')}, 'additionalProperties': False}).validate(target.patch)
            combined = {**layout, **target.patch}
            x, y, w, h = [combined[key] for key in ('x', 'y', 'w', 'h')]
            if not (0 <= x and 0 <= y and .1 <= w <= 60 and .1 <= h <= 100 and x+w <= 60 and y+h <= 100):
                raise ValueError('组件布局超出画布')
        else:
            schema = capability.style_schema if call['name'] == 'update_component_style' else capability.settings_schema
            if not schema or not schema.get('properties'):
                raise ValueError('该组件不支持此类修改')
            validator_for(schema).validate(target.patch)


