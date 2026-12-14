import pytest


@pytest.fixture(autouse=True)
def isolate_agent_logs(tmp_path, monkeypatch):
    """测试只写入临时目录，不能污染真实的 agent/logs。"""
    monkeypatch.setenv('AGENT_LOG_FILE', str(tmp_path / 'agent.jsonl'))
    monkeypatch.setenv('AGENT_LOG_DIR', str(tmp_path / 'conversations'))
