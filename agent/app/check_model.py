"""本地诊断：uv run python -m app.check_model。"""
import argparse
import asyncio

import httpx

from .editor_tools import TOOLS, READ_TOOLS
from .config import Settings
from .model import ChatModel, ModelUnavailable, model_request_timeout


async def main(model_override=None, protocol=None, test_tools=False):
    settings = Settings()
    if model_override:
        settings.model_name = model_override
    if protocol:
        settings.model_protocol = protocol
    if not settings.model_configured:
        print("请在 agent/.env 配置 MODEL_BASE_URL、MODEL_NAME、MODEL_API_KEY")
        return
    print(f"模型：{settings.model_name}；协议：{settings.resolved_model_protocol}")
    secret = settings.model_api_key.get_secret_value()
    async with httpx.AsyncClient(timeout=model_request_timeout(settings)) as client:
        try:
            response = await client.get(
                settings.model_base_url.rstrip("/") + "/models",
                headers={"Authorization": f"Bearer {secret}"},
            )
            print(f"GET /models：HTTP {response.status_code}")
            print(response.text.replace(secret, "[REDACTED]")[:4000])
        except httpx.RequestError as exc:
            print(f"查询模型列表失败：{type(exc).__name__}")
        try:
            result = await ChatModel(settings, client).generate([
                {"role": "system", "content": "你是一个助手，请简洁回答。"},
                {"role": "user", "content": "请只回复 OK"},
            ])
            print("模型调用成功：", result.replace(secret, "[REDACTED]")[:4000])
            if test_tools:
                tool_result = await ChatModel(settings, client).generate_tools([
                    {"role": "system", "content": "你是画布助手。请先调用 get_canvas_context 工具获取页面，不要凭空描述，也不要只返回文字。"},
                    {"role": "user", "content": "请读取当前画布。"},
                ], [tool for tool in TOOLS if tool['function']['name'] in READ_TOOLS])
                if tool_result['tool_calls']:
                    print("原生工具调用成功：", ', '.join(call['name'] for call in tool_result['tool_calls']))
                else:
                    print("模型返回了文本，但未发起工具调用；请检查模型/网关工具调用能力。")
        except ModelUnavailable as exc:
            print("调用失败：", exc)
            cause = exc.__cause__
            if isinstance(cause, httpx.HTTPStatusError):
                print(cause.response.text.replace(secret, "[REDACTED]")[:4000])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="检查模型网关路径与响应协议")
    parser.add_argument("--model", help="仅本次诊断使用的模型，不修改 .env")
    parser.add_argument("--protocol", choices=["auto", "chat-completions", "responses"])
    parser.add_argument("--tools", action="store_true", help="额外检查原生工具调用（仅请求读取工具，不修改画布）")
    args = parser.parse_args()
    asyncio.run(main(args.model, args.protocol, args.tools))
