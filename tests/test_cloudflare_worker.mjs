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
  const state = {
    users: new Map(),
    sessions: new Map(),
    conversations: new Map(),
    messages: [],
    apiTokens: new Map(),
    mediaGenerations: new Map(),
  };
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
    if (sql.startsWith("INSERT INTO api_tokens")) {
      const [id, user_id, name, token_hash, token_prefix, created_at, expires_at] = values;
      state.apiTokens.set(id, { id, user_id, name, token_hash, token_prefix, created_at, expires_at, last_used_at: null, revoked_at: null });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE api_tokens SET last_used_at")) {
      const [last_used_at, id] = values;
      const token = state.apiTokens.get(id);
      if (token) token.last_used_at = last_used_at;
      return { meta: { changes: token ? 1 : 0 } };
    }
    if (sql.startsWith("UPDATE api_tokens SET revoked_at")) {
      const [revoked_at, id, user_id] = values;
      const token = state.apiTokens.get(id);
      if (token?.user_id === user_id && !token.revoked_at) token.revoked_at = revoked_at;
      return { meta: { changes: token?.user_id === user_id && token.revoked_at === revoked_at ? 1 : 0 } };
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
    if (sql.startsWith("INSERT INTO media_generations")) {
      const [id, user_id, conversation_id, kind, prompt, assistant_message_id, created_at, updated_at] = values;
      state.mediaGenerations.set(id, {
        id, user_id, conversation_id, kind, prompt, status: "starting",
        assistant_message_id, created_at, updated_at,
      });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE media_generations SET status = 'completed', object_key = ?, content_type = ?")) {
      const [object_key, content_type, updated_at, id, user_id] = values;
      const generation = state.mediaGenerations.get(id);
      if (generation?.user_id === user_id) Object.assign(generation, { status: "completed", object_key, content_type, updated_at });
      return { meta: { changes: generation?.user_id === user_id ? 1 : 0 } };
    }
    if (sql.startsWith("UPDATE media_generations SET status = 'completed', object_key = ?")) {
      const [object_key, updated_at, id, user_id] = values;
      const generation = state.mediaGenerations.get(id);
      if (generation?.user_id === user_id) Object.assign(generation, { status: "completed", object_key, content_type: "video/mp4", updated_at });
      return { meta: { changes: generation?.user_id === user_id ? 1 : 0 } };
    }
    if (sql.startsWith("UPDATE media_generations SET status = 'failed'")) {
      const [updated_at, id, user_id] = values;
      const generation = state.mediaGenerations.get(id);
      if (generation?.user_id === user_id) Object.assign(generation, { status: "failed", updated_at });
      return { meta: { changes: generation?.user_id === user_id ? 1 : 0 } };
    }
    if (sql.startsWith("UPDATE media_generations SET status = 'queued'")) {
      const [provider_request_id, updated_at, id, user_id] = values;
      const generation = state.mediaGenerations.get(id);
      if (generation?.user_id === user_id) Object.assign(generation, { status: "queued", provider_request_id, updated_at });
      return { meta: { changes: generation?.user_id === user_id ? 1 : 0 } };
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
        created_at: values.length === 5 ? attachmentsOrDate : userMessage ? maybeDate : attachmentsOrDate,
      });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE messages SET content = ?")) {
      const [content, id, user_id] = values;
      const message = state.messages.find((item) => item.id === id && item.user_id === user_id);
      if (message) message.content = content;
      return { meta: { changes: message ? 1 : 0 } };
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
      if (deleted) {
        state.conversations.delete(id);
        for (const [mediaId, media] of state.mediaGenerations) {
          if (media.conversation_id === id && media.user_id === user_id) state.mediaGenerations.delete(mediaId);
        }
      }
      return { meta: { changes: deleted ? 1 : 0 } };
    }
    throw new Error(`Unsupported test SQL: ${sql}`);
  };
  const first = async ({ sql, values }) => {
    if (sql.includes("COUNT(*) AS count FROM media_generations")) {
      return {
        count: [...state.mediaGenerations.values()].filter(
          (item) => item.user_id === values[0] && item.created_at > values[1],
        ).length,
      };
    }
    if (sql.includes("FROM media_generations")) {
      const generation = state.mediaGenerations.get(values[0]);
      return generation?.user_id === values[1] ? generation : null;
    }
    if (sql.includes("COUNT(*) AS count FROM api_tokens")) {
      return { count: [...state.apiTokens.values()].filter((token) => token.user_id === values[0] && !token.revoked_at && token.expires_at > values[1]).length };
    }
    if (sql.includes("FROM api_tokens t JOIN users")) {
      const token = [...state.apiTokens.values()].find((item) => item.token_hash === values[0] && !item.revoked_at && item.expires_at > values[1]);
      const user = token ? state.users.get(token.user_id) : null;
      return token && user ? { ...user, token_id: token.id } : null;
    }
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
    if (sql.includes("FROM media_generations")) {
      return {
        results: [...state.mediaGenerations.values()]
          .filter((item) => item.conversation_id === values[0] && item.user_id === values[1])
          .map(({ object_key }) => ({ object_key })),
      };
    }
    if (sql.includes("FROM api_tokens WHERE user_id = ?")) {
      return { results: [...state.apiTokens.values()].filter((token) => token.user_id === values[0]).slice(-20).reverse() };
    }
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
  const mediaObjects = new Map();
  const DB = createDatabase();
  const MEDIA = {
    async put(key, value, options = {}) {
      const bytes = value instanceof Uint8Array
        ? value
        : new Uint8Array(await new Response(value).arrayBuffer());
      mediaObjects.set(key, { bytes, contentType: options.httpMetadata?.contentType });
    },
    async get(key, options = {}) {
      const object = mediaObjects.get(key);
      if (!object) return null;
      const rangeHeader = options.range?.get?.("range");
      const rangeMatch = rangeHeader?.match(/^bytes=(\d+)-(\d*)$/);
      if (rangeMatch) {
        const offset = Number(rangeMatch[1]);
        const end = rangeMatch[2] ? Number(rangeMatch[2]) : object.bytes.length - 1;
        const length = end - offset + 1;
        return {
          body: new Response(object.bytes.slice(offset, end + 1)).body,
          size: object.bytes.length,
          range: { offset, length },
          httpMetadata: { contentType: object.contentType },
        };
      }
      return {
        body: new Response(object.bytes).body,
        size: object.bytes.length,
        httpMetadata: { contentType: object.contentType },
      };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) mediaObjects.delete(key);
    },
  };
  return {
    calls,
    assetRequests,
    DB,
    mediaObjects,
    env: {
      SUPABASE_URL: supabaseUrl,
      SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
      DB,
      MEDIA,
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

function addTestSession(DB, id = "media-user", sessionId = "media-session") {
  DB.state.users.set(id, {
    id,
    email: `${id}@example.com`,
    display_name: "Media Test User",
    created_at: new Date().toISOString(),
    last_login_at: new Date().toISOString(),
  });
  DB.state.sessions.set(sessionId, {
    id: sessionId,
    user_id: id,
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  });
  return `tamizhi_session=${sessionId}`;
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

test("serves the public API reference and OpenAPI schema", async () => {
  const { env } = createEnvironment();
  const docs = await worker.fetch(new Request("https://ai.example/docs"), env);
  const html = await docs.text();
  const schemaResponse = await worker.fetch(new Request("https://ai.example/openapi.json"), env);
  const schema = await schemaResponse.json();

  assert.equal(docs.status, 200);
  assert.match(html, /API base URL/);
  assert.match(html, /\/v1\/chat\/completions/);
  assert.match(html, /\/api\/tokens/);
  assert.equal(schemaResponse.status, 200);
  assert.equal(schema.servers[0].url, "https://ai.example");
  assert.ok(schema.paths["/v1/chat/completions"].post);
  assert.ok(schema.paths["/api/tokens"].get);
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

test("requires an account session before chat", async () => {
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
  assert.equal(response.status, 401);
  assert.deepEqual(calls, []);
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
  const signup = await worker.fetch(new Request("https://ai.example/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "stream@example.com", password: "secret-password", display_name: "Stream User" }),
  }), env);
  const cookie = signup.headers.get("set-cookie").split(";")[0];
  const response = await worker.fetch(
    new Request("https://ai.example/api/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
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
  const signup = await worker.fetch(new Request("https://ai.example/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "blank@example.com", password: "secret-password", display_name: "Blank User" }),
  }), env);
  const cookie = signup.headers.get("set-cookie").split(";")[0];
  const request = new Request("https://ai.example/api/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ message: "   " }),
  });
  const response = await worker.fetch(request, env);

  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});

test("generates and serves private images from R2", async () => {
  const { env, DB, mediaObjects } = createEnvironment();
  const cookie = addTestSession(DB);
  const imageBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  env.AI.run = async (model, options) => {
    assert.equal(model, "@cf/black-forest-labs/flux-1-schnell");
    assert.equal(options.prompt, "A sunrise over Chennai");
    return { image: Buffer.from(imageBytes).toString("base64") };
  };
  const response = await worker.fetch(new Request("https://ai.example/api/media/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ type: "image", prompt: "A sunrise over Chennai" }),
  }), env);
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.status, "completed");
  assert.equal(mediaObjects.size, 1);
  assert.equal(DB.state.mediaGenerations.get(result.id).status, "completed");
  assert.equal(DB.state.messages.at(-1).content, `[[media:image:${result.id}]]`);

  const asset = await worker.fetch(new Request(`https://ai.example${result.media_url}`, {
    headers: { Cookie: cookie },
  }), env);
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(new Uint8Array(await asset.arrayBuffer()), imageBytes);

  const foreignCookie = addTestSession(DB, "other-media-user", "other-media-session");
  const privateAsset = await worker.fetch(new Request(`https://ai.example${result.media_url}`, {
    headers: { Cookie: foreignCookie },
  }), env);
  assert.equal(privateAsset.status, 404);
});

test("queues video generations and stores completed videos in R2", async () => {
  const { env, DB, mediaObjects } = createEnvironment();
  const cookie = addTestSession(DB, "video-user", "video-session");
  env.FAL_KEY = "test-key";
  const originalTestFetch = globalThis.fetch;
  let submittedVideoRequest;
  let statusRequestPath;
  let resultRequestPath;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    if (url.hostname === "queue.fal.run" && init?.method === "POST") {
      submittedVideoRequest = { path: url.pathname, body: JSON.parse(init.body) };
      return Response.json({ request_id: "fal-request-1" });
    }
    if (url.hostname === "queue.fal.run" && url.pathname.endsWith("/status")) {
      statusRequestPath = url.pathname;
      return Response.json({ status: "COMPLETED" });
    }
    if (url.hostname === "queue.fal.run") {
      resultRequestPath = url.pathname;
      return Response.json({ video: { url: "https://v3.fal.media/video.mp4" } });
    }
    if (url.hostname === "v3.fal.media") {
      return new Response(Uint8Array.from([0, 0, 0, 1]), {
        headers: { "Content-Type": "video/mp4" },
      });
    }
    return originalTestFetch(input, init);
  };

  try {
    const queuedResponse = await worker.fetch(new Request("https://ai.example/api/media/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ type: "video", prompt: "A calm ocean at sunset" }),
    }), env);
    const queued = await queuedResponse.json();
    assert.equal(queuedResponse.status, 202);
    assert.equal(queued.status, "queued");
    assert.equal(DB.state.mediaGenerations.get(queued.id).provider_request_id, "fal-request-1");
    assert.deepEqual(submittedVideoRequest, {
      path: "/fal-ai/kling-video/v2.5-turbo/pro/text-to-video",
      body: { prompt: "A calm ocean at sunset", duration: "10", aspect_ratio: "16:9" },
    });

    const completedResponse = await worker.fetch(new Request(
      `https://ai.example/api/media/jobs/${queued.id}`,
      { headers: { Cookie: cookie } },
    ), env);
    const completed = await completedResponse.json();
    assert.equal(completedResponse.status, 200);
    assert.equal(completed.status, "completed");
    assert.equal(statusRequestPath, "/fal-ai/kling-video/requests/fal-request-1/status");
    assert.equal(resultRequestPath, "/fal-ai/kling-video/requests/fal-request-1");
    assert.equal(mediaObjects.size, 1);
    assert.equal(DB.state.messages.at(-1).content, `[[media:video:${queued.id}]]`);

    const asset = await worker.fetch(new Request(`https://ai.example${completed.media_url}`, {
      headers: { Cookie: cookie },
    }), env);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get("content-type"), "video/mp4");
    assert.deepEqual(new Uint8Array(await asset.arrayBuffer()), Uint8Array.from([0, 0, 0, 1]));

    const partial = await worker.fetch(new Request(`https://ai.example${completed.media_url}`, {
      headers: { Cookie: cookie, Range: "bytes=0-1" },
    }), env);
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get("content-range"), "bytes 0-1/4");
    assert.deepEqual(new Uint8Array(await partial.arrayBuffer()), Uint8Array.from([0, 0]));
  } finally {
    globalThis.fetch = originalTestFetch;
  }
});

test("reports provider access errors when fal.ai rejects a video request", async () => {
  const { env, DB } = createEnvironment();
  const cookie = addTestSession(DB, "video-user", "video-session");
  env.FAL_KEY = "test-key";
  const originalTestFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    if (url.hostname === "queue.fal.run" && init?.method === "POST") {
      return Response.json({ detail: "Forbidden" }, { status: 403 });
    }
    return originalTestFetch(input, init);
  };

  try {
    const response = await worker.fetch(new Request("https://ai.example/api/media/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ type: "video", prompt: "A calm ocean at sunset" }),
    }), env);
    const result = await response.json();

    assert.equal(response.status, 502);
    assert.match(result.detail, /API key permissions and available credits/);
    assert.equal([...DB.state.mediaGenerations.values()][0].status, "failed");
  } finally {
    globalThis.fetch = originalTestFetch;
  }
});

test("creates an expiring API token and serves an authenticated completion", async () => {
  const { env, calls, DB } = createEnvironment("A Tamil reply");
  const signup = await worker.fetch(new Request("https://ai.example/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "api@example.com", password: "secret-password", display_name: "API User" }),
  }), env);
  const cookie = signup.headers.get("set-cookie").split(";")[0];
  const create = await worker.fetch(new Request("https://ai.example/api/tokens", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ name: "Agent test", duration_hours: 24 }),
  }), env);
  const created = await create.json();

  assert.equal(create.status, 201);
  assert.match(created.token, /^tmz_[a-f0-9]{64}$/);
  assert.ok(Date.parse(created.expires_at) > Date.now());
  assert.equal([...DB.state.apiTokens.values()][0].token_hash.length, 64);
  assert.equal([...DB.state.apiTokens.values()][0].token_hash.includes(created.token), false);

  const response = await worker.fetch(new Request("https://ai.example/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${created.token}` },
    body: JSON.stringify({ model: "tamizhi-ai", messages: [{ role: "user", content: "வணக்கம்" }] }),
  }), env);
  const completion = await response.json();

  assert.equal(response.status, 200);
  assert.equal(completion.object, "chat.completion");
  assert.equal(completion.choices[0].message.content, "A Tamil reply");
  assert.equal(calls[0].options.stream, true);
  assert.ok([...DB.state.apiTokens.values()][0].last_used_at);
  assert.equal(DB.state.conversations.size, 0);

  const revoke = await worker.fetch(new Request(`https://ai.example/api/tokens/${created.id}`, {
    method: "DELETE", headers: { Cookie: cookie },
  }), env);
  assert.equal(revoke.status, 200);
  const rejected = await worker.fetch(new Request("https://ai.example/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${created.token}` },
    body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
  }), env);
  assert.equal(rejected.status, 401);
});
