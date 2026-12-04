# API access for other agents

The hosted service provides an OpenAI-compatible chat completions endpoint. The API base URL is `https://ai.makelifeeasy.co.in/v1`; send chat requests to `/chat/completions` with a bearer token.

## Create an API token

1. Sign in at `https://ai.makelifeeasy.co.in`.
2. Open **Account → API access**.
3. Enter a token name and choose an expiration (1 hour, 24 hours, 7 days, or 30 days).
4. Copy the token when it appears. It is shown only once; the database stores only its hash.

You can have up to ten active tokens. Revoke one from the same screen to disable it immediately. Tokens are scoped to chat completions and cannot manage the account or other tokens.

## Call from an agent

Use this endpoint:

```text
POST https://ai.makelifeeasy.co.in/v1/chat/completions
Authorization: Bearer YOUR_API_TOKEN
Content-Type: application/json
```

Example request:

```json
{
  "model": "tamizhi-ai",
  "messages": [
    { "role": "system", "content": "Answer briefly." },
    { "role": "user", "content": "வணக்கம்!" }
  ]
}
```

The endpoint supports both ordinary JSON completion responses and streaming (`"stream": true`). Conversation history is supplied by the caller in `messages`; requests are not saved to the account's chat history.

Python example using the OpenAI client:

```python
from openai import OpenAI

client = OpenAI(
    base_url="https://ai.makelifeeasy.co.in/v1",
    api_key="YOUR_API_TOKEN",
)

response = client.chat.completions.create(
    model="tamizhi-ai",
    messages=[{"role": "user", "content": "வணக்கம்!"}],
)
print(response.choices[0].message.content)
```

Keep tokens in your agent's server-side secret store. Don't place them in browser JavaScript, public repositories, or shared logs. The service's inference usage limits still apply.
