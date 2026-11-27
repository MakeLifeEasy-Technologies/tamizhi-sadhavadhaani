"""Local account and session storage for the web interface."""

from contextlib import closing
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
from pathlib import Path
import secrets
import sqlite3
import threading


class AccountStore:
    def __init__(self, path: str | Path = "data/accounts.sqlite") -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self._lock = threading.Lock()
        with closing(self._connect()) as connection, connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    username TEXT PRIMARY KEY,
                    display_name TEXT NOT NULL,
                    password_hash BLOB NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY,
                    username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
                    expires_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions(expires_at);
                """
            )
        self.path.chmod(0o600)

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        return connection

    @staticmethod
    def _hash_password(password: str, salt: bytes | None = None) -> bytes:
        salt = salt or secrets.token_bytes(16)
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
        return salt + digest

    @staticmethod
    def _password_matches(password: str, saved: bytes) -> bool:
        return hmac.compare_digest(AccountStore._hash_password(password, saved[:16]), saved)

    @staticmethod
    def _public_user(row: sqlite3.Row) -> dict[str, str]:
        return {"username": row["username"], "display_name": row["display_name"]}

    def create_user(self, username: str, display_name: str, password: str) -> dict[str, str]:
        username = username.strip().lower()
        display_name = display_name.strip()
        valid_username = 3 <= len(username) <= 32 and all(
            character.isalnum() or character in "_.-" for character in username
        )
        if not valid_username:
            raise ValueError("Username must be 3–32 letters, numbers, dots, dashes, or underscores.")
        if not display_name or len(display_name) > 80:
            raise ValueError("Display name must be between 1 and 80 characters.")
        if len(password) < 10:
            raise ValueError("Password must be at least 10 characters.")
        with self._lock, closing(self._connect()) as connection, connection:
            try:
                connection.execute(
                    "INSERT INTO users VALUES (?, ?, ?, ?)",
                    (
                        username,
                        display_name,
                        self._hash_password(password),
                        datetime.now(timezone.utc).isoformat(),
                    ),
                )
            except sqlite3.IntegrityError as error:
                raise ValueError("That username is already taken.") from error
            row = connection.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        assert row is not None
        return self._public_user(row)

    def authenticate(self, username: str, password: str) -> dict[str, str] | None:
        username = username.strip().lower()
        with closing(self._connect()) as connection, connection:
            row = connection.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        if row is None or not self._password_matches(password, row["password_hash"]):
            return None
        return self._public_user(row)

    def update_display_name(self, username: str, display_name: str) -> dict[str, str]:
        display_name = display_name.strip()
        if not display_name or len(display_name) > 80:
            raise ValueError("Display name must be between 1 and 80 characters.")
        with closing(self._connect()) as connection, connection:
            connection.execute(
                "UPDATE users SET display_name = ? WHERE username = ?",
                (display_name, username),
            )
            row = connection.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        if row is None:
            raise KeyError(username)
        return self._public_user(row)

    def create_session(self, username: str) -> str:
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        expires = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()
        with closing(self._connect()) as connection, connection:
            connection.execute(
                "INSERT INTO sessions VALUES (?, ?, ?)", (token_hash, username, expires)
            )
        return token

    def get_session_user(self, token: str | None) -> dict[str, str] | None:
        if not token:
            return None
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        now = datetime.now(timezone.utc).isoformat()
        with closing(self._connect()) as connection, connection:
            row = connection.execute(
                "SELECT users.* FROM sessions JOIN users USING(username) "
                "WHERE token_hash = ? AND expires_at > ?",
                (token_hash, now),
            ).fetchone()
        return self._public_user(row) if row else None

    def delete_session(self, token: str | None) -> None:
        if token:
            token_hash = hashlib.sha256(token.encode()).hexdigest()
            with closing(self._connect()) as connection, connection:
                connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
