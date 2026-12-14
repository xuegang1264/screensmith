from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


ModelProtocol = Literal['auto', 'chat-completions', 'responses']


class ModelRoute(BaseModel):
    model_config = ConfigDict(extra='forbid')

    base_url: str
    protocol: ModelProtocol = 'auto'

    @field_validator('base_url')
    @classmethod
    def validate_base_url(cls, value):
        url = urlsplit(value)
        if url.scheme not in ('http', 'https') or not url.hostname or url.username or url.password or url.query or url.fragment:
            raise ValueError('Model route base_url must be an HTTP(S) URL without credentials, query or fragment')
        return value.rstrip('/')


class Settings(BaseSettings):
    # Resolve from the package location so `uvicorn app.main:app` works from any cwd.
    model_config = SettingsConfigDict(env_file=Path(__file__).resolve().parents[1] / ".env", extra="ignore")

    agent_log_file: str = str(Path(__file__).resolve().parents[1] / 'logs' / 'agent.jsonl')
    agent_log_dir: str = ''
    agent_log_max_bytes: int = Field(default=5 * 1024 * 1024, ge=1024)
    agent_log_backups: int = Field(default=5, ge=1, le=50)

    asset_service_base_url: str = "http://127.0.0.1:8080"

    @field_validator("asset_service_base_url")
    @classmethod
    def validate_asset_service(cls, value):
        url = urlsplit(value)
        if url.scheme not in ("http", "https") or not url.hostname or url.username or url.password or url.query or url.fragment or url.path not in ("", "/"):
            raise ValueError("ASSET_SERVICE_BASE_URL must be an HTTP(S) origin")
        return value.rstrip("/")

    model_base_url: str = ""
    model_name: str = ""
    model_protocol: ModelProtocol = 'auto'
    model_routes: dict[str, ModelRoute] = Field(default_factory=dict)
    model_api_key: SecretStr = SecretStr("")
    model_timeout_seconds: float = Field(default=0, ge=0)
    model_max_output_tokens: int = Field(default=0, ge=0)
    max_repairs: int = Field(default=2, ge=0, le=5)
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    @field_validator('model_routes')
    @classmethod
    def validate_model_routes(cls, value):
        if any(not name or len(name) > 200 or any(c.isspace() for c in name) for name in value):
            raise ValueError('Model route IDs must be nonempty, at most 200 characters and contain no whitespace')
        return value

    def model_endpoint(self, model_name: str | None = None) -> tuple[str, str]:
        route = self.model_routes.get(model_name or self.model_name)
        base_url = route.base_url if route else self.model_base_url
        protocol = route.protocol if route else self.model_protocol
        if protocol == 'auto':
            protocol = 'responses' if 'codex' in urlsplit(base_url).path.split('/') else 'chat-completions'
        return base_url, protocol

    @property
    def resolved_model_protocol(self) -> str:
        return self.model_endpoint()[1]

    @property
    def model_configured(self) -> bool:
        return bool(self.model_endpoint()[0] and self.model_name and self.model_api_key.get_secret_value())
