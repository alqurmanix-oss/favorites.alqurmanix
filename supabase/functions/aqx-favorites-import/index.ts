import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Vary": "Origin",
};
function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}
const issuer = "https://fkiokwwztbyztleeuwks.supabase.co/auth/v1";
function verifiedClaims(token: string) {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    if (claims?.iss !== issuer || claims?.role !== "authenticated") return null;
    if (typeof claims.sub !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(claims.sub)) return null;
    if (typeof claims.exp !== "number" || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch { return null; }
}
function decodeEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
    const x = e.toLowerCase();
    if (x === "amp") return "&"; if (x === "lt") return "<"; if (x === "gt") return ">";
    if (x === "quot") return '"'; if (x === "apos") return "'";
    if (x === "nbsp") return " ";
    const n = x.startsWith("#x") ? parseInt(x.slice(2), 16) : parseInt(x.slice(1), 10);
    return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
}
function canonicalize(raw: unknown) {
  if (typeof raw !== "string") return null;
  const original = raw.trim();
  if (!/^https?:\/\//i.test(original) || original.length > 2048) return null;
  try {
    const u = new URL(original);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|dclid|mc_cid|mc_eid|igshid)$/i.test(k)) u.searchParams.delete(k);
    }
    u.hostname = u.hostname.toLowerCase();
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
    u.searchParams.sort();
    return { original, canonical: u.toString() };
  } catch { return null; }
}
function parseCsv(input: string) {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field.length || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  if (!rows.length) return [];
  const headers = rows.shift()!.map(x => x.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  return rows.filter(r => r.some(x => x.trim())).map(r => {
    const o: Record<string,string> = {};
    headers.forEach((h,i) => { o[h] = r[i] || ""; });
    return o;
  });
}
function parseNetscapeHtml(input: string) {
  const result: Record<string, unknown>[] = [];
  const folderStack: string[] = [];
  let pendingFolder = "";
  const tokenPattern = /<h3\b[^>]*>([\s\S]*?)<\/h3\s*>|<dl\b[^>]*>|<\/dl\s*>|<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  for (const match of input.matchAll(tokenPattern)) {
    if (match[1] !== undefined) {
      pendingFolder = decodeEntities(match[1].replace(/<[^>]+>/g,"")).trim();
    } else if (/^<dl\b/i.test(match[0])) {
      if (pendingFolder) folderStack.push(pendingFolder);
      pendingFolder = "";
    } else if (/^<\/dl/i.test(match[0])) {
      folderStack.pop();
    } else if (match[2] !== undefined) {
      const attrs = match[2];
      const href = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const addDate = attrs.match(/\badd_date\s*=\s*["']?(\d+)/i);
      const tags = attrs.match(/\btags\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const title = decodeEntities(match[3].replace(/<[^>]+>/g,"")).trim();
      result.push({
        url: decodeEntities(href?.[1] || href?.[2] || href?.[3] || ""),
        title,
        saved_at: addDate?.[1] ? new Date(Number(addDate[1]) * 1000).toISOString() : null,
        tags: (tags?.[1] || tags?.[2] || "").split(",").map(x=>x.trim()).filter(Boolean),
        collections: folderStack.length ? [folderStack.join(" / ")] : [],
      });
    }
  }
  return result;
}
function normalizeRows(format: string, content: string) {
  let source: any[] = [];
  if (format === "json") {
    const parsed = JSON.parse(content);
    source = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed?.bookmarks) ? parsed.bookmarks : [];
  } else if (format === "csv") {
    source = parseCsv(content);
  } else if (["netscape_html","chrome_html","firefox_html","safari_html","edge_html","generic_html"].includes(format)) {
    source = parseNetscapeHtml(content);
  } else throw new Error("unsupported_format");
  const normalized: Record<string,unknown>[] = [];
  const seen = new Set<string>();
  let invalid = 0, duplicatesInFile = 0;
  for (const item of source) {
    if (!item || typeof item !== "object") { invalid++; continue; }
    const link = canonicalize(item.url ?? item.href ?? item.link ?? item.canonical_url);
    if (!link) { invalid++; continue; }
    if (seen.has(link.canonical)) { duplicatesInFile++; continue; }
    seen.add(link.canonical);
    const folder = item.folder_path ?? item.folder ?? item.path;
    const collections = Array.isArray(item.collections) ? item.collections :
      (typeof folder === "string" && folder.trim() ? folder.split(/[\\/]/).map(x=>x.trim()).filter(Boolean) : []);
    const tags = Array.isArray(item.tags) ? item.tags :
      (typeof item.tags === "string" ? item.tags.split(/[,;]/).map((x:string)=>x.trim()).filter(Boolean) : []);
    normalized.push({
      url: link.canonical,
      original_url: link.original,
      title: String(item.title ?? item.name ?? "").slice(0,500),
      description: String(item.description ?? item.notes ?? "").slice(0,4000),
      saved_at: item.saved_at ?? item.add_date ?? item.date_added ?? null,
      tags: tags.slice(0,30).map((x:unknown)=>String(x).slice(0,80)),
      collections: collections.slice(0,20).map((x:unknown)=>String(x).slice(0,80)),
      source_name: String(item.source_name ?? "").slice(0,250),
      source_platform: String(item.source_platform ?? "").slice(0,100),
      language: String(item.language ?? item.lang ?? "").slice(0,35),
      metadata: item.metadata && typeof item.metadata === "object" && !Array.isArray(item.metadata) ? item.metadata : {},
    });
    if (normalized.length >= 10000) break;
  }
  return { items: normalized, source_rows: source.length, invalid, duplicates_in_file, truncated: normalized.length >= 10000 && source.length > normalized.length };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return reply({ error: "authentication_required" }, 401);
  const token = auth.slice(7).trim();
  if (!verifiedClaims(token)) return reply({ error: "invalid_or_untrusted_identity_token" }, 401);

  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > 5 * 1024 * 1024) return reply({ error: "payload_too_large" }, 413);
  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > 5 * 1024 * 1024) return reply({ error: "payload_too_large" }, 413);
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "invalid_payload" }, 400);
  } catch { return reply({ error: "invalid_json" }, 400); }

  if (body.operation === "preview") {
    if (typeof body.content !== "string" || typeof body.source_format !== "string") return reply({ error: "content_and_source_format_required" }, 400);
    try {
      const parsed = normalizeRows(body.source_format, body.content);
      return reply({
        preview: true, count: parsed.items.length, source_rows: parsed.source_rows,
        invalid: parsed.invalid, duplicates_in_file: parsed.duplicates_in_file,
        truncated: parsed.truncated, items: parsed.items,
      });
    } catch (e) {
      return reply({ error: e instanceof Error ? e.message : "parse_failed" }, 400);
    }
  }

  const url = Deno.env.get("SUPABASE_URL");
  const keyMap = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  let key = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (keyMap) { try { const parsed = JSON.parse(keyMap); if (typeof parsed.default === "string") key = parsed.default; } catch { /* fallback */ } }
  if (!url || !key) return reply({ error: "service_configuration_error" }, 500);
  const supabase = createClient(url, key, {
    accessToken: async () => token,
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data: rateRows, error: rateError } = await supabase.rpc("consume_favorites_rate_limit", { p_bucket: "import" });
  if (rateError) return reply({ error: "rate_limit_service_unavailable" }, 503);
  const rate = Array.isArray(rateRows) ? rateRows[0] : null;
  if (!rate?.allowed) return new Response(JSON.stringify({ error: "rate_limit_exceeded", retry_after_seconds: rate?.retry_after_seconds || 60 }), {
    status: 429, headers: { ...cors, "Retry-After": String(rate?.retry_after_seconds || 60) },
  });

  const operation = body.operation;
  let data: unknown, error: { code?: string; message?: string } | null;
  if (operation === "start") {
    ({ data, error } = await supabase.rpc("start_my_favorite_import", {
      p_idempotency_key: typeof body.idempotency_key === "string" ? body.idempotency_key : "",
      p_source_format: typeof body.source_format === "string" ? body.source_format : "",
    }));
  } else if (operation === "batch") {
    if (typeof body.job_id !== "string" || !Array.isArray(body.items) || body.items.length < 1 || body.items.length > 200) {
      return reply({ error: "batch_requires_job_id_and_1_to_200_items" }, 400);
    }
    ({ data, error } = await supabase.rpc("process_my_favorite_import_batch", { p_job_id: body.job_id, p_items: body.items }));
  } else if (operation === "complete" || operation === "cancel") {
    if (typeof body.job_id !== "string") return reply({ error: "job_id_required" }, 400);
    ({ data, error } = await supabase.rpc("complete_my_favorite_import", { p_job_id: body.job_id, p_cancel: operation === "cancel" }));
  } else return reply({ error: "unsupported_operation" }, 400);

  if (error) {
    const status = error.code === "P0002" ? 404 : error.code === "28000" ? 401 : 400;
    return reply({ error: "import_operation_failed", code: error.code || "unknown" }, status);
  }
  return reply({ data });
});
