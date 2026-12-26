"""Object storage behind one small interface (Master Plan: S3 API everywhere; local disk is fine
for a 500-student pilot).

Every file the portal keeps goes through `get_storage()`: certificate proofs, data exports,
report and monthly-card PDFs, and recordings copied to storage. Keys are relative paths like
"certificates/col_demo_001/std_x/cert_y.png"; callers never see local paths, so moving to an
S3-compatible bucket later means implementing `S3Storage` and setting STORAGE_ADAPTER=s3,
with no change to the callers.

STORAGE_ADAPTER=local (default) keeps files under STORAGE_DIR (in production a Docker volume
that the nightly backup copies, see infra/prod/backup.sh).
"""
import mimetypes
import os
import re
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Optional

_KEY = re.compile(r"^[A-Za-z0-9_\-./]+$")


def _check_key(key: str) -> str:
    if not _KEY.match(key or "") or ".." in key.split("/") or key.startswith("/"):
        raise ValueError("invalid storage key")
    return key


class Storage(ABC):
    """What callers may rely on. Implementations must reject keys that escape their root."""

    @abstractmethod
    def put(self, key: str, data: bytes, content_type: Optional[str] = None) -> str: ...

    @abstractmethod
    def get(self, key: str) -> bytes: ...

    @abstractmethod
    def exists(self, key: str) -> bool: ...

    @abstractmethod
    def delete(self, key: str) -> None: ...

    @abstractmethod
    def size(self, key: str) -> int: ...

    @staticmethod
    def content_type(key: str) -> str:
        return mimetypes.guess_type(key)[0] or "application/octet-stream"


class LocalStorage(Storage):
    def __init__(self, root: str):
        self.root = Path(root).resolve()

    def _path(self, key: str) -> Path:
        p = (self.root / _check_key(key)).resolve()
        if self.root not in p.parents:
            raise ValueError("invalid storage key")
        return p

    def put(self, key: str, data: bytes, content_type: Optional[str] = None) -> str:
        p = self._path(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(p.suffix + ".part")
        tmp.write_bytes(data)
        os.replace(tmp, p)                    # readers never see a half-written file
        return key

    def get(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def exists(self, key: str) -> bool:
        return self._path(key).exists()

    def delete(self, key: str) -> None:
        p = self._path(key)
        if p.exists():
            p.unlink()

    def size(self, key: str) -> int:
        return self._path(key).stat().st_size


class S3Storage(Storage):
    """Any S3-compatible bucket (AWS S3, Oracle Object Storage's S3 API, Cloudflare R2, MinIO in development).

    Used for live-class recordings only (`get_recording_storage()`, plan v1.2 PR 6): the recorder uploads
    straight to the bucket and the API signs short playback links, so a one-hour video never passes through
    the API. STORAGE_ADAPTER stays local for every other file (certificates, reports): `get_storage()` still
    refuses s3 until those files are moved across."""

    def __init__(self, *, endpoint: str, bucket: str, region: str, access_key: str, secret_key: str, client=None):
        if not bucket:
            raise ValueError("S3 bucket is not set")
        self.bucket = bucket
        if client is None:
            import boto3
            from botocore.config import Config
            client = boto3.client("s3", endpoint_url=endpoint or None, region_name=region or None,
                                  aws_access_key_id=access_key, aws_secret_access_key=secret_key,
                                  config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                                                connect_timeout=5, read_timeout=30, retries={"max_attempts": 3}))
        self.client = client

    @staticmethod
    def _missing(e) -> bool:
        code = str(getattr(e, "response", {}).get("Error", {}).get("Code", ""))
        return code in ("404", "NoSuchKey", "NotFound")

    def put(self, key: str, data: bytes, content_type: Optional[str] = None) -> str:
        self.client.put_object(Bucket=self.bucket, Key=_check_key(key), Body=data,
                               ContentType=content_type or self.content_type(key))
        return key

    def get(self, key: str) -> bytes:
        from botocore.exceptions import ClientError
        try:
            return self.client.get_object(Bucket=self.bucket, Key=_check_key(key))["Body"].read()
        except ClientError as e:
            if self._missing(e):
                raise FileNotFoundError(key)
            raise

    def exists(self, key: str) -> bool:
        from botocore.exceptions import ClientError
        try:
            self.client.head_object(Bucket=self.bucket, Key=_check_key(key))
            return True
        except ClientError as e:
            if self._missing(e):
                return False
            raise

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=_check_key(key))     # no error when already gone

    def size(self, key: str) -> int:
        from botocore.exceptions import ClientError
        try:
            return int(self.client.head_object(Bucket=self.bucket, Key=_check_key(key))["ContentLength"])
        except ClientError as e:
            if self._missing(e):
                raise FileNotFoundError(key)
            raise

    def signed_url(self, key: str, expires_seconds: int = 900) -> str:
        """A GET link the browser can seek in (Range requests go to the bucket). Signed offline: no call."""
        return self.client.generate_presigned_url("get_object", Params={"Bucket": self.bucket, "Key": _check_key(key)},
                                                  ExpiresIn=int(expires_seconds))


_recording_factory = None


def get_recording_storage() -> S3Storage:
    """The recordings bucket (RECORDING_S3_*). Tests swap it with set_recording_storage_factory()."""
    if _recording_factory:
        return _recording_factory()
    from core.config import settings
    return S3Storage(endpoint=settings.RECORDING_S3_ENDPOINT, bucket=settings.RECORDING_S3_BUCKET,
                     region=settings.RECORDING_S3_REGION, access_key=settings.RECORDING_S3_ACCESS_KEY,
                     secret_key=settings.RECORDING_S3_SECRET_KEY)


def set_recording_storage_factory(factory) -> None:
    global _recording_factory
    _recording_factory = factory


def get_storage() -> Storage:
    if os.getenv("STORAGE_ADAPTER", "local").lower() == "s3":
        raise NotImplementedError("STORAGE_ADAPTER=s3 is not supported yet: keep local (only recordings use a bucket)")
    default = Path(__file__).resolve().parent.parent / "var" / "storage"
    return LocalStorage(os.getenv("STORAGE_DIR", str(default)))
