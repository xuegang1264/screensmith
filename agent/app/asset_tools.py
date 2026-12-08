"""只读共享素材工具：固定访问 Go 服务，工具参数不接受 URL。"""
from urllib.parse import quote

import httpx
from pydantic import Field

from .schemas import StrictModel


class SearchAssets(StrictModel):
    query: str = Field(default='', max_length=200)
    category: str = Field(default='', max_length=64)
    collection_slug: str = Field(default='', max_length=64, pattern=r'^(|[a-z0-9][a-z0-9-]{0,63})$')
    limit: int = Field(default=8, ge=1, le=20)


class GetAsset(StrictModel):
    collection_slug: str = Field(pattern=r'^[a-z0-9][a-z0-9-]{0,63}$')
    asset_id: str = Field(min_length=1, max_length=128, pattern=r'^[^/\\?#\s]+$')


class ListAssets(StrictModel):
    collection_slug: str = Field(pattern=r'^[a-z0-9][a-z0-9-]{0,63}$')


class CatalogQuery(StrictModel):
    query: str = Field(default='', max_length=100)
    offset: int = Field(default=0, ge=0)


ASSET_SCHEMAS = {'search_image_assets': SearchAssets, 'get_image_asset': GetAsset, 'list_image_assets': ListAssets, 'list_image_catalog': CatalogQuery}
ASSET_TOOLS = [
    {'type': 'function', 'function': {'name': name, 'description': description,
                                   'parameters': ASSET_SCHEMAS[name].model_json_schema()}}
    for name, description in [
        ('list_image_catalog', '发现共享素材套装和用途分类的真实名称及标识。可按名称片段筛选，offset翻页。'),
        ('list_image_assets', '一次读取指定素材集的全部素材元数据（最多200项），用于整屏还原。优先使用本工具，避免逐图搜索；返回尺寸、真实URL及内嵌文字，可直接选用，无需重复查详情。'),
        ('search_image_assets', '搜索已登记的共享图片，返回真实 ID、套装、名称、描述、尺寸、用途和 URL。query 使用简短关键词；无结果可缩短关键词或清空筛选。category 和 collection_slug 使用 list_image_catalog 返回的标识，包括新建选项。'),
        ('get_image_asset', '按素材集和素材 ID 获取真实图片详情，选用前核对用途、尺寸、内嵌文字及 URL。不会读取私有用户素材，也不会修改画布。'),
    ]
]


class AssetTools:
    def __init__(self, client: httpx.AsyncClient, base_url: str):
        self.client = client
        self.base_url = base_url.rstrip('/')

    async def execute(self, name: str, arguments: dict):
        args = ASSET_SCHEMAS[name].model_validate(arguments)
        if name == 'list_image_catalog':
            path, params = '/api/collections/catalog', {}
        elif name == 'search_image_assets':
            path, params = '/api/collections/search', args.model_dump()
        elif name == 'list_image_assets':
            path, params = f'/api/collections/{args.collection_slug}/images', {}
        else:
            path = f'/api/collections/{args.collection_slug}/images/{quote(args.asset_id, safe="")}'
            params = {}
        try:
            response = await self.client.get(self.base_url + path, params=params, timeout=10, follow_redirects=False)
            if response.status_code == 404:
                raise ValueError('素材不存在，请重新搜索，不要编造地址')
            response.raise_for_status()
            try:
                data = response.json()
            except ValueError as exc:
                raise ValueError("素材服务响应格式无效") from exc
            if not isinstance(data, dict):
                raise ValueError("素材服务响应格式无效")
            if name == 'list_image_catalog':
                options = [{key: item[key] for key in ('kind', 'code', 'name')} for item in data['options']
                           if item.get('kind') in ('collection', 'category') and args.query.casefold() in item['name'].casefold()]
                return {'options': options[args.offset:args.offset + 50], 'total': len(options)}
            assets = data.get('assets') if name != 'get_image_asset' else [data.get('asset')]
            if not isinstance(assets, list) or len(assets) > (200 if name == 'list_image_assets' else 20):
                raise ValueError('素材服务响应格式无效')
            fields = {'id', 'collection_slug', 'name', 'description', 'category', 'subcategory',
                      'width', 'height', 'url', 'tags', 'usage', 'resizeMode', 'hasEmbeddedText', 'embeddedText'}
            result = []
            for asset in assets:
                if not isinstance(asset, dict) or not asset.get('id') or not isinstance(asset.get('url'), str) or not asset['url'].startswith(('http://', 'https://')):
                    raise ValueError('素材服务响应格式无效')
                result.append({key: value for key, value in asset.items() if key in fields})
            return {'assets': result} if name != 'get_image_asset' else {'asset': result[0]}
        except httpx.HTTPError as exc:
            raise ValueError('共享素材服务不可用，请检查 Go 服务、ASSET_SERVICE_BASE_URL 和数据库迁移；本工具未修改画布') from exc
        except (TypeError, KeyError, AttributeError) as exc:
            raise ValueError('素材服务响应格式无效') from exc
