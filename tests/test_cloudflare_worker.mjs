import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

import worker from "../cloudflare/worker.js";

const supabaseUrl = "https://project.example.supabase.co";
const { privateKey, publicKey } = await generateKeyPair("RS256");
const signingJwk = {
  ...(await exportJWK(publicKey)),
  kid: "test-key",
  alg: "RS256",
  use: "sig",
};
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (new URL(input).href === `${supabaseUrl}/auth/v1/.well-known/jwks.json`) {
    return Response.json({ keys: [signingJwk] });
  }
  return originalFetch(input, init);
};

test.after(() => {
  globalThis.fetch = originalFetch;
});

async function createToken({
  email = "user@example.com",
  sub = "supabase-user-1",
  role = "authenticated",
} = {}) {
  return new SignJWT({ email, role, user_metadata: { display_name: "Test User" } })
    .setProtectedHeader({ alg: "RS256", kid: signingJwk.kid })
    .setSubject(sub)
    .setIssuer(`${supabaseUrl}/auth/v1`)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

function createDatabase() {
  const state = { users: new Map(), sessions: new Map(), conversations: new Map(), messages: [] };
  const prepare = (sql) => ({
    bind(...values) {
      const statement = { sql: sql.replace(/\s+/g, " ").trim(), values };
      return {
        ...statement,
        async run() {
          return run(statement);
        },
        async first() {
          return first(statement);
        },
        async all() {
          return all(statement);
        },
      };
    },
  });
  const run = async ({ sql, values }) => {
    if (sql.startsWith("INSERT INTO users")) {
      if (values.length === 6) {
        const [id, email, display_name, password_hash, created_at, last_login_at] = values;
        if (!state.users.has(id)) state.users.set(id, { id, email, display_name, password_hash, created_at, last_login_at });
      } else {
        const [id, email, display_name, created_at, last_login_at] = values;
        if (!state.users.has(id)) state.users.set(id, { id, email, display_name, created_at, last_login_at });
      }
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("INSERT INTO auth_sessions")) {
      const [id, user_id, created_at, expires_at] = values;
      state.sessions.set(id, { id, user_id, created_at, expires_at });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("DELETE FROM auth_sessions WHERE id = ?")) {
      const deleted = state.sessions.delete(values[0]);
      return { meta: { changes: deleted ? 1 : 0 } };
    }
    if (sql.startsWith("UPDATE users SET email = ?") && sql.includes("last_login_at")) {
      const [email, last_login_at, id] = values;
      const user = state.users.get(id);
      if (user) Object.assign(user, { email, last_login_at });
      return { meta: { changes: user ? 1 : 0 } };
    }
    if (sql.startsWith("UPDATE users SET email = ?")) {
      const [email, id] = values;
      const user = state.users.get(id);
      if (user) user.email = email;
      return { meta: { changes: user ? 1 : 0 } };
    }
    if (sql.startsWith("UPDATE users SET display_name = ?")) {
      const [display_name, id] = values;
      const user = state.users.get(id);
      if (user) user.display_name = display_name;
      return { meta: { changes: user ? 1 : 0 } };
    }
    if (sql.startsWith("INSERT INTO conversations")) {
      const [id, user_id, title, created_at, updated_at] = values;
      state.conversations.set(id, { id, user_id, title, created_at, updated_at });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE conversations SET updated_at")) {
      const [updated_at, id, user_id] = values;
      const conversation = state.conversations.get(id);
      if (conversation?.user_id === user_id) conversation.updated_at = updated_at;
      return { meta: { changes: conversation?.user_id === user_id ? 1 : 0 } };
    }
    if (sql.startsWith("INSERT INTO messages")) {
      const [id, conversation_id, user_id, content, attachmentsOrDate, maybeDate] = values;
      const userMessage = sql.includes("'user'");
      state.messages.push({
        id,
        conversation_id,
        user_id,
        role: userMessage ? "user" : "assistant",
        content,
        attachments_json: userMessage ? attachmentsOrDate : "[]",
        created_at: userMessage ? maybeDate : attachmentsOrDate,
      });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("DELETE FROM messages")) {
      const [conversation_id, user_id] = values;
      const oldLength = state.messages.length;
      state.messages = state.messages.filter(
        (message) => message.conversation_id !== conversation_id || message.user_id !== user_id,
      );
      return { meta: { changes: oldLength - state.messages.length } };
    }
    if (sql.startsWith("DELETE FROM conversations")) {
      const [id, user_id] = values;
      const conversation = state.conversations.get(id);
      const deleted = conversation?.user_id === user_id;
      if (deleted) state.conversations.delete(id);
      return { meta: { changes: deleted ? 1 : 0 } };
    }
    throw new Error(`Unsupported test SQL: ${sql}`);
  };
  const first = async ({ sql, values }) => {
    if (sql.includes("FROM auth_sessions")) {
      const session = state.sessions.get(values[0]);
      if (!session || session.expires_at <= values[1]) return null;
      return state.users.get(session.user_id) || null;
    }
    if (sql.includes("FROM users WHERE email = ?")) {
      return [...state.users.values()].find((user) => user.email === values[0]) || null;
    }
    if (sql.includes("FROM users")) return state.users.get(values[0]) || null;
    if (sql.includes("FROM conversations") && sql.includes("user_id = ?")) {
      const conversation = state.conversations.get(values[0]);
      return conversation?.user_id === values[1] ? conversation : null;
    }
    if (sql.includes("FROM conversations")) return state.conversations.get(values[0]) || null;
    throw new Error(`Unsupported test SQL: ${sql}`);
  };
  const all = async ({ sql, values }) => {
    if (sql.includes("FROM conversations")) {
      return {
        results: [...state.conversations.values()]
          .filter((conversation) => conversation.user_id === values[0])
          .sort((left, right) => right.updated_at.localeCompare(left.updated_at)),
      };
    }
    if (sql.includes("FROM messages")) {
      const [conversation_id, user_id] = values;
      const messages = state.messages
        .filter((message) => message.conversation_id === conversation_id && message.user_id === user_id)
        .sort((left, right) => left.created_at.localeCompare(right.created_at));
      if (sql.includes("LIMIT ?")) return { results: messages.slice(-values[2]) };
      return { results: messages };
    }
    throw new Error(`Unsupported test SQL: ${sql}`);
  };
  return {
    state,
    prepare,
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await run(statement));
      return results;
    },
  };
}

function createModelStream(responses) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const response of responses) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ response })}\n\n`));
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
}

function createEnvironment(aiResult = "Vanakkam!") {
  const calls = [];
  const assetRequests = [];
  const DB = createDatabase();
  return {
    calls,
    assetRequests,
    DB,
    env: {
      SUPABASE_URL: supabaseUrl,
      SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
      DB,
      AI: {
        async run(model, options) {
          calls.push({ model, options });
          if (options.stream) {
            return aiResult instanceof ReadableStream
              ? aiResult
              : createModelStream([aiResult]);
          }
          return { response: aiResult };
        },
      },
      ASSETS: {
        async fetch(request) {
          assetRequests.push(new URL(request.url));
          return new Response(
            '<!doctype html><head></head><body><script src="/static/app.js?v=9"></script></body>',
          );
        },
      },
    },
  };
}

async function authRequest(url, init = {}, token) {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return new Request(url, { ...init, headers });
}

test("serves hosted assets with the app and document parsers", async () => {
  const { env } = createEnvironment();
  const response = await worker.fetch(new Request("https://ai.example/"), env);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /TAMIZHI_WORKERS_AI = true/);
  assert.match(html, /document-parsers\.bundle\.js/);
  assert.doesNotMatch(html, /supabase/i);
  assert.match(html, /app\.bundle\.js\?v=9/);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("maps static asset URLs to the Worker asset directory", async () => {
  const { env, assetRequests } = createEnvironment();
  const response = await worker.fetch(
    new Request("https://ai.example/static/app.bundle.js?v=9"),
    env,
  );

  assert.equal(response.status, 200);
  assert.equal(assetRequests[0].pathname, "/app.bundle.js");
  assert.equal(assetRequests[0].search, "?v=9");
});

test("rejects API requests without a session cookie", async () => {
  const { env, calls } = createEnvironment();
  const response = await worker.fetch(
    new Request("https://ai.example/api/auth/session"),
    env,
  );

  assert.equal(response.status, 401);
  assert.deepEqual(calls, []);
});

test("creates a D1 account and session cookie", async () => {
  const { env } = createEnvironment();
  const response = await worker.fetch(
    new Request("https://ai.example/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: " User@Example.com ",
        password: "secret-password",
        display_name: "Test User",
      }),
    }),
    env,
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie") || "", /^tamizhi_session=/);
  const body = await response.json();
  assert.equal(body.authenticated, true);
  assert.equal(body.mode, "d1");
  assert.equal(body.user.email, "user@example.com");
});

test("returns a generic password recovery response", async () => {
  const { env } = createEnvironment();
  const response = await worker.fetch(
    new Request("https://ai.example/api/auth/recover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "unknown@example.com" }),
    }),
    env,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sent: true });
});

test("serves the hosted model status to guests", async () => {
  const { env } = createEnvironment();
  const response = await worker.fetch(
    new Request("https://ai.example/api/status"),
    env,
  );
  const status = await response.json();

  assert.equal(response.status, 200);
  assert.equal(status.chat_model_available, true);
});

test("serves guest chat without storing it in D1", async () => {
  const { env, calls, DB } = createEnvironment();
  const response = await worker.fetch(
    new Request("https://ai.example/api/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "Continue the conversation",
        conversation_id: "guest-chat-1",
        history: [{ role: "user", content: "Hello" }],
      }),
    }),
    env,
  );
  const events = await response.text();

  assert.equal(response.status, 200);
  assert.match(events, /event: conversation\ndata: {"conversation_id":"guest-chat-1"}/);
  assert.match(events, /event: token\ndata: {"text":"Vanakkam!"}/);
  assert.equal(calls[0].options.stream, true);
  assert.match(calls[0].options.messages.at(-2).content, /Hello/);
  assert.equal(DB.state.users.size, 0);
  assert.equal(DB.state.conversations.size, 0);
  assert.equal(DB.state.messages.length, 0);
});

test("forwards model tokens before Workers AI finishes generating", async () => {
  const encoder = new TextEncoder();
  let releaseSecondToken;
  const secondToken = new Promise((resolve) => {
    releaseSecondToken = resolve;
  });
  let waitingForSecondToken;
  const waiting = new Promise((resolve) => {
    waitingForSecondToken = resolve;
  });
  const modelStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"response":"First"}\n\n'));
    },
    async pull(controller) {
      waitingForSecondToken();
      await secondToken;
      controller.enqueue(encoder.encode('data: {"response":" second"}\n\n'));
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  const { env, calls } = createEnvironment(modelStream);
  const response = await worker.fetch(
    new Request("https://ai.example/api/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "Say hello" }),
    }),
    env,
  );
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const conversationEvent = await reader.read();
  assert.match(decoder.decode(conversationEvent.value), /event: conversation/);
  const firstTokenEvent = await reader.read();
  assert.match(decoder.decode(firstTokenEvent.value), /event: token\ndata: {"text":"First"}/);

  const nextEventPromise = reader.read();
  await waiting;
  releaseSecondToken();
  const secondTokenEvent = await nextEventPromise;

  assert.match(decoder.decode(secondTokenEvent.value), /event: token\ndata: {"text":" second"}/);
  const doneEvent = await reader.read();
  assert.match(decoder.decode(doneEvent.value), /event: done/);
  assert.equal(calls[0].options.stream, true);
  assert.equal((await reader.read()).done, true);
});

test("restores a D1 user from a session cookie", async () => {
  const { env, DB } = createEnvironment();
  const signup = await worker.fetch(new Request("https://ai.example/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "user@example.com", password: "secret-password", display_name: "Test User" }),
  }), env);
  const cookie = signup.headers.get("set-cookie").split(";")[0];
  const response = await worker.fetch(new Request("https://ai.example/api/auth/session", {
    headers: { Cookie: cookie },
  }), env);
  const session = await response.json();

  assert.equal(signup.status, 200);
  assert.equal(response.status, 200);
  assert.equal(session.mode, "d1");
  assert.equal(session.user.email, "user@example.com");
  assert.equal([...DB.state.users.values()][0].display_name, "Test User");
});

test("persists chat history per user without storing document text", async () => {
  const { env, calls, DB } = createEnvironment("வணக்கம்!");
  const signup = await worker.fetch(new Request("https://ai.example/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "user@example.com", password: "secret-password", display_name: "Test User" }),
  }), env);
  const cookie = signup.headers.get("set-cookie").split(";")[0];
  const request = new Request("https://ai.example/api/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      message: "Say hello",
      documents: [{ name: "notes.txt", text: "Private reference text" }],
    }),
  });
  const response = await worker.fetch(request, env);
  const events = await response.text();
  const conversationId = JSON.parse(events.match(/event: conversation\ndata: (.+)/)[1]).conversation_id;

  assert.equal(response.status, 200);
  assert.equal(calls[0].model, "@cf/qwen/qwen3.8-27b");
  assert.equal(calls[0].options.stream, true);
  assert.match(calls[0].options.messages.at(-1).content, /Private reference text/);
  assert.match(events, /event: token\ndata: {"text":"வணக்கம்!"}/);
  assert.equal(DB.state.messages.length, 2);
  assert.equal(DB.state.messages[0].content, "Say hello");
  assert.equal(DB.state.messages[0].attachments_json, '[{"name":"notes.txt"}]');
  assert.equal(JSON.stringify(DB.state.messages).includes("Private reference text"), false);

  const foreignSignup = await worker.fetch(new Request("https://ai.example/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "other@example.com", password: "secret-password", display_name: "Other User" }),
  }), env);
  const foreignCookie = foreignSignup.headers.get("set-cookie").split(";")[0];
  const foreignRequest = new Request(`https://ai.example/api/conversations/${conversationId}`, {
    headers: { Cookie: foreignCookie },
  });
  const foreignResponse = await worker.fetch(foreignRequest, env);
  assert.equal(foreignResponse.status, 404);
});

test("rejects blank chat messages before calling Workers AI", async () => {
  const { env, calls } = createEnvironment();
  const request = new Request("https://ai.example/api/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "   " }),
  });
  const response = await worker.fetch(request, env);

  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});
