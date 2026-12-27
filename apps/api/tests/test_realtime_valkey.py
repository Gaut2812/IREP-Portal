"""Realtime across processes (plan v1.2 PR 3, B7): ValkeyHub over Valkey pub/sub.

The fake bus below stands in for Valkey: two hubs on one bus are two API processes. The opt-in test at the end
uses a real server: VALKEY_IT=1 REALTIME_TEST_URL=redis://localhost:6379/2 pytest tests/test_realtime_valkey.py
"""
import asyncio
import json
import os
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from core.production import problems
from services import realtime
from services.realtime import InProcessHub, ValkeyHub, make_hub


class FakeBus:
    """Just enough of Valkey: PUBLISH, and PSUBSCRIBE with get_message. `up=False` is an outage."""

    def __init__(self):
        self.up = True
        self.queues = []          # one asyncio.Queue (and its loop) per listening connection
        self.published = []

    def _check(self):
        if not self.up:
            raise ConnectionError("valkey is down")

    def publish(self, channel, message):
        self._check()
        self.published.append((channel, message))
        for loop, q in list(self.queues):
            loop.call_soon_threadsafe(q.put_nowait, (channel, message))
        return len(self.queues)

    def sync_client(self):
        return SimpleNamespace(publish=self.publish)

    def async_client(self):
        bus = self

        class PubSub:
            def __init__(self):
                self.entry = None

            async def psubscribe(self, pattern):
                bus._check()
                assert pattern == "irep:rt:*"
                self.entry = (asyncio.get_running_loop(), asyncio.Queue())
                bus.queues.append(self.entry)

            async def get_message(self, ignore_subscribe_messages=False, timeout=0.0):
                bus._check()
                try:
                    channel, data = await asyncio.wait_for(self.entry[1].get(), timeout)
                except asyncio.TimeoutError:
                    return None
                return {"type": "pmessage", "pattern": b"irep:rt:*", "channel": channel.encode(), "data": data.encode()}

            async def aclose(self):
                if self.entry in bus.queues:
                    bus.queues.remove(self.entry)

        class Client:
            def pubsub(self):
                return PubSub()

            async def aclose(self):
                pass

        return Client()

    def drop_listeners(self):
        """Valkey restarts: every subscribed connection breaks."""
        for loop, q in list(self.queues):
            loop.call_soon_threadsafe(q.put_nowait, (None, None))
        self.queues.clear()


class FakeSocket:
    def __init__(self):
        self.received = []

    async def accept(self):
        pass

    async def send_text(self, text):
        self.received.append(json.loads(text))


def hub_on(bus):
    return ValkeyHub("redis://fake", async_factory=bus.async_client, sync_factory=bus.sync_client, retry_after=0.05)


async def until(predicate, timeout=1.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if predicate():
            return True
        await asyncio.sleep(0.01)
    return predicate()


def test_a_message_on_one_process_reaches_sockets_on_the_other_within_a_second():
    async def scenario():
        bus = FakeBus()
        a, b = hub_on(bus), hub_on(bus)
        on_a, on_b = FakeSocket(), FakeSocket()
        await a.subscribe("live:s1", on_a)
        await b.subscribe("live:s1", on_b)
        assert await a.wait_ready(1) and await b.wait_ready(1)
        started = time.monotonic()
        await b.publish("live:s1", {"type": "chat", "session_id": "s1"})
        assert await until(lambda: on_a.received and on_b.received)
        assert time.monotonic() - started < 1.0
        assert on_a.received == on_b.received == [{"type": "chat", "session_id": "s1"}]   # once each, not twice
        assert bus.published == [("irep:rt:live:s1", json.dumps({"type": "chat", "session_id": "s1"}))]
        await a.close()
        await b.close()
    asyncio.run(scenario())


def test_other_channels_are_not_delivered():
    async def scenario():
        bus = FakeBus()
        a = hub_on(bus)
        sock = FakeSocket()
        await a.subscribe("live:s1", sock)
        assert await a.wait_ready(1)
        await hub_on(bus).publish("live:s2", {"type": "chat"})
        await asyncio.sleep(0.1)
        assert sock.received == []
        await a.close()
    asyncio.run(scenario())


def test_the_worker_publishes_without_an_event_loop():
    """A Celery task (no event loop) publishes straight to Valkey: the classroom updates after a sweep."""
    async def scenario():
        bus = FakeBus()
        api = hub_on(bus)
        sock = FakeSocket()
        await api.subscribe("live:s1", sock)
        assert await api.wait_ready(1)
        worker = hub_on(bus)
        sent = []
        t = threading.Thread(target=lambda: sent.append(realtime.publish_sync("live:s1", {"type": "ended"}, hub=worker)))
        t.start()
        t.join()
        assert await until(lambda: sock.received == [{"type": "ended"}])
        await api.close()
    asyncio.run(scenario())


def test_a_valkey_outage_never_breaks_a_request_and_local_sockets_still_hear():
    async def scenario():
        bus = FakeBus()
        a = hub_on(bus)
        sock = FakeSocket()
        await a.subscribe("live:s1", sock)
        assert await a.wait_ready(1)
        bus.up = False
        bus.drop_listeners()
        assert await a.publish("live:s1", {"type": "chat"}) == 1          # no exception
        assert sock.received == [{"type": "chat"}]                         # same process: delivered directly
        assert a.publish_blocking("live:s1", {"type": "poll"}) is False    # sync routes: no exception either
        await a.close()
    asyncio.run(scenario())


def test_the_listener_reconnects_after_valkey_comes_back():
    async def scenario():
        bus = FakeBus()
        a = hub_on(bus)
        sock = FakeSocket()
        await a.subscribe("live:s1", sock)
        assert await a.wait_ready(1)
        bus.up = False
        bus.drop_listeners()
        assert await until(lambda: not a.ready)
        bus.up = True
        assert await a.wait_ready(2)
        await asyncio.sleep(0.06)                                          # past retry_after: publishing resumes
        await hub_on(bus).publish("live:s1", {"type": "chat"})
        assert await until(lambda: sock.received == [{"type": "chat"}])
        await a.close()
    asyncio.run(scenario())


def test_unsubscribed_sockets_get_nothing_and_channels_are_dropped():
    async def scenario():
        bus = FakeBus()
        a = hub_on(bus)
        sock = FakeSocket()
        await a.subscribe("live:s1", sock)
        await a.unsubscribe("live:s1", sock)
        assert a.subscriber_count("live:s1") == 0
        assert await a.wait_ready(1)
        await hub_on(bus).publish("live:s1", {"type": "chat"})
        await asyncio.sleep(0.1)
        assert sock.received == []
        await a.close()
    asyncio.run(scenario())


def test_adapter_is_chosen_by_settings():
    assert isinstance(make_hub(SimpleNamespace(REALTIME_ADAPTER="inprocess", REALTIME_URL="")), InProcessHub)
    hub = make_hub(SimpleNamespace(REALTIME_ADAPTER="valkey", REALTIME_URL="redis://valkey:6379/2"))
    assert isinstance(hub, ValkeyHub)
    with pytest.raises(ValueError):
        make_hub(SimpleNamespace(REALTIME_ADAPTER="valkey", REALTIME_URL=""))


def test_production_requires_valkey_realtime():
    from core.config import settings
    found = problems(settings.model_copy(update={"ENVIRONMENT": "production", "REALTIME_ADAPTER": "inprocess"}))
    assert any("REALTIME_ADAPTER must be valkey" in p for p in found)
    found = problems(settings.model_copy(update={"ENVIRONMENT": "production", "REALTIME_ADAPTER": "valkey",
                                                 "REALTIME_URL": "redis://:pw@valkey:6379/2"}))
    assert not any("REALTIME" in p for p in found)


def test_production_compose_uses_valkey_for_realtime():
    root = Path(__file__).resolve().parents[3]
    compose = (root / "infra/prod/docker-compose.yml").read_text(encoding="utf-8")
    assert "REALTIME_ADAPTER: valkey" in compose
    assert "REALTIME_URL: redis://:${VALKEY_PASSWORD}@valkey:6379/2" in compose


@pytest.mark.skipif(os.getenv("VALKEY_IT") != "1", reason="needs a Valkey server (VALKEY_IT=1)")
def test_two_hubs_on_a_real_valkey():
    async def scenario():
        url = os.getenv("REALTIME_TEST_URL", "redis://localhost:6379/2")
        a, b = ValkeyHub(url), ValkeyHub(url)
        sock = FakeSocket()
        await a.subscribe("live:it", sock)
        assert await a.wait_ready(3)
        await b.publish("live:it", {"type": "chat"})
        assert await until(lambda: sock.received == [{"type": "chat"}], 1.0)
        await a.close()
        await b.close()
    asyncio.run(scenario())
