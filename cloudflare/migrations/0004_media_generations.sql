CREATE TABLE media_generations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
  prompt TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('starting', 'queued', 'completed', 'failed')),
  provider_request_id TEXT,
  object_key TEXT,
  content_type TEXT,
  assistant_message_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (conversation_id, user_id)
    REFERENCES conversations(id, user_id) ON DELETE CASCADE
) STRICT;

CREATE INDEX media_generations_by_user_created
  ON media_generations (user_id, created_at DESC);
