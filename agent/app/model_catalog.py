"""Server-side model discovery using the configured gateway and credentials."""
import asyncio

import httpx

from .config import Settings
from .upstream_errors import check_status


class ModelCatalog:
    def __init__(self, settings: Settings, client: httpx.AsyncClient) -> None:
        self.settings = settings
        self.client = client
        self._discovered_routes: dict[str, tuple[str, str]] = {}

    def model_endpoint(self, model_name: str) -> tuple[str, str]:
        if model_name not in self.settings.model_routes and (endpoint := self._discovered_routes.get(model_name)):
            return endpoint
        return self.settings.model_endpoint(model_name)

    async def list_models(self) -> dict:
        result = {'default_model': self.settings.model_name, 'models': [], 'warning': ''}
        default_url = self.settings.model_base_url.rstrip('/')
        gateways = {default_url: None} if default_url else {}
        for model_name in sorted(self.settings.model_routes):
            endpoint = self.settings.model_endpoint(model_name)
            gateways.setdefault(endpoint[0], endpoint)
        secret = self.settings.model_api_key.get_secret_value()
        if not gateways or not secret:
            result['warning'] = '模型服务尚未配置'
            return result
        catalogs = await asyncio.gather(*(self._fetch_models(base_url, secret) for base_url in gateways))
        ids = set()
        warnings = []
        for endpoint, (discovered, warning) in zip(gateways.values(), catalogs, strict=True):
            if warning:
                warnings.append(warning)
            for name in discovered - ids:
                if endpoint is None:
                    self._discovered_routes.pop(name, None)
                else:
                    self._discovered_routes[name] = endpoint
            ids.update(discovered)
        result['models'] = [{'id': name} for name in sorted(ids)]
        if warnings:
            result['warning'] = '；'.join(dict.fromkeys(warnings))
            if ids and len(gateways) > 1:
                result['warning'] = '部分网关的模型目录不可用：' + result['warning']
        return result

    async def _fetch_models(self, base_url: str, secret: str) -> tuple[set[str], str]:
        try:
            response = await self.client.get(
                base_url + '/models',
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
            return ids, '' if ids else '网关未返回可用模型'
        except httpx.HTTPStatusError as exc:
            return set(), f'获取模型列表失败（HTTP {exc.response.status_code}）'
        except (httpx.RequestError, ValueError, TypeError):
            return set(), '暂时无法获取模型列表'
