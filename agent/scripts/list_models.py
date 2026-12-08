"""读取 agent/.env，查询当前网关的模型目录；不输出密钥。"""
import asyncio
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import httpx


AGENT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AGENT_DIR))

from app.config import Settings
from app.upstream_errors import check_status


async def main() -> int:
    settings = Settings(_env_file=AGENT_DIR / '.env', agent_log_file='')
    base = settings.model_base_url.rstrip('/')
    secret = settings.model_api_key.get_secret_value()
    if not base or not secret:
        print('请在 agent/.env 中配置 MODEL_BASE_URL 和 MODEL_API_KEY。', file=sys.stderr)
        return 1

    parts = urlsplit(base)
    host = f'[{parts.hostname}]' if parts.hostname and ':' in parts.hostname else parts.hostname
    endpoint = urlunsplit((parts.scheme, f'{host}:{parts.port}' if parts.port else host,
                           parts.path.rstrip('/') + '/models', '', ''))
    print(f'查询地址：{endpoint}', flush=True)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(20, connect=5), follow_redirects=False) as client:
            response = await client.get(base + '/models', headers={
                'Authorization': f'Bearer {secret}', 'Accept': 'application/json',
            })
            await check_status(response, [secret])
            if response.is_redirect:
                print('服务返回重定向，请核对 Base URL；未向其他地址转发密钥。', file=sys.stderr)
                return 1
            body = response.json()
            items = body.get('data', body.get('models')) if isinstance(body, dict) else body
            if not isinstance(items, list):
                print('响应中未找到模型列表 data/models。', file=sys.stderr)
                return 1
            ids = [item if isinstance(item, str) else item.get('id') or item.get('name')
                   for item in items if isinstance(item, (str, dict))]
            ids = sorted({value.replace(secret, '[REDACTED]') for value in ids if isinstance(value, str) and value})
            print(f'模型目录共 {len(ids)} 个：')
            for model_id in ids:
                print(model_id)
            return 0
    except httpx.HTTPStatusError as exc:
        print(json.dumps({'http_status': exc.response.status_code,
                          **exc.response.extensions.get('agent_error_diagnostics', {})},
                         ensure_ascii=False), file=sys.stderr)
    except httpx.RequestError as exc:
        print(f'连接模型服务失败（{type(exc).__name__}），请检查当前网络是否能访问该内网地址。', file=sys.stderr)
    except (ValueError, TypeError):
        print('服务返回了无法解析的模型列表。', file=sys.stderr)
    return 1


if __name__ == '__main__':
    raise SystemExit(asyncio.run(main()))
