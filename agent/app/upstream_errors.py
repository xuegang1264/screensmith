"""Bounded, redacted upstream error diagnostics; never retain full response bodies."""
import asyncio
import json
import re

import httpx

MAX_ERROR_BYTES = 16384


def redact(value, secrets=(), limit=512):
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        return ''
    text = str(value)
    for secret in sorted((s for s in secrets if isinstance(s, str) and s), key=len, reverse=True):
        text = text.replace(secret, '[REDACTED]')
    text = re.sub(r'https?://[^\s<>"\']+', '[URL]', text, flags=re.I)
    text = re.sub(r'(?i)\bBearer\s+[^\s,;"\']+', 'Bearer [REDACTED]', text)
    text = re.sub(r'(?i)\b(?:sk-|sess-)[A-Za-z0-9_-]+', '[REDACTED]', text)
    text = re.sub(r'(?i)((?:api[_-]?key|authorization|access[_-]?token|password|secret)\s*["\']?\s*[:=]\s*["\']?)[^\s,;"\']+', r'\1[REDACTED]', text)
    return ' '.join(text.split())[:limit]


def classify_429(code, error_type, message):
    evidence = f'{code} {error_type} {message}'.lower()
    # Explicit provider evidence only: 429 alone does not establish a cause.
    for category, patterns in [
        ('quota_exhausted', ('insufficient_quota', 'quota_exceeded', 'quota exhausted', 'insufficient balance', 'credit balance', '额度不足', '余额不足', '欠费')),
        ('concurrency_limit', ('concurrency', 'concurrent', '并发')),
        ('token_rate_limit', ('tokens per minute', 'token rate', 'tpm', '每分钟token', '每分钟 token')),
        ('request_rate_limit', ('requests per minute', 'requests per second', 'rpm', 'rps', 'request rate', '请求频率')),
    ]:
        if any(pattern in evidence for pattern in patterns):
            return category
    return 'unknown'


def diagnostics(body, headers, status, secrets=()):
    result = {'upstream_error_body_truncated': len(body) > MAX_ERROR_BYTES}
    try:
        parsed = json.loads(body[:MAX_ERROR_BYTES])
    except (ValueError, UnicodeDecodeError):
        parsed = {}
    error = parsed.get('error', parsed) if isinstance(parsed, dict) else {}
    if not isinstance(error, dict):
        error = {}
    for source, target in [('code', 'upstream_error_code'), ('type', 'upstream_error_type'), ('message', 'upstream_error_message')]:
        value = redact(error.get(source, parsed.get(source) if isinstance(parsed, dict) else None), secrets)
        if value:
            result[target] = value
    for header, key in [
        ('x-request-id', 'upstream_request_id'), ('request-id', 'upstream_request_id'),
        ('x-dashscope-request-id', 'upstream_request_id'), ('x-amzn-requestid', 'upstream_request_id'),
        ('retry-after', 'upstream_retry_after'),
        ('x-ratelimit-limit-requests', 'upstream_limit_requests'),
        ('x-ratelimit-remaining-requests', 'upstream_remaining_requests'),
        ('x-ratelimit-reset-requests', 'upstream_reset_requests'),
        ('x-ratelimit-limit-tokens', 'upstream_limit_tokens'),
        ('x-ratelimit-remaining-tokens', 'upstream_remaining_tokens'),
        ('x-ratelimit-reset-tokens', 'upstream_reset_tokens'),
    ]:
        value = redact(headers.get(header), secrets, 160)
        if value and key not in result:
            result[key] = value
    if not result.get('upstream_request_id') and isinstance(parsed, dict):
        value = redact(parsed.get('request_id'), secrets, 160)
        if value:
            result['upstream_request_id'] = value
    if status == 429:
        result['upstream_429_reason'] = classify_429(result.get('upstream_error_code', ''), result.get('upstream_error_type', ''), result.get('upstream_error_message', ''))
    return result


async def check_status(response, secrets=()):
    if response.is_error:
        body = bytearray()
        read_failed = False

        async def read_body():
            async for chunk in response.aiter_bytes():
                body.extend(chunk[:MAX_ERROR_BYTES + 1 - len(body)])
                if len(body) > MAX_ERROR_BYTES:
                    break

        if response.is_stream_consumed:
            body = response.content[:MAX_ERROR_BYTES + 1]
        else:
            try:
                # A diagnostic body must not hide a known HTTP error behind an unlimited read.
                await asyncio.wait_for(read_body(), timeout=5)
            except (httpx.RequestError, asyncio.TimeoutError):
                read_failed = True
        details = diagnostics(body, response.headers, response.status_code, secrets)
        if read_failed:
            details['upstream_error_body_read_failed'] = True
        response.extensions['agent_error_diagnostics'] = details
    response.raise_for_status()
