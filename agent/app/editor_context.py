"""Pinned drawing context. Tool schemas and task state must survive chat compaction."""
import hashlib
import json


def document_signature(context):
    document = {'elements': context.get('elements', []), 'groups': [
        {key: value for key, value in group.items() if key != 'bounds'}
        for group in context.get('groups', [])]}
    return hashlib.sha256(json.dumps(document, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def query_signature(name, arguments):
    return name + ':' + json.dumps(arguments, sort_keys=True, ensure_ascii=False)


def capability_signature(request):
    return hashlib.sha256(json.dumps([cap.model_dump() for cap in request.capabilities], sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def resource_receipt(state):
    entries = state.get('read_cache', {}).values()
    templates = {entry['data']['id']: entry['data'].get('name', '') for entry in entries if entry['name'] == 'get_template'}
    copied = {item['target_id'] for item in state.get('outcomes', []) if item['tool_name'] == 'apply_template' and item.get('changed')}
    urls = set()

    for element in state['request'].canvas_context.get('elements', []):
        for child in element.get('children', []):
            props = child.get('props', {})
            if not isinstance(props, dict):
                continue
            sources = [props.get(key) for key in ('backgroundImage', 'imageSource', 'iconSource', 'avatarSource')]
            if isinstance(props.get('slides'), list):
                sources.extend(slide.get('image') for slide in props['slides'] if isinstance(slide, dict))
            urls.update(value for value in sources if isinstance(value, str) and value.startswith(('http://', 'https://')))
    images = []
    for entry in entries:
        if entry['name'] not in {'list_image_assets', 'search_image_assets', 'get_image_asset'}:
            continue
        data = entry['data']
        for asset in data.get('assets', [data.get('asset', {})]):
            if asset.get('url') in urls:
                images.append(asset.get('name') or asset['id'])
    groups = [('已套用模板', [name for key, name in templates.items() if key in copied]),
              ('已读取但未套用的模板', [name for key, name in templates.items() if key not in copied]),
              ('当前画布引用的检索图片', images)]
    return ''.join('\n' + label + '：' + '、'.join(list(dict.fromkeys(names))[:8]) for label, names in groups if names)


def pinned_context(state, remaining):
    cache = state.get('read_cache', {})
    capabilities, assets, layouts, layout_catalog = {}, {}, {}, []
    for entry in cache.values():
        data, name = entry['data'], entry['name']
        if name == 'get_component_capabilities':
            capabilities.update((cap['type'], cap) for cap in data)
        elif name in {'list_image_assets', 'search_image_assets', 'get_image_asset'}:
            for asset in data.get('assets', [data['asset']] if 'asset' in data else []):
                assets[(asset.get('collection_slug'), asset['id'])] = asset
        elif name == 'get_layout_preset':
            layouts[data['id']] = data
        elif name == 'list_layout_presets':
            layout_catalog = data
    return {
        'original_goal': state.get('original_goal', state['request'].messages[-1].content),
        'visual_analysis': state.get('visual_analysis', ''),
        'plan': state.get('plan'), 'remaining': remaining,
        'canvas': state['request'].canvas_context,
        'capabilities_by_type': capabilities, 'assets': list(assets.values()), 'layouts': list(layouts.values()),
        'layout_catalog': layout_catalog,
        'resource_discovery': [entry['data'] for entry in cache.values() if entry['name'] in {'get_template', 'search_templates', 'list_image_catalog'}][-4:],
        'outcomes': state.get('outcomes', []), 'retry_scope': state.get('retry_scope', []),
        'content_required': state.get('content_required', False),
        'instruction': ('先完成未执行目标。已缓存的能力和素材无需重复查询；布局骨架不等于内容完成。'
                        '保留原图的所有区域和数据，不添加原图没有的图表。'),
    }
