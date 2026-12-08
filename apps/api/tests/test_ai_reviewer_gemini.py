"""AI code reviewer: Gemini call uses the configured model, keeps the key out of the URL (HTTP mocked)."""
import json

import httpx

from services import ai_reviewer_service as ars


def test_reviewer_calls_configured_model_with_key_in_header(monkeypatch):
    seen = {}

    def handler(request: httpx.Request):
        seen["url"] = str(request.url)
        seen["key"] = request.headers.get("x-goog-api-key")
        review = {"overall_evaluation": "Solid DSU.", "time_complexity": "O(E a(N))", "space_complexity": "O(N)",
                  "good_practices": ["path compression"], "try_next": "union by rank", "interview_tip": "explain alpha"}
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [
            {"text": "reasoning", "thought": True}, {"text": json.dumps(review)}]}}]})

    real_client = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kw: real_client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(ars.settings, "GEMINI_API_KEY", "secret-key-123")
    monkeypatch.setattr(ars.settings, "GEMINI_MODEL", "gemini-test")

    r = ars.AICodeReviewEngine().analyze_code("def f(n):\n    return n\n", "python")
    assert r["engine"] == "hybrid_gemini" and r["overall_evaluation"] == "Solid DSU."
    assert "/models/gemini-test:generateContent" in seen["url"]
    assert "secret-key-123" not in seen["url"] and seen["key"] == "secret-key-123"


def test_reviewer_failure_falls_back_without_logging_the_key(monkeypatch, caplog):
    real_client = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kw: real_client(
        transport=httpx.MockTransport(lambda req: httpx.Response(404, json={"error": {"code": 404}}))))
    monkeypatch.setattr(ars.settings, "GEMINI_API_KEY", "secret-key-123")

    r = ars.AICodeReviewEngine().analyze_code("def f(n):\n    return n\n", "python")
    assert r["engine"] == "deterministic"
    assert "secret-key-123" not in caplog.text
