"""Server-side model discovery using the configured gateway and credentials."""
import httpx

from .config import Settings
from .upstream_errors import check_status


class ModelCatalog:
    def __init__(self, settings: Settings, client: httpx.AsyncClient) -> None:
        self.settings = settings
        self.client = client

    async def list_models(self) -> dict:
        default = self.settings.model_name
        configured = set(self.settings.model_routes)
        if default:
            configured.add(default)
        result = {'default_model': default, 'models': [{'id': name} for name in sorted(configured)], 'warning': ''}
        if not self.settings.model_base_url or not self.settings.model_api_key.get_secret_value():
            result['warning'] = '模型服务尚未配置'
            return result
        secret = self.settings.model_api_key.get_secret_value()
        try:
            response = await self.client.get(
                self.settings.model_base_url.rstrip('/') + '/models',
                headers={'Authorization': f'Bearer {secret}', 'Accept': 'application/json'},
                timeout=15, follow_redirects=False,
            )
            await check_status(response, [secret])
            if response.is_redirect:
                raise ValueError('redirect')
            body = response.json()
            entries = body.get('data', body.get('models')) if isinstance(body, dict) else body
            if not isinstance(entries, list):
                raise ValueError('invalid list')
            ids = {entry if isinstance(entry, str) else entry.get('id') or entry.get('name')
                   for entry in entries if isinstance(entry, (str, dict))
                   and (isinstance(entry, str) or isinstance(entry.get('id') or entry.get('name'), str))}
            ids = {name for name in ids if name and len(name) <= 200 and not any(c.isspace() for c in name) and secret not in name}
            ids.update(configured)
            result['models'] = [{'id': name} for name in sorted(ids)]
            if not entries:
                result['warning'] = '网关未返回模型，保留已配置模型'
        except httpx.HTTPStatusError as exc:
            result['warning'] = f'获取模型列表失败（HTTP {exc.response.status_code}），保留已配置模型'
        except (httpx.RequestError, ValueError, TypeError):
            result['warning'] = '暂时无法获取模型列表，保留已配置模型'
        return result
