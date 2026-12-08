"""Screen 25 · Gemini adapter for the AI Study Buddy (HTTP mocked; no real calls)."""
import httpx
import pytest

from services import study_buddy as sb


def _client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_gemini_sends_system_prompt_history_and_key_in_header():
    seen = {}

    def handler(request: httpx.Request):
        seen["url"] = str(request.url)
        seen["key"] = request.headers.get("x-goog-api-key")
        seen["body"] = __import__("json").loads(request.content)
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [
            {"text": "thinking...", "thought": True}, {"text": "Try a hash set."}]}, "finishReason": "STOP"}]})

    a = sb.GeminiBuddyAdapter(client=_client(handler), api_key="k-test", model="gemini-x")
    out = a.reply([{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}],
                  "find duplicates", "Hashing", "en", context="PRACTICE MODE: quiz")
    assert out == "Try a hash set."
    assert seen["key"] == "k-test" and "key=" not in seen["url"] and "/models/gemini-x:generateContent" in seen["url"]
    body = seen["body"]
    assert body["systemInstruction"]["parts"][0]["text"] == sb.SYSTEM_PROMPT
    assert [c["role"] for c in body["contents"]] == ["user", "model", "user"]
    last = body["contents"][-1]["parts"][0]["text"]
    assert "PRACTICE MODE" in last and "(Topic: Hashing)" in last and "find duplicates" in last


@pytest.mark.parametrize("payload", [
    {"promptFeedback": {"blockReason": "SAFETY"}},
    {"candidates": [{"content": {"parts": []}, "finishReason": "SAFETY"}]},
])
def test_gemini_block_gives_a_polite_answer_in_tamil(payload):
    a = sb.GeminiBuddyAdapter(client=_client(lambda r: httpx.Response(200, json=payload)), api_key="k")
    assert a.reply([], "q", None, "ta").startswith("இதற்கு என்னால்")


def test_gemini_without_a_key_refuses_to_start(monkeypatch):
    monkeypatch.setattr(sb.settings, "STUDY_BUDDY_GEMINI_API_KEY", "")
    monkeypatch.setattr(sb.settings, "GEMINI_API_KEY", None)
    with pytest.raises(RuntimeError):
        sb.GeminiBuddyAdapter()


def test_get_adapter_picks_gemini(monkeypatch):
    monkeypatch.setattr(sb.settings, "STUDY_BUDDY_ADAPTER", "gemini")
    monkeypatch.setattr(sb.settings, "STUDY_BUDDY_GEMINI_API_KEY", "k")
    assert sb.get_adapter().name == "gemini"
