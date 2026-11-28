"""Filesystem-backed chat history, isolated by authenticated user identity."""

from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import tempfile
import threading
from typing import Any
from uuid import UUID, uuid4


class ConversationStore:
    def __init__(self, root: str | Path = "data/conversations") -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.root.chmod(0o700)
        self._locks_guard = threading.Lock()
        self._locks: dict[tuple[str, str], threading.Lock] = {}

    @staticmethod
    def _canonical_id(conversation_id: str) -> str:
        return str(UUID(conversation_id))

    def _user_directory(self, user_id: str) -> Path:
        user_key = hashlib.sha256(user_id.encode("utf-8")).hexdigest()
        directory = self.root / user_key
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        directory.chmod(0o700)
        return directory

    def _path(self, user_id: str, conversation_id: str) -> Path:
        return self._user_directory(user_id) / f"{self._canonical_id(conversation_id)}.json"

    def lock_for(self, user_id: str, conversation_id: str) -> threading.Lock:
        key = (hashlib.sha256(user_id.encode("utf-8")).hexdigest(), self._canonical_id(conversation_id))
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
        path = self._path(user_id, conversation_id)
        if not path.exists():
            return None
        with path.open(encoding="utf-8") as file:
            return json.load(file)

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
        directory = self._user_directory(user_id)
        conversations = []
        for path in directory.glob("*.json"):
            try:
                with path.open(encoding="utf-8") as file:
                    conversation = json.load(file)
                conversations.append(
                    {key: conversation[key] for key in ("id", "title", "created_at", "updated_at")}
                )
            except (OSError, ValueError, KeyError):
                continue
        return sorted(conversations, key=lambda item: item["updated_at"], reverse=True)

    def delete(self, user_id: str, conversation_id: str) -> bool:
        path = self._path(user_id, conversation_id)
        if not path.exists():
            return False
        path.unlink()
        return True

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
