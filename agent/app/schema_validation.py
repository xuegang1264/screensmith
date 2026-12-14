"""Cached JSON Schema validators shared by the generate and edit flows."""
import json
from functools import lru_cache

from jsonschema import Draft202012Validator


@lru_cache(maxsize=512)
def _compile(schema_json: str) -> Draft202012Validator:
    return Draft202012Validator(json.loads(schema_json))


def validator_for(schema: dict) -> Draft202012Validator:
    """Compile once per distinct schema instead of once per target/operation."""
    return _compile(json.dumps(schema, sort_keys=True, ensure_ascii=False, separators=(',', ':')))
