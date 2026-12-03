import { execFileSync } from "node:child_process";

const EMBEDDING_MODEL = "@cf/baai/bge-m3";
const EMBED_BATCH_SIZE = 8;
const INSERT_BATCH_SIZE = 50;

function getCloudflareToken() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  const auth = JSON.parse(execFileSync("npx", ["wrangler", "auth", "token", "--json"], { encoding: "utf8" }));
  if (!auth.token) throw new Error("Wrangler has no usable authenticated token.");
  return auth.token;
}

function supabaseHeaders(key) {
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (!key.startsWith("sb_secret_")) headers.Authorization = `Bearer ${key}`;
  return headers;
}

async function getEmbeddings(texts, accountId, cloudflareToken) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${EMBEDDING_MODEL}`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${cloudflareToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: texts }),
    },
  );
  if (!response.ok) throw new Error(`Workers AI embedding failed (HTTP ${response.status}).`);
  const result = await response.json();
  const vectors = result?.result?.data;
  if (!Array.isArray(vectors) || vectors.length !== texts.length || vectors.some((v) => v.length !== 1024)) {
    throw new Error("Workers AI returned an unexpected embedding shape.");
  }
  return vectors;
}

async function main() {
  let rawInput = "";
  for await (const chunk of process.stdin) rawInput += chunk;
  const input = JSON.parse(rawInput);
  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!supabaseUrl || !supabaseKey || !accountId) throw new Error("Supabase or Cloudflare settings are missing.");
  if (!input.source_path || !input.source_name || !Array.isArray(input.chunks) || !input.chunks.length) {
    throw new Error("Ingestion payload is incomplete.");
  }

  const token = getCloudflareToken();
  const embeddings = [];
  for (let offset = 0; offset < input.chunks.length; offset += EMBED_BATCH_SIZE) {
    embeddings.push(...await getEmbeddings(input.chunks.slice(offset, offset + EMBED_BATCH_SIZE), accountId, token));
  }

  const headers = supabaseHeaders(supabaseKey);
  const deleteUrl = new URL(`${supabaseUrl}/rest/v1/knowledge_chunks`);
  deleteUrl.searchParams.set("source_path", `eq.${input.source_path}`);
  const deleted = await fetch(deleteUrl, { method: "DELETE", headers });
  if (!deleted.ok) throw new Error(`Supabase could not replace the source (HTTP ${deleted.status}).`);

  const rows = input.chunks.map((content, index) => ({
    source_path: input.source_path,
    chunk_index: index,
    source_name: input.source_name,
    content,
    embedding: embeddings[index],
  }));
  for (let offset = 0; offset < rows.length; offset += INSERT_BATCH_SIZE) {
    const url = new URL(`${supabaseUrl}/rest/v1/knowledge_chunks`);
    url.searchParams.set("on_conflict", "source_path,chunk_index");
    const response = await fetch(url, {
      method: "POST",
      headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(rows.slice(offset, offset + INSERT_BATCH_SIZE)),
    });
    if (!response.ok) throw new Error(`Supabase could not save chunks (HTTP ${response.status}).`);
  }
  process.stdout.write(JSON.stringify({ indexed: rows.length }));
}

main().catch((error) => {
  process.stderr.write(`${error.message || "Remote ingestion failed."}\n`);
  process.exitCode = 1;
});
