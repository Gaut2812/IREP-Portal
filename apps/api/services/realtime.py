"""Realtime hub: WebSocket fan-out by channel.

REALTIME_ADAPTER=inprocess (default): one API process holds every socket (development, the demo server).
REALTIME_ADAPTER=valkey (production, REALTIME_URL): each process keeps its own sockets and every publish goes
through Valkey pub/sub, so a message sent on one process (or by a Celery worker) reaches sockets on all of them.
The public API (`hub.publish`, `hub.subscribe`, `hub.unsubscribe`, `publish_sync`) is the same for both.

Messages are hints ("something changed, refetch"); clients also poll, so a lost message costs a few seconds.
A Valkey outage never fails a request: sockets on the same process still get the message directly.
"""
import asyncio
import json
import logging
import time
from collections import defaultdict
from typing import Any, Callable, Dict, Optional, Set

from fastapi import WebSocket

log = logging.getLogger("irep.realtime")

PREFIX = "irep:rt:"


class InProcessHub:
    def __init__(self) -> None:
        self._channels: Dict[str, Set[WebSocket]] = defaultdict(set)

    async def subscribe(self, channel: str, ws: WebSocket) -> None:
        await ws.accept()
        self._channels[channel].add(ws)

    async def unsubscribe(self, channel: str, ws: WebSocket) -> None:
        self._channels[channel].discard(ws)
        if not self._channels[channel]:
            self._channels.pop(channel, None)

    async def publish(self, channel: str, payload: Dict[str, Any]) -> int:
        """Send a JSON payload to every subscriber. Returns the receiver count."""
        return await self.publish_local(channel, payload)

    async def publish_local(self, channel: str, payload: Dict[str, Any]) -> int:
        return await self._send(channel, json.dumps(payload, default=str))

    async def _send(self, channel: str, message: str) -> int:
        dead = []
        subscribers = list(self._channels.get(channel, ()))
        for ws in subscribers:
            try:
                await ws.send_text(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            await self.unsubscribe(channel, ws)
        return len(subscribers) - len(dead)

    def subscriber_count(self, channel: str) -> int:
        return len(self._channels.get(channel, ()))

    async def close(self) -> None:
        pass


class ValkeyHub(InProcessHub):
    """Sockets stay in this process; messages travel through Valkey (PSUBSCRIBE irep:rt:*).

    A message this process publishes comes back through its own listener, so it is delivered once, the same way
    as everyone else's. When Valkey cannot be reached, publishing stops trying for `retry_after` seconds and
    delivers to this process's sockets only; the listener reconnects with backoff on its own.
    """

    def __init__(self, url: str, *, async_factory: Optional[Callable] = None, sync_factory: Optional[Callable] = None,
                 retry_after: float = 5.0) -> None:
        super().__init__()
        if not url:
            raise ValueError("REALTIME_URL is required for REALTIME_ADAPTER=valkey")
        self._url = url                    # holds the password: never log it
        self._async_factory = async_factory or self._default_async_client
        self._sync_factory = sync_factory or self._default_sync_client
        self._retry_after = retry_after
        self._sync_client = None
        self._down_until = 0.0
        self._listener: Optional[asyncio.Task] = None
        self._listener_loop = None
        self.ready = False                 # the listener is subscribed
        self._closing = False

    # -- clients ---------------------------------------------------------------------------------------------
    def _default_async_client(self):
        import redis.asyncio
        return redis.asyncio.Redis.from_url(self._url, socket_connect_timeout=1, health_check_interval=30)

    def _default_sync_client(self):
        import redis
        return redis.Redis.from_url(self._url, socket_timeout=0.5, socket_connect_timeout=0.5)

    # -- subscribe -------------------------------------------------------------------------------------------
    async def subscribe(self, channel: str, ws: WebSocket) -> None:
        await super().subscribe(channel, ws)
        self._ensure_listener()

    def _ensure_listener(self) -> None:
        loop = asyncio.get_running_loop()
        if self._listener is None or self._listener.done() or self._listener_loop is not loop:
            self.ready = False
            self._closing = False
            self._listener_loop = loop
            self._listener = loop.create_task(self._listen())

    async def _listen(self) -> None:
        delay = self._retry_after
        while not self._closing:
            client = pubsub = None
            try:
                client = self._async_factory()
                pubsub = client.pubsub()
                await pubsub.psubscribe(PREFIX + "*")
                self.ready, delay = True, self._retry_after
                while not self._closing:
                    msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                    if not msg or msg.get("type") != "pmessage":
                        continue
                    channel = _text(msg["channel"])[len(PREFIX):]
                    if channel in self._channels:
                        await self._send(channel, _text(msg["data"]))
            except asyncio.CancelledError:
                raise
            except Exception as e:
                if self.ready:
                    log.warning("realtime: lost the Valkey subscription (%s); reconnecting", type(e).__name__)
                self.ready = False
                await asyncio.sleep(delay)
                delay = min(delay * 2, 10.0)
            finally:
                for closer in (pubsub, client):
                    try:
                        if closer is not None:
                            await closer.aclose()
                    except Exception:
                        pass

    async def wait_ready(self, timeout: float) -> bool:
        end = time.monotonic() + timeout
        while not self.ready and time.monotonic() < end:
            await asyncio.sleep(0.01)
        return self.ready

    # -- publish ---------------------------------------------------------------------------------------------
    def publish_blocking(self, channel: str, payload: Dict[str, Any]) -> bool:
        """PUBLISH from any thread (sync routes, Celery workers). False when Valkey could not take it."""
        if time.monotonic() < self._down_until:
            return False
        try:
            if self._sync_client is None:
                self._sync_client = self._sync_factory()
            self._sync_client.publish(PREFIX + channel, json.dumps(payload, default=str))
            return True
        except Exception as e:
            self._down_until = time.monotonic() + self._retry_after
            log.warning("realtime: Valkey publish failed (%s); local sockets only for %.0f s",
                        type(e).__name__, self._retry_after)
            return False

    async def publish(self, channel: str, payload: Dict[str, Any]) -> int:
        if await asyncio.to_thread(self.publish_blocking, channel, payload):
            return self.subscriber_count(channel)
        return await self.publish_local(channel, payload)

    async def close(self) -> None:
        # the flag as well as cancel(): on Python 3.10 a cancel that lands as get_message returns can be lost
        self._closing = True
        if self._listener is not None and not self._listener.done():
            self._listener.cancel()
            await asyncio.wait({self._listener}, timeout=2)
        self._listener = None
        self.ready = False


def _text(value) -> str:
    return value.decode() if isinstance(value, (bytes, bytearray)) else str(value)


def make_hub(settings) -> InProcessHub:
    adapter = (getattr(settings, "REALTIME_ADAPTER", "") or "inprocess").lower()
    if adapter == "valkey":
        return ValkeyHub(settings.REALTIME_URL)
    if adapter != "inprocess":
        raise ValueError(f"unknown REALTIME_ADAPTER {adapter!r} (inprocess | valkey)")
    return InProcessHub()


def _settings():
    from core.config import settings
    return settings


hub = make_hub(_settings())


def publish_sync(channel: str, payload: Dict[str, Any], hub: Optional[InProcessHub] = None) -> None:
    """Fire-and-forget publish from synchronous code: sync route handlers and Celery workers.

    With Valkey it is a direct PUBLISH (no event loop needed). Otherwise, or while Valkey is down, the message
    goes to this process's sockets through the main event loop; without one (a worker) it is dropped.
    """
    target = hub or globals()["hub"]
    if isinstance(target, ValkeyHub) and target.publish_blocking(channel, payload):
        return
    loop = _MAIN_LOOP.get("loop")
    if loop is None or loop.is_closed():
        return
    try:
        asyncio.run_coroutine_threadsafe(target.publish_local(channel, payload), loop)
    except RuntimeError:
        pass


_MAIN_LOOP: Dict[str, Any] = {"loop": None}


def register_event_loop() -> None:
    """Call once from the FastAPI lifespan so sync handlers can publish."""
    try:
        _MAIN_LOOP["loop"] = asyncio.get_running_loop()
    except RuntimeError:
        _MAIN_LOOP["loop"] = None
