"""Optional FastAPI application for local chat and training controls."""

from pathlib import Path
import json
import logging
import math
import os
import re
import threading
from typing import Any

from tamizhi_llm.config import AppConfig
from tamizhi_llm.data.accounts import AccountStore
from tamizhi_llm.data.conversations import ConversationStore
from tamizhi_llm.data.thirukkural import answer_thirukkural_request
from tamizhi_llm.inference.local_gguf import LocalGGUFChatClient
from tamizhi_llm.tokenization.character import CharacterTokenizer
from tamizhi_llm.training.trainer import train

logger = logging.getLogger(__name__)


class LocalModelService:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._state_lock = threading.Lock()
        self.conversations = ConversationStore()
        self.llm = LocalGGUFChatClient()
        self.training: dict[str, Any] = {
            "state": "idle",
            "message": "Ready",
            "error": None,
            "step": 0,
            "total_steps": 0,
            "loss": None,
        }

    def status(self) -> dict[str, Any]:
        checkpoint = Path("checkpoints/latest.pt")
        corpus = Path("data/processed/train.txt")
        return {
            "model_ready": checkpoint.exists(),
            "checkpoint": str(checkpoint),
            "training_data_ready": corpus.exists() and corpus.stat().st_size > 0,
            "chat_model": self.llm.model,
            "chat_model_available": self.llm.model_available(),
            "training": self._training_snapshot(),
        }

    def _training_snapshot(self) -> dict[str, Any]:
        with self._state_lock:
            return self.training.copy()

    def start_conversation(self, user_id: str, conversation_id: str | None) -> str:
        if conversation_id is None:
            return self.conversations.create(user_id)["id"]
        conversation = self.conversations.get(user_id, conversation_id)
        if conversation is None:
            raise KeyError(conversation_id)
        return conversation["id"]

    def stream_chat(self, user_id: str, conversation_id: str, message: str):
        conversation_lock = self.conversations.lock_for(user_id, conversation_id)
        with conversation_lock:
            self.conversations.append(user_id, conversation_id, "user", message)
            conversation = self.conversations.get(user_id, conversation_id)
            assert conversation is not None
            prior_messages = conversation["messages"][:-1]
            kural_context = any(
                item["role"] == "assistant"
                and re.match(r"^\s*(?:\*\*)?திருக்குறள்\s+\d+\s*:", item["content"])
                for item in prior_messages[-6:]
            )
            history = [
                {"role": item["role"], "content": item["content"]}
                for item in conversation["messages"][-20:]
            ]
            messages = [
                {
                    "role": "system",
                    "content": (
                        "You are Tamizhi, a helpful multilingual assistant. Understand and respond "
                        "to Tamil written in Tamil script, English, and Tanglish (Tamil written "
                        "using Latin letters, including informal spelling variants and mixed "
                        "Tamil-English sentences. Understand common alternate spellings and "
                        "code-mixing (for example, vanakkam/vanakam and epdi/eppadi when "
                        "context makes the intended Tamil clear). Reply naturally in the "
                        "language and script the user used. Do not translate, transliterate, "
                        "repeat the question, or provide alternate wordings unless the user "
                        "explicitly asks. When asked, support transliteration between Tamil "
                        "script and Latin-script Tanglish. Romanized Tamil has no single "
                        "standard spelling, so preserve the user's style unless they specify a "
                        "convention. Ask a short clarification when a phrase is too ambiguous "
                        "to transliterate reliably. Never show internal reasoning or text "
                        "inside think tags. "
                        "Be accurate, distinguish facts from uncertainty, and never claim you "
                        "can do something you cannot.\n/no_think"
                    ),
                },
                *history,
            ]
            yield self._sse("conversation", {"conversation_id": conversation_id})
            kural_answer = answer_thirukkural_request(
                message, in_thirukkural_context=kural_context
            )
            if kural_answer is not None:
                self.conversations.append(user_id, conversation_id, "assistant", kural_answer)
                yield self._sse("token", {"text": kural_answer})
                yield self._sse("done", {"conversation_id": conversation_id})
                return

            answer_parts: list[str] = []
            saved = False
            try:
                for token in self.llm.stream(messages):
                    answer_parts.append(token)
                    yield self._sse("token", {"text": token})
                answer = "".join(answer_parts).strip()
                if not answer:
                    yield self._sse("error", {"message": "The model returned an empty response."})
                    return
                self.conversations.append(user_id, conversation_id, "assistant", answer)
                saved = True
                yield self._sse("done", {"conversation_id": conversation_id})
            except Exception:
                logger.exception("Streaming model response failed")
                yield self._sse(
                    "error",
                    {
                        "message": "The local model is not ready. Install the local-llm extra and run `python -m tamizhi_llm download-model`."
                    },
                )
            finally:
                if answer_parts and not saved:
                    partial = "".join(answer_parts).strip()
                    if partial:
                        self.conversations.append(user_id, conversation_id, "assistant", partial)

    @staticmethod
    def _sse(event: str, payload: dict[str, Any]) -> str:
        return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"

    def start_training(self, steps: int | None) -> None:
        with self._lock:
            if self._training_snapshot()["state"] == "running":
                raise RuntimeError("Training is already running")
            corpus_path = Path("data/processed/train.txt")
            if not corpus_path.exists() or corpus_path.stat().st_size == 0:
                raise FileNotFoundError(
                    "Prepare a non-empty data/processed/train.txt before starting training"
                )
            with self._state_lock:
                self.training = {
                    "state": "running",
                    "message": "Training started",
                    "error": None,
                    "step": 0,
                    "total_steps": steps or AppConfig.from_file("configs/small.json").training.max_steps,
                    "loss": None,
                }
        thread = threading.Thread(target=self._run_training, args=(steps,), daemon=True)
        thread.start()

    def _run_training(self, steps: int | None) -> None:
        try:
            config = AppConfig.from_file("configs/small.json")
            training_text = Path(config.data.train_path).read_text(encoding="utf-8").splitlines()
            tokenizer = CharacterTokenizer.train([line for line in training_text if line])
            train(config, tokenizer, steps, self._training_progress)
            try:
                tokenizer.save("outputs/tokenizer")
            except OSError:
                logger.exception("Could not update the optional tokenizer sidecar")
            with self._lock:
                with self._state_lock:
                    self.training.update(
                        {"state": "complete", "message": "Training complete", "error": None}
                    )
        except Exception as error:
            logger.exception("Training job failed")
            with self._lock:
                with self._state_lock:
                    self.training.update(
                        {
                            "state": "failed",
                            "message": "Training failed. Check the server log for details.",
                            "error": None,
                        }
                    )

    def _training_progress(self, step: int, total_steps: int, loss: float) -> None:
        with self._state_lock:
            self.training.update(
                {
                    "step": step,
                    "total_steps": total_steps,
                    "loss": loss if math.isfinite(loss) else None,
                }
            )


def create_app():
    try:
        from fastapi import FastAPI, HTTPException, Request
        from fastapi.responses import FileResponse, Response, StreamingResponse
        from fastapi.staticfiles import StaticFiles
        from pydantic import BaseModel, Field
    except ImportError as exc:
        raise RuntimeError("Install web support with: python -m pip install -e '.[web]'") from exc

    host = os.environ.get("TAMIZHI_HOST", "127.0.0.1")
    auth_header = os.environ.get("TAMIZHI_AUTH_HEADER", "").strip().lower()
    if auth_header and not re.fullmatch(r"[a-z0-9-]+", auth_header):
        raise RuntimeError("TAMIZHI_AUTH_HEADER must be a valid HTTP header name")
    if host not in {"127.0.0.1", "localhost", "::1"} and not auth_header:
        raise RuntimeError(
            "Refusing a non-local bind without TAMIZHI_AUTH_HEADER; put the app behind a trusted auth proxy"
        )

    app = FastAPI(title="Tamizhi LLM", docs_url=None, redoc_url=None)
    service = LocalModelService()
    accounts = AccountStore()
    trainer_users = {
        value.strip()
        for value in os.environ.get("TAMIZHI_TRAINER_USERS", "").split(",")
        if value.strip()
    }
    static_dir = Path(__file__).parent / "static"
    app.mount("/static", StaticFiles(directory=static_dir), name="static")

    class ChatRequest(BaseModel):
        message: str = Field(min_length=1, max_length=2000)
        conversation_id: str | None = None

    class TrainRequest(BaseModel):
        steps: int = Field(default=1000, ge=1, le=100000)

    class AuthRequest(BaseModel):
        username: str = Field(min_length=3, max_length=32)
        password: str = Field(min_length=1, max_length=256)
        display_name: str | None = Field(default=None, max_length=80)

    class ProfileRequest(BaseModel):
        display_name: str = Field(min_length=1, max_length=80)

    def authenticated_user(request: Request) -> str | None:
        if auth_header:
            user = request.headers.get(auth_header, "").strip()
            if not user:
                raise HTTPException(status_code=401, detail="Sign-in required")
            return user
        user = accounts.get_session_user(request.cookies.get("tamizhi_session"))
        return user["username"] if user else None

    def require_user(request: Request) -> str:
        user = authenticated_user(request)
        if not user:
            raise HTTPException(status_code=401, detail="Sign in to continue")
        return user

    @app.get("/")
    def home():
        return FileResponse(static_dir / "index.html")

    @app.get("/healthz")
    def health():
        return {"status": "ok"}

    @app.get("/api/status")
    def get_status(request: Request):
        require_user(request)
        return service.status()

    def user_id(request: Request) -> str:
        return require_user(request)

    @app.get("/api/auth/session")
    def auth_session(request: Request):
        if auth_header:
            user = authenticated_user(request)
            return {"authenticated": True, "mode": "proxy", "user": {"username": user, "display_name": user}}
        user = accounts.get_session_user(request.cookies.get("tamizhi_session"))
        return {"authenticated": user is not None, "mode": "local", "user": user}

    @app.post("/api/auth/signup")
    def signup(payload: AuthRequest, response: Response, request: Request):
        if auth_header:
            raise HTTPException(status_code=404, detail="Accounts are managed by the sign-in provider")
        if not payload.display_name:
            raise HTTPException(status_code=422, detail="Display name is required")
        try:
            user = accounts.create_user(payload.username, payload.display_name, payload.password)
        except ValueError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        token = accounts.create_session(user["username"])
        response.set_cookie(
            "tamizhi_session", token, max_age=30 * 24 * 60 * 60, httponly=True,
            samesite="strict", secure=request.url.scheme == "https", path="/",
        )
        return {"authenticated": True, "mode": "local", "user": user}

    @app.post("/api/auth/login")
    def login(payload: AuthRequest, response: Response, request: Request):
        if auth_header:
            raise HTTPException(status_code=404, detail="Accounts are managed by the sign-in provider")
        user = accounts.authenticate(payload.username, payload.password)
        if not user:
            raise HTTPException(status_code=401, detail="Username or password is incorrect")
        token = accounts.create_session(user["username"])
        response.set_cookie(
            "tamizhi_session", token, max_age=30 * 24 * 60 * 60, httponly=True,
            samesite="strict", secure=request.url.scheme == "https", path="/",
        )
        return {"authenticated": True, "mode": "local", "user": user}

    @app.post("/api/auth/logout")
    def logout(request: Request, response: Response):
        if not auth_header:
            accounts.delete_session(request.cookies.get("tamizhi_session"))
        response.delete_cookie("tamizhi_session", path="/")
        return {"authenticated": False}

    @app.put("/api/profile")
    def update_profile(payload: ProfileRequest, request: Request):
        username = require_user(request)
        if auth_header:
            raise HTTPException(status_code=403, detail="Profile details are managed by the sign-in provider")
        try:
            return accounts.update_display_name(username, payload.display_name)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @app.get("/api/conversations")
    def list_conversations(request: Request):
        return service.conversations.list(user_id(request))

    @app.get("/api/conversations/{conversation_id}")
    def get_conversation(conversation_id: str, request: Request):
        try:
            conversation = service.conversations.get(user_id(request), conversation_id)
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid conversation id") from error
        if conversation is None:
            raise HTTPException(status_code=404, detail="Conversation not found")
        return conversation

    @app.delete("/api/conversations/{conversation_id}")
    def delete_conversation(conversation_id: str, request: Request):
        try:
            deleted = service.conversations.delete(user_id(request), conversation_id)
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid conversation id") from error
        if not deleted:
            raise HTTPException(status_code=404, detail="Conversation not found")
        return {"deleted": True}

    @app.post("/api/chat/stream")
    def stream_chat(request: ChatRequest, http_request: Request):
        user = user_id(http_request)
        if not request.message.strip():
            raise HTTPException(status_code=422, detail="Message cannot be blank")
        conversation_id = request.conversation_id
        try:
            conversation_id = service.start_conversation(user, conversation_id)
        except (KeyError, ValueError) as error:
            raise HTTPException(status_code=404, detail="Conversation not found") from error
        return StreamingResponse(
            service.stream_chat(user, conversation_id, request.message.strip()),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @app.post("/api/train")
    def start_training(request: TrainRequest, http_request: Request):
        user = require_user(http_request)
        if auth_header and (not trainer_users or user not in trainer_users):
            raise HTTPException(status_code=403, detail="Training is restricted to configured trainers")
        try:
            service.start_training(request.steps)
        except (RuntimeError, FileNotFoundError) as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        return service.status()

    return app


def run() -> None:
    try:
        import uvicorn
    except ImportError as exc:
        raise RuntimeError("Install web support with: python -m pip install -e '.[web]'") from exc
    host = os.environ.get("TAMIZHI_HOST", "127.0.0.1")
    port = int(os.environ.get("TAMIZHI_PORT", "8000"))
    uvicorn.run(create_app(), host=host, port=port)
