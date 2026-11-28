"""Object storage: MinIO when reachable, otherwise a local-disk fallback.

``put`` returns the bucket the object really landed in: the configured MinIO
bucket, or the literal ``"local"`` when MinIO is unavailable (the file is then
kept under ``LOCAL_STORAGE_DIR``, default ``/tmp/hr-docs``).
"""
from __future__ import annotations

import asyncio
import io
import logging
import re
import time
from functools import lru_cache
from pathlib import Path

from app.core.config import Settings, get_settings

logger = logging.getLogger("hr_agent.storage")

LOCAL_BUCKET = "local"


def safe_filename(name: str) -> str:
    base = Path(name.replace("\\", "/")).name or "file"
    return re.sub(r"[^A-Za-z0-9._-]+", "_", base)[:150] or "file"


class StorageService:
    def __init__(self, settings: Settings):
        self._s = settings
        self._client = None
        self._down_until = 0.0
        self.last_error: str | None = None
        self._local_root = Path(settings.local_storage_dir)

    # ---- MinIO ---------------------------------------------------------
    def _get_client(self):
        if self._client is None:
            import urllib3
            from minio import Minio

            http = urllib3.PoolManager(
                timeout=urllib3.Timeout(connect=3.0, read=15.0),
                retries=urllib3.Retry(total=2, connect=0, read=1, backoff_factor=0.2),
            )
            self._client = Minio(self._s.minio_endpoint, access_key=self._s.minio_access_key,
                                 secret_key=self._s.minio_secret_key, secure=self._s.minio_secure,
                                 http_client=http)
        return self._client

    def _ensure_bucket_sync(self) -> None:
        client = self._get_client()
        if not client.bucket_exists(self._s.minio_bucket):  # also a liveness probe
            client.make_bucket(self._s.minio_bucket)

    async def ensure_bucket(self) -> bool:
        """True when MinIO is reachable and the bucket exists. After a failure MinIO is skipped for a
        short cool-down so a dead MinIO does not add connect timeouts to every document."""
        if time.monotonic() < self._down_until:
            return False
        try:
            await asyncio.to_thread(self._ensure_bucket_sync)
            self.last_error = None
            return True
        except Exception as exc:  # noqa: BLE001
            self.last_error = f"{type(exc).__name__}: MinIO unavailable"
            self._down_until = time.monotonic() + 15.0
            return False

    async def status(self) -> dict:
        ok = await self.ensure_bucket()
        return {"backend": "minio" if ok else "local-fallback", "endpoint": self._s.minio_endpoint,
                "bucket": self._s.minio_bucket if ok else LOCAL_BUCKET, "error": self.last_error}

    # ---- local ---------------------------------------------------------
    def _local_path(self, key: str) -> Path:
        path = (self._local_root / key).resolve()
        if self._local_root.resolve() not in path.parents:
            raise ValueError("Invalid storage key")
        return path

    def _put_local(self, key: str, data: bytes) -> None:
        path = self._local_path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    # ---- public API ----------------------------------------------------
    async def put_object(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        """Store `data`; returns the storage bucket name (`local` on fallback)."""
        if await self.ensure_bucket():
            try:
                client = self._get_client()
                await asyncio.to_thread(client.put_object, self._s.minio_bucket, key, io.BytesIO(data),
                                        len(data), content_type=content_type)
                return self._s.minio_bucket
            except Exception as exc:  # noqa: BLE001
                self.last_error = f"{type(exc).__name__}: MinIO put failed"
                self._down_until = time.monotonic() + 15.0
                logger.warning("MinIO put failed (%s); using local fallback", type(exc).__name__)
        await asyncio.to_thread(self._put_local, key, data)
        return LOCAL_BUCKET

    async def get_object(self, bucket: str | None, key: str) -> bytes:
        if bucket and bucket != LOCAL_BUCKET:
            def _get() -> bytes:
                resp = self._get_client().get_object(bucket, key)
                try:
                    return resp.read()
                finally:
                    resp.close()
                    resp.release_conn()
            return await asyncio.to_thread(_get)
        return await asyncio.to_thread(lambda: self._local_path(key).read_bytes())

    async def delete_object(self, bucket: str | None, key: str | None) -> None:
        if not key:
            return
        try:
            if bucket and bucket != LOCAL_BUCKET:
                if time.monotonic() < self._down_until:
                    logger.warning("MinIO is down; leaving object %s/%s orphaned", bucket, key)
                    return
                try:
                    await asyncio.to_thread(self._get_client().remove_object, bucket, key)
                except Exception:
                    self._down_until = time.monotonic() + 15.0
                    raise
            else:
                await asyncio.to_thread(lambda: self._local_path(key).unlink(missing_ok=True))
        except Exception as exc:  # noqa: BLE001 - deletion is best effort
            logger.warning("Could not delete object %s/%s: %s", bucket, key, type(exc).__name__)

    # ---- staging (bytes kept until original_storage completes; enables retries) ----
    async def stage(self, doc_id: str, data: bytes) -> None:
        await asyncio.to_thread(self._put_local, f"_staging/{doc_id}", data)

    async def read_staged(self, doc_id: str) -> bytes | None:
        try:
            return await asyncio.to_thread(lambda: self._local_path(f"_staging/{doc_id}").read_bytes())
        except (FileNotFoundError, ValueError):
            return None

    async def clear_staged(self, doc_id: str) -> None:
        try:
            await asyncio.to_thread(lambda: self._local_path(f"_staging/{doc_id}").unlink(missing_ok=True))
        except ValueError:
            pass


@lru_cache
def get_storage() -> StorageService:
    return StorageService(get_settings())
