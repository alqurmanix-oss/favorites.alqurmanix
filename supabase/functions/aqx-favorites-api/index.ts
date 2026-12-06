import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Expose-Headers": "Retry-After, X-Request-Id",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Vary": "Origin",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function getClientKey(): string | null {
  const keyMap = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (keyMap) {
    try {
      const parsed = JSON.parse(keyMap);
      if (typeof parsed.default === "string") return parsed.default;
    } catch {
      // Fall back to the legacy anon key for older project configurations.
    }
  }
  return Deno.env.get("SUPABASE_ANON_KEY") ?? null;
}

async function readLimitedJson(req: Request, maxBytes = 5 * 1024 * 1024): Promise<{ ok: true; value: unknown } | { ok: false; status: number; error: string }> {
  const declaredLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, status: 413, error: "payload_too_large" };
  }
  if (!req.body) return { ok: true, value: {} };

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413, error: "payload_too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const raw = new TextDecoder().decode(bytes);
  if (!raw.trim()) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
}

function normalizedName(value: string) {
  return value.trim().toLocaleLowerCase();
}

function normalizeExtractedText(value: string): string {
  return value
    .replace(/\u0000/g, "")
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 150000);
}

function chunkExtractedText(value: string, maxChars = 3500, overlap = 220): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length && chunks.length < 100) {
    let end = Math.min(value.length, start + maxChars);
    if (end < value.length) {
      const boundary = value.lastIndexOf("\n", end);
      if (boundary > start + Math.floor(maxChars * 0.55)) end = boundary;
    }
    const chunk = value.slice(start, end).trim();
    if (chunk) chunks.push(chunk.slice(0, 4000));
    if (end >= value.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const TRUSTED_IDENTITY_ISSUER = "https://fkiokwwztbyztleeuwks.supabase.co/auth/v1";

function readVerifiedExternalClaims(token: string): { sub: string; role: string; iss: string; exp: number } | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    if (!claims || typeof claims !== "object") return null;
    if (claims.iss !== TRUSTED_IDENTITY_ISSUER || claims.role !== "authenticated") return null;
    if (typeof claims.sub !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(claims.sub)) return null;
    if (typeof claims.exp !== "number" || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return { sub: claims.sub, role: claims.role, iss: claims.iss, exp: claims.exp };
  } catch {
    return null;
  }
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) return json({ error: "method_not_allowed" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "authentication_required" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const clientKey = getClientKey();
  if (!supabaseUrl || !clientKey) return json({ error: "service_configuration_error" }, 500);

  const token = authorization.slice(7).trim();
  if (!token) return json({ error: "authentication_required" }, 401);

  const supabase = createClient(supabaseUrl, clientKey, {
    accessToken: async () => token,
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  try {
    // verify_jwt=true validates the external OIDC JWT at the Edge gateway before this handler runs.
    // Read only the identity claims after that platform verification; do not call Supabase Auth getUser()
    // because this token is issued by the separate AQX-Identity OIDC issuer, not by this Supabase Auth project.
    const claims = readVerifiedExternalClaims(token);
    if (!claims) return json({ error: "invalid_or_untrusted_identity_token" }, 401);
    const ownerId = claims.sub;

    const trackUsage = async (featureCode: string, units: number, unitKind: string, sourceCode: string) => {
      const { error } = await supabase.rpc("record_my_feature_usage", {
        p_feature_code: featureCode,
        p_units: Math.max(0, Math.trunc(units)),
        p_unit_kind: unitKind,
        p_source_code: sourceCode,
      });
      if (error) console.warn("feature_usage_record_failed", error.code);
    };

    const url = new URL(req.url);
    const suffix = url.pathname.split("/aqx-favorites-api")[1] || "/";
    const route = suffix.replace(/\/+$/, "") || "/";
    const rateBucket = req.method === "GET" || (req.method === "POST" && route === "/search")
      ? "read"
      : (req.method === "POST" && route === "/")
        ? "sync_favorites"
        : (req.method === "POST" && route === "/collections/sync")
          ? "sync_collections"
          : "write";
    const { data: rateData, error: rateError } = await supabase.rpc("consume_favorites_rate_limit", {
      p_bucket: rateBucket,
    });
    if (rateError) {
      console.error("rate_limit_check_failed", rateError.code);
      return json({ error: "rate_limit_service_unavailable" }, 503);
    }
    const rateRows = rateData as { allowed?: boolean; retry_after_seconds?: number }[] | null;
    const rateResult = Array.isArray(rateRows) ? rateRows[0] : null;
    if (!rateResult || rateResult.allowed !== true) {
      const retryAfter = Math.max(1, Number(rateResult?.retry_after_seconds) || 60);
      return new Response(JSON.stringify({ error: "rate_limit_exceeded", retry_after_seconds: retryAfter }), {
        status: 429,
        headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Retry-After": String(retryAfter) },
      });
    }


    if (req.method === "GET" && route === "/archives") {
      const canonicalUrl = url.searchParams.get("canonical_url");
      if (!canonicalUrl || canonicalUrl.length > 2048) return json({ error: "canonical_url_required" }, 400);
      const { data, error } = await supabase.rpc("get_my_favorite_archive", { p_canonical_url: canonicalUrl });
      if (error) return json({ error: "archive_fetch_failed" }, 400);
      if (!data) return json({ error: "archive_not_found" }, 404);
      await trackUsage("archive_read", 1, "requests", "get_archive");
      return json(data);
    }

    if (req.method === "GET" && route === "/search") {
      const query = (url.searchParams.get("q") || "").trim();
      const rawLimit = Number(url.searchParams.get("limit") ?? 20);
      const rawOffset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.trunc(rawLimit))) : 20;
      const offset = Number.isFinite(rawOffset) ? Math.min(10000, Math.max(0, Math.trunc(rawOffset))) : 0;
      if (query.length < 2 || query.length > 200) return json({ error: "invalid_search_query" }, 400);
      const { data, error } = await supabase.rpc("search_my_favorite_archives", {
        p_query: query, p_limit: limit, p_offset: offset,
      });
      if (error) return json({ error: "archive_search_failed" }, 400);
      await trackUsage("keyword_search", 1, "requests", "get_search");
      return json({ data, semantic_available: false });
    }

    if (req.method === "GET" && route === "/plans") {
      const { data, error } = await supabase.rpc("get_subscription_plans");
      if (error) return json({ error: "subscription_plans_fetch_failed" }, 400);
      return json({ plans: Array.isArray(data) ? data : [] });
    }

    if (req.method === "GET" && route === "/usage") {
      const { data, error } = await supabase.rpc("get_my_usage");
      if (error) return json({ error: "usage_fetch_failed" }, 503);
      return json(data ?? { usage: {}, usage_limits: {}, limits_configured: false, enforcement_enabled: false });
    }

    if (req.method === "GET" && route === "/entitlements") {
      const { data, error } = await supabase.rpc("get_my_entitlements");
      if (error) return json({ error: "entitlements_fetch_failed" }, 400);
      return json(data ?? { plan_code: "unavailable", features: {}, usage_limits: {}, limits_configured: false });
    }

    if (req.method === "GET" && route === "/subscription") {
      const { data, error } = await supabase.rpc("get_my_subscription");
      if (error) return json({ error: "subscription_fetch_failed" }, 400);
      return json(data ?? { plan: null, subscription: null });
    }

    if (req.method === "GET" && route === "/collections") {
      const { data, error } = await supabase.rpc("get_my_favorite_collections");
      if (error) return json({ error: "collections_fetch_failed" }, 400);
      await trackUsage("collections_read", 1, "requests", "get_collections");
      return json({ collections: Array.isArray(data) ? data : [] });
    }

    const collectionItemsMatch = route.match(/^\/collections\/([0-9a-f-]{36})\/items$/i);
    if (req.method === "GET" && collectionItemsMatch) {
      const collectionId = collectionItemsMatch[1];
      const rawLimit = Number(url.searchParams.get("limit") ?? 50);
      const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.trunc(rawLimit))) : 50;
      const cursorAddedAt = url.searchParams.get("cursor_added_at");
      const cursorFavoriteId = url.searchParams.get("cursor_favorite_id");
      const cursorMode = url.searchParams.get("pagination") === "cursor";
      if (!!cursorAddedAt !== !!cursorFavoriteId) {
        return json({ error: "invalid_cursor", message: "cursor_added_at and cursor_favorite_id must be supplied together" }, 400);
      }

      if (cursorMode || (cursorAddedAt && cursorFavoriteId)) {
        const parsedDate = cursorAddedAt ? new Date(cursorAddedAt) : null;
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if ((cursorAddedAt && (!parsedDate || !Number.isFinite(parsedDate.getTime()))) || (cursorFavoriteId && !uuidPattern.test(cursorFavoriteId))) {
          return json({ error: "invalid_cursor" }, 400);
        }
        const { data, error } = await supabase.rpc("get_my_favorite_collection_items_cursor", {
          p_collection_id: collectionId,
          p_limit: limit,
          p_cursor_added_at: parsedDate ? parsedDate.toISOString() : null,
          p_cursor_favorite_id: cursorFavoriteId || null,
        });
        if (error) return json({ error: "collection_items_fetch_failed" }, error.code === "P0002" ? 404 : 400);
        await trackUsage("collections_read", 1, "requests", "get_collection_items");
        return json({ data, pagination: "cursor" });
      }

      const rawOffset = Number(url.searchParams.get("offset") ?? 0);
      const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
      const { data, error } = await supabase.rpc("get_my_favorite_collection_items", {
        p_collection_id: collectionId,
        p_limit: limit,
        p_offset: offset,
      });
      if (error) return json({ error: "collection_items_fetch_failed" }, error.code === "P0002" ? 404 : 400);
      await trackUsage("collections_read", 1, "requests", "get_collection_items");
      return json({ data, pagination: "offset" });
    }

    if (req.method === "GET" && route === "/") {
      const rawLimit = Number(url.searchParams.get("limit") ?? 50);
      const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.trunc(rawLimit))) : 50;
      const cursorCreatedAt = url.searchParams.get("cursor_created_at");
      const cursorId = url.searchParams.get("cursor_id");
      const cursorMode = url.searchParams.get("pagination") === "cursor";
      if (!!cursorCreatedAt !== !!cursorId) {
        return json({ error: "invalid_cursor", message: "cursor_created_at and cursor_id must be supplied together" }, 400);
      }

      if (cursorMode || (cursorCreatedAt && cursorId)) {
        const parsedDate = cursorCreatedAt ? new Date(cursorCreatedAt) : null;
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if ((cursorCreatedAt && (!parsedDate || !Number.isFinite(parsedDate.getTime()))) || (cursorId && !uuidPattern.test(cursorId))) {
          return json({ error: "invalid_cursor" }, 400);
        }
        const { data, error } = await supabase.rpc("get_my_favorites_cursor", {
          p_search: url.searchParams.get("search"),
          p_source_type: url.searchParams.get("source_type"),
          p_tag: url.searchParams.get("tag"),
          p_limit: limit,
          p_cursor_created_at: parsedDate ? parsedDate.toISOString() : null,
          p_cursor_id: cursorId || null,
        });
        if (error) return json({ error: "favorites_fetch_failed" }, 400);
        await trackUsage("favorites_read", 1, "requests", "get_favorites");
        return json({ data, pagination: "cursor" });
      }

      const rawOffset = Number(url.searchParams.get("offset") ?? 0);
      const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
      const { data, error } = await supabase.rpc("get_my_favorites", {
        p_search: url.searchParams.get("search"),
        p_source_type: url.searchParams.get("source_type"),
        p_tag: url.searchParams.get("tag"),
        p_limit: limit,
        p_offset: offset,
      });
      if (error) return json({ error: "favorites_fetch_failed" }, 400);
      await trackUsage("favorites_read", 1, "requests", "get_favorites");
      return json({ data, pagination: "offset" });
    }

    const parsedBody = await readLimitedJson(req);
    if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
    const payload = parsedBody.value;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return json({ error: "invalid_payload" }, 400);

    if (req.method === "POST" && route === "/archives") {
      const body = payload as Record<string, unknown>;
      if (typeof body.canonical_url !== "string" || body.canonical_url.length > 2048) {
        return json({ error: "invalid_canonical_url" }, 400);
      }
      let parsedUrl: URL;
      try { parsedUrl = new URL(body.canonical_url); } catch { return json({ error: "invalid_canonical_url" }, 400); }
      if (!["http:", "https:"].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) {
        return json({ error: "invalid_canonical_url" }, 400);
      }
      if (typeof body.content_text !== "string") return json({ error: "content_text_required" }, 400);
      const contentText = normalizeExtractedText(body.content_text);
      if (contentText.length < 20) return json({ error: "content_too_short" }, 400);
      if (contentText.length > 150000) return json({ error: "content_too_large" }, 413);
      const chunks = chunkExtractedText(contentText);
      if (!chunks.length || chunks.length > 100) return json({ error: "archive_chunk_limit_exceeded" }, 413);
      const title = typeof body.page_title === "string" ? body.page_title.trim().slice(0, 500) : "";
      const description = typeof body.description === "string" ? body.description.slice(0, 4000) : null;
      const language = typeof body.language === "string" ? body.language.slice(0, 35) : null;
      const contentType = typeof body.content_type === "string" ? body.content_type.slice(0, 100) : "text/html";
      const wordCount = contentText.split(/\\s+/u).filter(Boolean).length;
      const contentHash = await sha256Hex(contentText);
      const metadata = {
        capture_source: typeof body.capture_source === "string" ? body.capture_source.slice(0, 40) : "aqx_client",
        extractor_version: "aqx-extractor-1",
        captured_url_host: parsedUrl.hostname.slice(0, 253),
      };
      const { data, error } = await supabase.rpc("save_my_favorite_archive", {
        p_canonical_url: body.canonical_url,
        p_page_title: title || parsedUrl.hostname,
        p_description: description,
        p_language: language,
        p_content_type: contentType,
        p_content_hash: contentHash,
        p_word_count: wordCount,
        p_extractor_version: "aqx-extractor-1",
        p_metadata: metadata,
        p_chunks: chunks,
      });
      if (error) {
        const status = error.code === "P0002" ? 404 : 400;
        return json({ error: error.message === "favorite_not_found" ? "favorite_not_found" : "archive_save_failed" }, status);
      }
      await trackUsage("archive_upload", contentText.length, "characters", "post_archive");
      return json({ data, archived: true });
    }

    if (req.method === "POST" && route === "/archives/embeddings") {
      const { data: allowed, error: entitlementError } = await supabase.rpc("has_my_subscription_feature", { p_feature: "semantic_search" });
      if (entitlementError) return json({ error: "entitlement_check_failed" }, 503);
      if (allowed !== true) return json({ error: "feature_not_in_plan", feature: "semantic_search", upgrade_required: true }, 403);

      const body = payload as Record<string, unknown>;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (typeof body.archive_id !== "string" || !uuidPattern.test(body.archive_id)) return json({ error: "invalid_archive_id" }, 400);
      if (typeof body.model_key !== "string" || !/^[a-zA-Z0-9._:-]{1,80}$/.test(body.model_key)) return json({ error: "invalid_model_key" }, 400);
      if (!Array.isArray(body.embeddings) || body.embeddings.length < 1 || body.embeddings.length > 100) return json({ error: "invalid_embeddings" }, 400);
      const embeddings = [];
      for (const item of body.embeddings) {
        if (!item || typeof item !== "object") return json({ error: "invalid_embedding_item" }, 400);
        const row = item as Record<string, unknown>;
        if (!Number.isInteger(row.chunk_index) || Number(row.chunk_index) < 0 || Number(row.chunk_index) >= 100) return json({ error: "invalid_chunk_index" }, 400);
        if (!Array.isArray(row.embedding) || row.embedding.length !== 384 || row.embedding.some((v) => typeof v !== "number" || !Number.isFinite(v))) return json({ error: "invalid_embedding_vector" }, 400);
        embeddings.push({ chunk_index: Number(row.chunk_index), embedding: `[${row.embedding.join(",")}]` });
      }
      const { data, error } = await supabase.rpc("save_my_favorite_archive_embeddings", {
        p_archive_id: body.archive_id, p_model_key: body.model_key, p_embeddings: embeddings,
      });
      if (error) return json({ error: "archive_embedding_save_failed" }, error.code === "P0002" ? 404 : 400);
      await trackUsage("embedding_storage", embeddings.length, "vectors", "post_embeddings");
      return json({ data, embeddings_saved: true });
    }

    if (req.method === "POST" && route === "/search") {
      const body = payload as Record<string, unknown>;
      const query = typeof body.query === "string" ? body.query.trim() : "";
      if (query.length < 2 || query.length > 200) return json({ error: "invalid_search_query" }, 400);
      const rawLimit = Number(body.limit ?? 20);
      const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.trunc(rawLimit))) : 20;
      const { data: keywordData, error: keywordError } = await supabase.rpc("search_my_favorite_archives", {
        p_query: query, p_limit: limit, p_offset: 0,
      });
      if (keywordError) return json({ error: "archive_search_failed" }, 400);
      await trackUsage("keyword_search", 1, "requests", "post_search");
      const embedding = body.query_embedding;
      if (embedding !== undefined && embedding !== null) {
        const { data: allowed, error: entitlementError } = await supabase.rpc("has_my_subscription_feature", { p_feature: "semantic_search" });
        if (entitlementError) return json({ error: "entitlement_check_failed" }, 503);
        if (allowed !== true) return json({ error: "feature_not_in_plan", feature: "semantic_search", upgrade_required: true }, 403);
      }
      if (embedding === undefined || embedding === null) {
        return json({ data: keywordData, semantic_available: false, semantic_reason: "embedding_provider_not_configured" });
      }
      if (!Array.isArray(embedding) || embedding.length !== 384 || embedding.some((v) => typeof v !== "number" || !Number.isFinite(v))) {
        return json({ error: "invalid_query_embedding" }, 400);
      }
      const modelKey = typeof body.model_key === "string" ? body.model_key : "";
      const vectorLiteral = `[${embedding.join(",")}]`;
      const { data: semanticData, error: semanticError } = await supabase.rpc("search_my_favorite_archives_semantic", {
        p_query_embedding: vectorLiteral, p_model_key: modelKey, p_limit: limit,
      });
      if (semanticError) return json({ error: "semantic_search_failed" }, 400);
      await trackUsage("semantic_search", 1, "requests", "post_search");
      return json({ data: keywordData, semantic: semanticData, semantic_available: true });
    }

    if (req.method === "DELETE" && route === "/") {
      const deleteBody = payload as { canonical_url?: unknown };
      if (typeof deleteBody.canonical_url !== "string" || deleteBody.canonical_url.length > 2048) {
        return json({ error: "invalid_canonical_url" }, 400);
      }
      let canonicalUrl: URL;
      try {
        canonicalUrl = new URL(deleteBody.canonical_url);
      } catch {
        return json({ error: "invalid_canonical_url" }, 400);
      }
      if (canonicalUrl.protocol !== "http:" && canonicalUrl.protocol !== "https:") {
        return json({ error: "invalid_canonical_url" }, 400);
      }
      const { data, error } = await supabase.from("favorites")
        .delete()
        .eq("canonical_url", canonicalUrl.href)
        .select("id")
        .maybeSingle();
      if (error) return json({ error: "favorite_delete_failed" }, 400);
      if (data) await trackUsage("favorite_delete", 1, "items", "delete_favorite");
      return json({ deleted: !!data, id: data?.id ?? null });
    }

    const collectionMatch = route.match(/^\/collections\/([0-9a-f-]{36})$/i);
    const collectionId = collectionMatch?.[1];

    if (req.method === "PATCH" && collectionId) {
      const patchBody = payload as Record<string, unknown>;
      const updates: Record<string, unknown> = {};
      if (Object.prototype.hasOwnProperty.call(patchBody, "name")) {
        if (typeof patchBody.name !== "string" || !patchBody.name.trim() || patchBody.name.trim().length > 80) {
          return json({ error: "invalid_collection_name" }, 400);
        }
        updates.name = patchBody.name.trim();
      }
      if (Object.prototype.hasOwnProperty.call(patchBody, "description")) {
        if (patchBody.description !== null && typeof patchBody.description !== "string") return json({ error: "invalid_description" }, 400);
        updates.description = typeof patchBody.description === "string" ? patchBody.description.slice(0, 1000) : null;
      }
      if (Object.prototype.hasOwnProperty.call(patchBody, "color")) {
        if (patchBody.color !== null && (typeof patchBody.color !== "string" || !/^#[0-9a-f]{6}$/i.test(patchBody.color))) {
          return json({ error: "invalid_color" }, 400);
        }
        updates.color = patchBody.color;
      }
      if (Object.prototype.hasOwnProperty.call(patchBody, "icon")) {
        if (patchBody.icon !== null && typeof patchBody.icon !== "string") return json({ error: "invalid_icon" }, 400);
        updates.icon = typeof patchBody.icon === "string" ? patchBody.icon.slice(0, 40) : null;
      }
      if (Object.prototype.hasOwnProperty.call(patchBody, "sort_order")) {
        if (!Number.isInteger(patchBody.sort_order)) return json({ error: "invalid_sort_order" }, 400);
        updates.sort_order = Math.max(-100000, Math.min(100000, Number(patchBody.sort_order)));
      }
      if (Object.keys(updates).length === 0) return json({ error: "no_valid_fields" }, 400);
      const { data, error } = await supabase.from("favorite_collections")
        .update(updates).eq("id", collectionId)
        .select("id,name,description,color,icon,sort_order,created_at,updated_at").maybeSingle();
      if (error) return json({ error: error.code === "23505" ? "collection_name_already_exists" : "collection_update_failed" }, error.code === "23505" ? 409 : 400);
      if (!data) return json({ error: "collection_not_found" }, 404);
      await trackUsage("collection_write", 1, "requests", "patch_collection");
      return json({ collection: data });
    }

    if (req.method === "DELETE" && collectionId) {
      const { data, error } = await supabase.from("favorite_collections")
        .delete().eq("id", collectionId).select("id").maybeSingle();
      if (error) return json({ error: "collection_delete_failed" }, 400);
      if (!data) return json({ error: "collection_not_found" }, 404);
      await trackUsage("collection_write", 1, "requests", "delete_collection");
      return json({ deleted: true, id: data.id });
    }

    const collectionItemMatch = route.match(/^\/collections\/([0-9a-f-]{36})\/items$/i);
    if (collectionItemMatch && req.method === "POST") {
      const itemBody = payload as { canonical_url?: unknown };
      if (typeof itemBody.canonical_url !== "string" || !/^https?:\/\//i.test(itemBody.canonical_url) || itemBody.canonical_url.length > 2048) {
        return json({ error: "invalid_canonical_url" }, 400);
      }
      const { data: favorite, error: favoriteError } = await supabase.from("favorites")
        .select("id").eq("canonical_url", itemBody.canonical_url).maybeSingle();
      if (favoriteError) return json({ error: "favorite_lookup_failed" }, 400);
      if (!favorite) return json({ error: "favorite_not_found" }, 404);
      const { data: inserted, error: insertError } = await supabase.from("favorite_collection_items")
        .upsert(
          { collection_id: collectionItemMatch[1], favorite_id: favorite.id, owner_id: ownerId },
          { onConflict: "collection_id,favorite_id", ignoreDuplicates: true }
        )
        .select("favorite_id")
        .maybeSingle();
      if (insertError) return json({ error: "collection_item_add_failed" }, 400);
      if (inserted) await trackUsage("collection_write", 1, "items", "add_collection_item");
      return json({ added: !!inserted, already_exists: !inserted });
    }

    if (collectionItemMatch && req.method === "DELETE") {
      const itemBody = payload as { canonical_url?: unknown; favorite_id?: unknown };
      let favoriteId = typeof itemBody.favorite_id === "string" ? itemBody.favorite_id : null;
      if (!favoriteId && typeof itemBody.canonical_url === "string") {
        const { data: favorite, error: favoriteError } = await supabase.from("favorites")
          .select("id").eq("canonical_url", itemBody.canonical_url).maybeSingle();
        if (favoriteError) return json({ error: "favorite_lookup_failed" }, 400);
        favoriteId = favorite?.id ?? null;
      }
      if (!favoriteId) return json({ error: "favorite_not_found" }, 404);
      const { data, error } = await supabase.from("favorite_collection_items")
        .delete().eq("collection_id", collectionItemMatch[1]).eq("favorite_id", favoriteId)
        .select("favorite_id").maybeSingle();
      if (error) return json({ error: "collection_item_remove_failed" }, 400);
      if (data) await trackUsage("collection_write", 1, "items", "remove_collection_item");
      return json({ removed: !!data });
    }

    if (req.method === "POST" && route === "/collections/sync") {
      const collections = (payload as { collections?: unknown }).collections;
      if (!Array.isArray(collections) || collections.length > 100) {
        return json({ error: "collections_array_required_max_100" }, 400);
      }

      const { data: existingRows, error: listError } = await supabase
        .from("favorite_collections")
        .select("id,name,description,color,icon,sort_order,created_at,updated_at");
      if (listError) return json({ error: "collections_read_failed" }, 400);

      const known = new Map<string, Record<string, unknown>>();
      for (const row of (existingRows ?? []) as Record<string, unknown>[]) {
        if (typeof row.name === "string") known.set(normalizedName(row.name), row);
      }

      const mappings: { local_id: string | null; remote_id: string; name: string }[] = [];
      let membershipsAdded = 0;
      let totalMembershipsSeen = 0;

      for (let index = 0; index < collections.length; index++) {
        const raw = collections[index];
        if (!raw || typeof raw !== "object") continue;
        const item = raw as Record<string, unknown>;
        const name = typeof item.name === "string" ? item.name.trim().slice(0, 80) : "";
        if (!name) continue;

        const normalized = normalizedName(name);
        let collection = known.get(normalized);
        if (!collection) {
          const color = typeof item.color === "string" && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : null;
          const insertRow = {
            owner_id: ownerId,
            name,
            description: typeof item.description === "string" ? item.description.slice(0, 1000) : null,
            color,
            icon: typeof item.icon === "string" ? item.icon.slice(0, 40) : null,
            sort_order: Number.isInteger(item.sort_order) ? Math.max(-100000, Math.min(100000, Number(item.sort_order))) : index,
          };
          const { data: created, error: createError } = await supabase
            .from("favorite_collections")
            .insert(insertRow)
            .select("id,name,description,color,icon,sort_order,created_at,updated_at")
            .single();
          if (createError) {
            if (createError.code !== "23505") return json({ error: "collection_create_failed" }, 400);
            const { data: refreshed, error: refreshError } = await supabase
              .from("favorite_collections")
              .select("id,name,description,color,icon,sort_order,created_at,updated_at");
            if (refreshError) return json({ error: "collection_lookup_failed" }, 400);
            collection = ((refreshed ?? []) as Record<string, unknown>[]).find(row =>
              typeof row.name === "string" && normalizedName(row.name) === normalized
            );
            if (!collection) return json({ error: "collection_conflict" }, 409);
          } else {
            collection = created as Record<string, unknown>;
          }
          known.set(normalized, collection);
        }

        const remoteId = String(collection.id);
        mappings.push({
          local_id: typeof item.local_id === "string" ? item.local_id.slice(0, 80) : null,
          remote_id: remoteId,
          name: String(collection.name || name),
        });

        const urls = Array.isArray(item.canonical_urls)
          ? item.canonical_urls.filter((value): value is string => typeof value === "string" && /^https?:\/\//i.test(value)).slice(0, 500)
          : [];
        totalMembershipsSeen += urls.length;
        if (totalMembershipsSeen > 2000) return json({ error: "membership_sync_limit_exceeded" }, 413);

        for (let start = 0; start < urls.length; start += 100) {
          const urlBatch = [...new Set(urls.slice(start, start + 100))];
          if (!urlBatch.length) continue;
          const { data: favoriteRows, error: favoriteError } = await supabase
            .from("favorites")
            .select("id,canonical_url")
            .in("canonical_url", urlBatch);
          if (favoriteError) return json({ error: "collection_favorites_lookup_failed" }, 400);
          const favoriteIds = (favoriteRows ?? []).map((row: { id: string }) => row.id);
          if (!favoriteIds.length) continue;

          const { data: linkedRows, error: linkedError } = await supabase
            .from("favorite_collection_items")
            .select("favorite_id")
            .eq("collection_id", remoteId)
            .in("favorite_id", favoriteIds);
          if (linkedError) return json({ error: "collection_membership_lookup_failed" }, 400);
          const linked = new Set((linkedRows ?? []).map((row: { favorite_id: string }) => row.favorite_id));
          const inserts = favoriteIds
            .filter((favoriteId: string) => !linked.has(favoriteId))
            .map((favoriteId: string) => ({ collection_id: remoteId, favorite_id: favoriteId, owner_id: ownerId }));
          for (let batchStart = 0; batchStart < inserts.length; batchStart += 100) {
            const { data: insertedRows, error: insertError } = await supabase
              .from("favorite_collection_items")
              .upsert(inserts.slice(batchStart, batchStart + 100), {
                onConflict: "collection_id,favorite_id",
                ignoreDuplicates: true,
              })
              .select("favorite_id");
            if (insertError) return json({ error: "collection_membership_sync_failed" }, 400);
            membershipsAdded += (insertedRows ?? []).length;
          }
        }
      }
      await trackUsage("collection_sync", mappings.length + membershipsAdded, "items", "sync_collections");
      return json({ synced_collections: mappings.length, memberships_added: membershipsAdded, mappings });
    }

    if (req.method === "POST" && route === "/") {
      const items = (payload as { items?: unknown }).items;
      if (!Array.isArray(items)) return json({ error: "items_array_required" }, 400);
      const { data, error } = await supabase.rpc("sync_guest_favorites", { p_items: items });
      if (error) return json({ error: "favorites_sync_failed" }, 400);
      await trackUsage("favorite_sync", items.length, "items", "post_favorites_sync");
      return json({ synced: data });
    }

    return json({ error: "not_found" }, 404);
  } catch {
    return json({ error: "unexpected_service_error" }, 500);
  }
}

Deno.serve(async (req: Request) => {
  const startedAt = performance.now();
  const requestId = crypto.randomUUID();
  const pathname = new URL(req.url).pathname;
  const safeRoute = pathname.replace(/\/[0-9a-f-]{36}(?=\/|$)/ig, "/:id");
  let status = 500;
  try {
    const response = await handleRequest(req);
    status = response.status;
    const headers = new Headers(response.headers);
    headers.set("X-Request-Id", requestId);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    console.error(JSON.stringify({ event: "api_request_crash", request_id: requestId, error_type: error instanceof Error ? error.name : "unknown" }));
    const response = json({ error: "unexpected_service_error", request_id: requestId }, 500);
    status = 500;
    return new Response(response.body, { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "X-Request-Id": requestId } });
  } finally {
    console.log(JSON.stringify({ event: "api_request_complete", request_id: requestId, method: req.method, route: safeRoute, status, duration_ms: Math.round(performance.now() - startedAt) }));
  }
});
