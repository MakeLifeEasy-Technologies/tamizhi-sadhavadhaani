from tempfile import TemporaryDirectory
import unittest

from tamizhi_llm.data.conversations import ConversationStore, R2ConversationStore


class FakeS3Error(Exception):
    def __init__(self, status_code: int, code: str) -> None:
        self.response = {
            "ResponseMetadata": {"HTTPStatusCode": status_code},
            "Error": {"Code": code},
        }


class FakeS3Client:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    def get_object(self, *, Bucket: str, Key: str) -> dict[str, object]:
        try:
            body = self.objects[Key]
        except KeyError as error:
            raise FakeS3Error(404, "NoSuchKey") from error
        return {"Body": _Body(body)}

    def put_object(self, *, Bucket: str, Key: str, Body: bytes, ContentType: str) -> None:
        self.objects[Key] = Body

    def list_objects_v2(
        self, *, Bucket: str, Prefix: str, ContinuationToken: str | None = None
    ) -> dict[str, object]:
        keys = sorted(key for key in self.objects if key.startswith(Prefix))
        offset = int(ContinuationToken or "0")
        page = keys[offset : offset + 1]
        next_offset = offset + len(page)
        return {
            "Contents": [{"Key": key} for key in page],
            "IsTruncated": next_offset < len(keys),
            "NextContinuationToken": str(next_offset) if next_offset < len(keys) else None,
        }

    def head_object(self, *, Bucket: str, Key: str) -> dict[str, object]:
        if Key not in self.objects:
            raise FakeS3Error(404, "NotFound")
        return {}

    def delete_object(self, *, Bucket: str, Key: str) -> None:
        self.objects.pop(Key, None)


class _Body:
    def __init__(self, body: bytes) -> None:
        self._body = body

    def read(self) -> bytes:
        return self._body


class ConversationStoreTests(unittest.TestCase):
    def test_filesystem_store_preserves_conversation_behavior(self) -> None:
        with TemporaryDirectory() as directory:
            store = ConversationStore(directory)
            conversation = store.create("alice")
            store.append("alice", conversation["id"], "user", "வணக்கம்")

            self.assertEqual(store.get("alice", conversation["id"])["messages"][0]["content"], "வணக்கம்")
            self.assertEqual(len(store.list("alice")), 1)
            self.assertIsNone(store.get("bob", conversation["id"]))
            self.assertTrue(store.delete("alice", conversation["id"]))
            self.assertFalse(store.delete("alice", conversation["id"]))

    def test_r2_store_round_trips_documents_and_paginates_lists(self) -> None:
        client = FakeS3Client()
        store = R2ConversationStore(client, "conversations", client_error_type=FakeS3Error)
        first = store.create("alice")
        second = store.create("alice")
        store.append("alice", first["id"], "user", "வணக்கம்")
        store.add_documents(
            "alice",
            first["id"],
            [{"name": "notes.txt", "text": "Tamil notes"}],
        )

        saved = store.get("alice", first["id"])
        self.assertEqual(saved["messages"][0]["content"], "வணக்கம்")
        self.assertEqual(saved["documents"][0]["text"], "Tamil notes")
        self.assertEqual({item["id"] for item in store.list("alice")}, {first["id"], second["id"]})
        self.assertEqual(store.list("bob"), [])
        self.assertTrue(store.delete("alice", first["id"]))
        self.assertFalse(store.delete("alice", first["id"]))

    def test_r2_store_missing_object_and_bad_conversation_id(self) -> None:
        store = R2ConversationStore(
            FakeS3Client(), "conversations", client_error_type=FakeS3Error
        )
        self.assertIsNone(store.get("alice", "2f535a9f-a821-4ec9-beb4-58f415a15542"))
        with self.assertRaises(ValueError):
            store.get("alice", "not-a-uuid")


if __name__ == "__main__":
    unittest.main()
