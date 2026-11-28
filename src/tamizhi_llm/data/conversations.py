"""Conversation storage backends for local and Cloudflare deployments."""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import tempfile
import threading
from typing import Any
from uuid import UUID, uuid4


class _ConversationStore:
    def __init__(self) -> None:
        self._locks_guard = threading.Lock()
        self._locks: dict[tuple[str, str], threading.Lock] = {}

    @staticmethod
    def _canonical_id(conversation_id: str) -> str:
        return str(UUID(conversation_id))

    @staticmethod
    def _user_key(user_id: str) -> str:
        return hashlib.sha256(user_id.encode("utf-8")).hexdigest()

    def lock_for(self, user_id: str, conversation_id: str) -> threading.Lock:
        key = (self._user_key(user_id), self._canonical_id(conversation_id))
        with self._locks_guard:
            return self._locks.setdefault(key, threading.Lock())

    def create(self, user_id: str, title: str = "New chat") -> dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        conversation = {
            "id": str(uuid4()),
            "title": title[:80] or "New chat",
            "created_at": now,
            "updated_at": now,
            "messages": [],
        }
        self._write(user_id, conversation)
        return conversation

    def get(self, user_id: str, conversation_id: str) -> dict[str, Any] | None:
        return self._read(user_id, self._canonical_id(conversation_id))

    def append(self, user_id: str, conversation_id: str, role: str, content: str) -> dict[str, Any]:
        conversation = self.get(user_id, conversation_id)
        if conversation is None:
            raise KeyError(conversation_id)
        if not conversation["messages"]:
            conversation["title"] = content.strip().replace("\n", " ")[:80] or "New chat"
        conversation["messages"].append(
            {"role": role, "content": content, "created_at": datetime.now(timezone.utc).isoformat()}
        )
        conversation["updated_at"] = datetime.now(timezone.utc).isoformat()
        self._write(user_id, conversation)
        return conversation

    def add_documents(
        self,
        user_id: str,
        conversation_id: str,
        documents: list[dict[str, str]],
        *,
        max_documents: int = 10,
        max_characters: int = 200_000,
    ) -> dict[str, Any]:
        """Persist extracted attachments with a conversation, deduplicating identical files."""
        conversation = self.get(user_id, conversation_id)
        if conversation is None:
            raise KeyError(conversation_id)
        saved_documents = conversation.setdefault("documents", [])
        saved_hashes = {item["sha256"] for item in saved_documents}
        total_characters = sum(len(item["text"]) for item in saved_documents)
        for document in documents:
            content = document["text"]
            digest = hashlib.sha256(
                (document["name"] + "\0" + content).encode("utf-8")
            ).hexdigest()
            if digest in saved_hashes:
                continue
            if len(saved_documents) >= max_documents:
                raise ValueError(
                    f"A chat can keep at most {max_documents} attached documents. Start a new chat to add more."
                )
            if total_characters + len(content) > max_characters:
                raise ValueError(
                    "A chat can keep up to 200,000 characters of attached text. Start a new chat to add more."
                )
            saved_documents.append(
                {
                    "name": document["name"],
                    "text": content,
                    "sha256": digest,
                    "added_at": datetime.now(timezone.utc).isoformat(),
                }
            )
            saved_hashes.add(digest)
            total_characters += len(content)
        self._write(user_id, conversation)
        return conversation

    def list(self, user_id: str) -> list[dict[str, Any]]:
        conversations = [
            {key: conversation[key] for key in ("id", "title", "created_at", "updated_at")}
            for conversation in self._read_user(user_id)
        ]
        return sorted(conversations, key=lambda item: item["updated_at"], reverse=True)

    def delete(self, user_id: str, conversation_id: str) -> bool:
        return self._delete(user_id, self._canonical_id(conversation_id))

    def _read(self, user_id: str, conversation_id: str) -> dict[str, Any] | None:
        raise NotImplementedError

    def _write(self, user_id: str, conversation: dict[str, Any]) -> None:
        raise NotImplementedError

    def _read_user(self, user_id: str) -> list[dict[str, Any]]:
        raise NotImplementedError

    def _delete(self, user_id: str, conversation_id: str) -> bool:
        raise NotImplementedError


class ConversationStore(_ConversationStore):
    """Filesystem-backed conversation history for local development."""

    def __init__(self, root: str | Path = "data/conversations") -> None:
        super().__init__()
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.root.chmod(0o700)

    def _user_directory(self, user_id: str) -> Path:
        directory = self.root / self._user_key(user_id)
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        directory.chmod(0o700)
        return directory

    def _path(self, user_id: str, conversation_id: str) -> Path:
        return self._user_directory(user_id) / f"{self._canonical_id(conversation_id)}.json"

    def _read(self, user_id: str, conversation_id: str) -> dict[str, Any] | None:
        path = self._path(user_id, conversation_id)
        if not path.exists():
            return None
        with path.open(encoding="utf-8") as file:
            return json.load(file)

    def _write(self, user_id: str, conversation: dict[str, Any]) -> None:
        destination = self._path(user_id, conversation["id"])
        descriptor, temporary_name = tempfile.mkstemp(prefix=".conversation-", dir=destination.parent)
        try:
            os.fchmod(descriptor, 0o600)
            with os.fdopen(descriptor, "w", encoding="utf-8") as file:
                json.dump(conversation, file, ensure_ascii=False, indent=2)
                file.flush()
                os.fsync(file.fileno())
            os.replace(temporary_name, destination)
        finally:
            if os.path.exists(temporary_name):
                os.unlink(temporary_name)

    def _read_user(self, user_id: str) -> list[dict[str, Any]]:
        conversations = []
        for path in self._user_directory(user_id).glob("*.json"):
            try:
                with path.open(encoding="utf-8") as file:
                    conversations.append(json.load(file))
            except (OSError, ValueError, KeyError):
                continue
        return conversations

    def _delete(self, user_id: str, conversation_id: str) -> bool:
        path = self._path(user_id, conversation_id)
        if not path.exists():
            return False
        path.unlink()
        return True


class R2ConversationStore(_ConversationStore):
    """Cloudflare R2-backed chat history using its S3-compatible API."""

    def __init__(
        self,
        client: Any,
        bucket: str,
        *,
        client_error_type: type[Exception],
    ) -> None:
        super().__init__()
        self._client = client
        self._bucket = bucket
        self._client_error_type = client_error_type

    @classmethod
    def from_environment(cls) -> "R2ConversationStore":
        account_id = os.environ.get("TAMIZHI_R2_ACCOUNT_ID", "").strip()
        bucket = os.environ.get("TAMIZHI_R2_BUCKET", "").strip()
        access_key_id = os.environ.get("TAMIZHI_R2_ACCESS_KEY_ID", "").strip()
        secret_access_key = os.environ.get("TAMIZHI_R2_SECRET_ACCESS_KEY", "").strip()
        missing = [
            name
            for name, value in (
                ("TAMIZHI_R2_ACCOUNT_ID", account_id),
                ("TAMIZHI_R2_BUCKET", bucket),
                ("TAMIZHI_R2_ACCESS_KEY_ID", access_key_id),
                ("TAMIZHI_R2_SECRET_ACCESS_KEY", secret_access_key),
            )
            if not value
        ]
        if missing:
            raise RuntimeError("Missing R2 configuration: " + ", ".join(missing))

        try:
            import boto3
            from botocore.config import Config
            from botocore.exceptions import ClientError
        except ImportError as error:
            raise RuntimeError(
                "Install Cloudflare storage support with `python -m pip install -e '.[cloudflare]'`."
            ) from error

        client = boto3.client(
            "s3",
            endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
            region_name="auto",
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            config=Config(signature_version="s3v4"),
        )
        return cls(client, bucket, client_error_type=ClientError)

    def _key(self, user_id: str, conversation_id: str) -> str:
        return f"conversations/{self._user_key(user_id)}/{self._canonical_id(conversation_id)}.json"

    def _read(self, user_id: str, conversation_id: str) -> dict[str, Any] | None:
        try:
            response = self._client.get_object(
                Bucket=self._bucket,
                Key=self._key(user_id, conversation_id),
            )
        except self._client_error_type as error:
            if self._is_missing_object(error):
                return None
            raise
        return json.loads(response["Body"].read().decode("utf-8"))

    def _write(self, user_id: str, conversation: dict[str, Any]) -> None:
        self._client.put_object(
            Bucket=self._bucket,
            Key=self._key(user_id, conversation["id"]),
            Body=json.dumps(conversation, ensure_ascii=False, indent=2).encode("utf-8"),
            ContentType="application/json",
        )

    def _read_user(self, user_id: str) -> list[dict[str, Any]]:
        prefix = f"conversations/{self._user_key(user_id)}/"
        conversations = []
        continuation_token = None
        while True:
            request: dict[str, Any] = {"Bucket": self._bucket, "Prefix": prefix}
            if continuation_token:
                request["ContinuationToken"] = continuation_token
            page = self._client.list_objects_v2(**request)
            for item in page.get("Contents", []):
                try:
                    response = self._client.get_object(Bucket=self._bucket, Key=item["Key"])
                    conversations.append(json.loads(response["Body"].read().decode("utf-8")))
                except self._client_error_type as error:
                    if not self._is_missing_object(error):
                        raise
                except (UnicodeDecodeError, json.JSONDecodeError, KeyError):
                    continue
            if not page.get("IsTruncated"):
                return conversations
            continuation_token = page.get("NextContinuationToken")
            if not continuation_token:
                raise RuntimeError("R2 returned a truncated conversation listing without a continuation token")

    def _delete(self, user_id: str, conversation_id: str) -> bool:
        key = self._key(user_id, conversation_id)
        try:
            self._client.head_object(Bucket=self._bucket, Key=key)
        except self._client_error_type as error:
            if self._is_missing_object(error):
                return False
            raise
        self._client.delete_object(Bucket=self._bucket, Key=key)
        return True

    def _is_missing_object(self, error: Exception) -> bool:
        response = getattr(error, "response", {})
        if not isinstance(response, dict):
            return False
        status = response.get("ResponseMetadata", {}).get("HTTPStatusCode")
        code = response.get("Error", {}).get("Code")
        return status == 404 or code in {"404", "NoSuchKey", "NotFound"}
