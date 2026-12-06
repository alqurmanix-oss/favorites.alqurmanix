import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || (() => {
  try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default; } catch { return ""; }
})();
const db = createClient(SUPABASE_URL, KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
const cors = (req: Request) => {
  const origin = req.headers.get("origin") || "https://favorites.alqurmanix.com";
  let allowed = false;
  try {
    const u = new URL(origin);
    allowed = u.protocol === "https:" && (u.hostname === "alqurmanix.com" || u.hostname.endsWith(".alqurmanix.com")) && !u.port;
    allowed ||= u.protocol === "chrome-extension:" && /^[a-p]{32}$/.test(u.hostname);
    allowed ||= u.protocol === "moz-extension:" && /^[0-9a-f-]{16,64}$/i.test(u.hostname);
  } catch {}
  return { "Access-Control-Allow-Origin": allowed ? origin : "null", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-aqx-guest-token, x-aqx-review-admin", "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS", "Access-Control-Expose-Headers": "Retry-After", "Vary": "Origin" };
};
const out = (req: Request, data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
class ApiError extends Error { constructor(public code: string, public status = 400, public retryAfterSeconds = 0) { super(code); } }
const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), b => b.toString(16).padStart(2,"0")).join("");
const makeToken = () => { const b = crypto.getRandomValues(new Uint8Array(32)); return btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,""); };
function clientIp(req:Request):string {
  const raw=req.headers.get("cf-connecting-ip")||req.headers.get("x-real-ip")||req.headers.get("x-forwarded-for")||"unknown";
  return raw.split(",")[0].trim().toLowerCase().slice(0,128)||"unknown";
}
async function consumeRateLimit(scope:string,identity:string,limit:number,windowSeconds:number) {
  const salt=Deno.env.get("AQX_FAVORITES_RATE_SALT")||KEY;
  const key=await sha(salt+"|aqx-guest-favorites|"+scope+"|"+identity);
  const {data,error}=await db.rpc("aqx_favorites_consume_rate_limit",{p_key_hash_hex:key,p_limit:limit,p_window_seconds:windowSeconds});
  if(error) {
    console.error("guest_rate_limit_unavailable",JSON.stringify({code:(error as any)?.code,message:(error as any)?.message}));
    throw new ApiError("RATE_LIMIT_SERVICE_UNAVAILABLE",503);
  }
  if(data!==true) throw new ApiError("RATE_LIMITED",429,windowSeconds);
}
async function enforceIpRateLimit(req:Request,scope:string,limit:number,windowSeconds:number) {
  await consumeRateLimit("ip:"+scope,clientIp(req),limit,windowSeconds);
}
async function enforceGuestRateLimit(req:Request,guestId:string,path:string) {
  await consumeRateLimit("guest:all",guestId,120,60);
  if(req.method==="POST"&&path.endsWith("/guest/library-sync")) {
    await enforceIpRateLimit(req,"library-sync",10,900);
    await consumeRateLimit("guest:library-sync",guestId,5,900);
  }
  if(req.method==="POST"&&path.endsWith("/items/import")) await consumeRateLimit("guest:import",guestId,20,60);
  if(req.method==="POST"&&path.endsWith("/reviews")) await consumeRateLimit("guest:review-submit",guestId,5,3600);
  if(req.method==="POST"&&path.endsWith("/guest/device/trust")) await consumeRateLimit("guest:device-trust",guestId,10,3600);
  if(req.method==="POST"&&path.endsWith("/guest/recovery-key")) await consumeRateLimit("guest:recovery-key",guestId,5,3600);
  if(req.method==="GET"&&path.endsWith("/community")) await consumeRateLimit("guest:community",guestId,30,60);
}
const normalizeUrl = (value: unknown) => {
  if (typeof value !== "string" || value.length > 2048) throw new ApiError("invalid_url");
  let u: URL; try { u = new URL(value.trim()); } catch { throw new ApiError("invalid_url"); }
  if (!["http:","https:"].includes(u.protocol) || u.username || u.password) throw new ApiError("invalid_url");
  u.hash = ""; u.hostname = u.hostname.toLowerCase(); u.searchParams.sort();
  const url = u.toString(); return { url, normalized_url: url.replace(/\/$/,"") };
};
async function body(req: Request) {
  const maxBytes=6*1024*1024;
  const declared=Number(req.headers.get("content-length")||0);
  if(Number.isFinite(declared)&&declared>maxBytes)throw new ApiError("payload_too_large",413);
  if(!req.body)throw new ApiError("invalid_json",400);
  const reader=req.body.getReader(),chunks:Uint8Array[]=[];let total=0;
  try {
    while(true){
      const {done,value}=await reader.read();if(done)break;if(!value)continue;
      total+=value.byteLength;
      if(total>maxBytes){await reader.cancel();throw new ApiError("payload_too_large",413);}
      chunks.push(value);
    }
  } catch(e) { if(e instanceof ApiError)throw e; throw new ApiError("invalid_json",400); }
  const bytes=new Uint8Array(total);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  try {
    const v=JSON.parse(new TextDecoder().decode(bytes));
    if(!v||typeof v!=="object"||Array.isArray(v))throw 0;
    return v as Record<string,any>;
  } catch(e) { if(e instanceof ApiError)throw e; throw new ApiError("invalid_json",400); }
}
async function createSession(req: Request) {
  await enforceIpRateLimit(req,"session-create",10,3600);
  const guest_token = makeToken(), guest_id = crypto.randomUUID();
  const expiresAt=new Date(Date.now()+180*86400000).toISOString();
  const { error } = await db.from("aqx_guest_favorites_sessions").insert({
    guest_id, token_hash: await sha(guest_token), user_agent: (req.headers.get("user-agent") || "").slice(0,500),
    expires_at: expiresAt
  });
  if (error) throw error;
  return out(req,{ success:true, guest_id, guest_token, expires_at:expiresAt },201);
}
async function getGuest(req: Request) {
  await enforceIpRateLimit(req,"guest-api-ip",300,60);
  const raw = req.headers.get("x-aqx-guest-token") || "";
  if (raw.length < 8 || raw.length > 256) { await enforceIpRateLimit(req,"guest-auth-failure",20,900); throw new ApiError("GUEST_SESSION_INVALID",401); }
  const hash = await sha(raw);
  const now = new Date().toISOString();
  const { data: session, error: sessionError } = await db.from("aqx_guest_favorites_sessions")
    .select("guest_id,status,expires_at")
    .or("token_hash.eq."+hash+",recovery_key_hash.eq."+hash)
    .is("revoked_at",null)
    .maybeSingle();
  if (sessionError) throw sessionError;
  if (session && session.status === "active" && new Date(session.expires_at).getTime() > Date.now()) {
    const {data:touched,error:touchError}=await db.from("aqx_guest_favorites_sessions")
      .update({last_activity_at:now,expires_at:new Date(Date.now()+180*86400000).toISOString()})
      .eq("guest_id",session.guest_id).eq("status","active").is("revoked_at",null).gt("expires_at",now)
      .select("guest_id").maybeSingle();
    if(touchError)throw touchError;
    if(!touched)throw new ApiError("GUEST_SESSION_INVALID",401);
    return { guest_id:session.guest_id, token:raw };
  }
  const { data: device, error: deviceError } = await db.from("aqx_guest_favorites_devices")
    .select("id,guest_id")
    .eq("device_token_hash",hash)
    .is("revoked_at",null)
    .gt("last_seen_at",new Date(Date.now()-180*86400000).toISOString())
    .maybeSingle();
  if (deviceError) throw deviceError;
  if (!device) { await enforceIpRateLimit(req,"guest-auth-failure",20,900); throw new ApiError("GUEST_SESSION_INVALID",401); }
  const { data: owner, error: ownerError } = await db.from("aqx_guest_favorites_sessions")
    .select("guest_id,status,expires_at")
    .eq("guest_id",device.guest_id).eq("status","active").is("revoked_at",null)
    .gt("expires_at",now)
    .maybeSingle();
  if (ownerError) throw ownerError;
  if (!owner) throw new ApiError("GUEST_SESSION_INVALID",401);
  const [deviceTouch,sessionTouch]=await Promise.all([
    db.from("aqx_guest_favorites_devices").update({last_seen_at:now}).eq("id",device.id)
      .is("revoked_at",null).gt("last_seen_at",new Date(Date.now()-180*86400000).toISOString())
      .select("id").maybeSingle(),
    db.from("aqx_guest_favorites_sessions").update({last_activity_at:now,expires_at:new Date(Date.now()+180*86400000).toISOString()})
      .eq("guest_id",device.guest_id).eq("status","active").is("revoked_at",null).gt("expires_at",now)
      .select("guest_id").maybeSingle()
  ]);
  if(deviceTouch.error)throw deviceTouch.error;
  if(sessionTouch.error)throw sessionTouch.error;
  if(!deviceTouch.data||!sessionTouch.data)throw new ApiError("GUEST_SESSION_INVALID",401);
  return { guest_id:device.guest_id, token:raw };
}
async function collectionFor(guest_id:string,name:string) {
  const n=name.trim().slice(0,100); if(!n) return null;
  const {data:existing,error}=await db.from("aqx_guest_favorites_collections").select("id,name").eq("guest_id",guest_id).is("deleted_at",null).limit(500);
  if(error)throw error;
  const match=(existing||[]).find((c:any)=>String(c.name).toLocaleLowerCase()===n.toLocaleLowerCase());
  if(match)return match.id;
  const created=await db.from("aqx_guest_favorites_collections").insert({guest_id,name:n}).select("id").single();
  if(created.error){
    if(created.error.code==="23505"){
      const {data:retry,error:retryError}=await db.from("aqx_guest_favorites_collections").select("id,name").eq("guest_id",guest_id).is("deleted_at",null).limit(500);
      if(retryError)throw retryError;
      const found=(retry||[]).find((c:any)=>String(c.name).toLocaleLowerCase()===n.toLocaleLowerCase());
      if(found)return found.id;
    }
    throw created.error;
  }
  return created.data.id;
}
async function assertGuestCollection(guest_id:string,collection_id:unknown) {
  if(collection_id===null || collection_id===undefined || collection_id==="")return null;
  if(typeof collection_id!=="string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(collection_id))
    throw new ApiError("COLLECTION_ID_INVALID",400);
  const {data,error}=await db.from("aqx_guest_favorites_collections").select("id").eq("id",collection_id).eq("guest_id",guest_id).is("deleted_at",null).maybeSingle();
  if(error)throw error;
  if(!data)throw new ApiError("COLLECTION_NOT_FOUND",404);
  return data.id;
}

const REVIEW_BUCKET = "aqx-favorites-guest-reviews";
const REVIEW_MIME = new Set(["image/jpeg","image/png","image/webp","audio/wav","audio/webm","audio/ogg","audio/mpeg","audio/mp4"]);
function decodeBase64(value:string):Uint8Array {
  if(typeof value!=="string" || value.length>4_300_000) throw new ApiError("REVIEW_MEDIA_TOO_LARGE",413);
  const clean=value.replace(/\\s/g,"");
  if(!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new ApiError("REVIEW_MEDIA_INVALID",400);
  try { const binary=atob(clean); const out=new Uint8Array(binary.length); for(let i=0;i<binary.length;i++)out[i]=binary.charCodeAt(i); return out; }
  catch { throw new ApiError("REVIEW_MEDIA_INVALID",400); }
}
function countryFromRequest(req:Request):string|null {
  const value=(req.headers.get("cf-ipcountry")||"").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(value)&&value!=="XX"?value:null;
}
async function reviewMediaFor(reviewId:string,ownerId:string,publicOnly=false) {
  let q=db.from("aqx_favorites_app_review_media").select("id,media_type,storage_path,mime_type,size_bytes,moderation_status,created_at")
    .eq("review_id",reviewId).eq("owner_type","guest").eq("owner_id",ownerId);
  if(publicOnly) q=q.eq("moderation_status","approved");
  const {data,error}=await q.order("created_at");
  if(error)throw error;
  const media=[];
  for(const m of data||[]) {
    const {data:signed,error:se}=await db.storage.from(REVIEW_BUCKET).createSignedUrl(m.storage_path,3600);
    if(se) { console.error("review_media_sign_failed",se.message); continue; }
    media.push({id:m.id,media_type:m.media_type,mime_type:m.mime_type,size_bytes:m.size_bytes,preview_url:signed?.signedUrl||null});
  }
  return media;
}
async function reviewPayload(row:any,ownerId:string,publicOnly=false) {
  return {...row,media:await reviewMediaFor(row.id,ownerId,publicOnly)};
}
function moderateReviewText(comment:string) {
  const text=comment.normalize("NFKC").toLowerCase();
  const labels:string[]=[];
  if ((text.match(/https?:\/\//g)||[]).length > 1 || /\b(bit\.ly|tinyurl\.com|t\.me\/)\b/i.test(text)) labels.push("spam_links");
  if (/\b(kill you|i will hurt|death threat|bomb threat)\b|هقتلك|هأذيك|هفجر|تهديد بالقتل/.test(text)) labels.push("threat");
  if (/\b(fuck|shit|bitch|asshole|cunt)\b|كس ام|كسم|يا شرموط|يا عرص|يا ابن القحبه|يا متناك/.test(text)) labels.push("abusive_language");
  if (/(?:\+?\d[\d ()-]{8,}\d)/.test(text) || /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text)) labels.push("personal_contact_data");
  return {approved:labels.length===0,labels};
}

function bytesToBase64(bytes:Uint8Array):string {
  let binary="";
  const step=0x8000;
  for(let i=0;i<bytes.length;i+=step) binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+step,bytes.length)));
  return btoa(binary);
}
async function moderateReviewWithAI(comment:string, prepared:any[]) {
  const key=Deno.env.get("OPENAI_API_KEY")||"";
  if(key.length<20) return {available:false,flagged:false,labels:["moderation_unavailable"],reason:"OPENAI_API_KEY is not configured"};
  const inputs:any[]=[];
  if(comment.trim()) inputs.push({type:"text",text:comment.slice(0,1200)});
  const transcripts:string[]=[];
  try {
    for(let i=0;i<prepared.length;i++) {
      const item=prepared[i];
      if(item.type==="audio") {
        const ext=item.mime==="audio/wav"?"wav":item.mime==="audio/webm"?"webm":item.mime==="audio/ogg"?"ogg":item.mime==="audio/mpeg"?"mp3":"m4a";
        const form=new FormData();
        form.set("model","gpt-4o-mini-transcribe");
        form.set("response_format","json");
        form.set("file",new File([item.bytes],`aqx-review-${i}.${ext}`,{type:item.mime}));
        const tr=await fetch("https://api.openai.com/v1/audio/transcriptions",{method:"POST",headers:{Authorization:"Bearer "+key},body:form});
        if(!tr.ok) throw new Error("audio_transcription_http_"+tr.status);
        const tj=await tr.json();
        const transcript=String(tj.text||"").trim().slice(0,6000);
        if(!transcript) throw new Error("audio_transcription_empty");
        item.transcript=transcript;
        transcripts.push(transcript);
        inputs.push({type:"text",text:"Audio transcript: "+transcript});
      } else if(item.type==="image") {
        inputs.push({type:"image_url",image_url:{url:"data:"+item.mime+";base64,"+bytesToBase64(item.bytes)}});
      }
    }
    if(!inputs.length) return {available:true,flagged:false,labels:[],transcripts};
    const response=await fetch("https://api.openai.com/v1/moderations",{
      method:"POST",
      headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
      body:JSON.stringify({model:"omni-moderation-latest",input:inputs})
    });
    if(!response.ok) throw new Error("moderation_http_"+response.status);
    const payload=await response.json();
    const results=Array.isArray(payload?.results)?payload.results:[];
    if(!results.length || results.some((result:any)=>!result || typeof result.flagged!=="boolean" || !result.categories)) throw new Error("moderation_response_invalid");
    const labelSet=new Set<string>();
    for(const result of results) {
      for(const [label,value] of Object.entries(result.categories)) if(value===true) labelSet.add(label);
    }
    const labels=[...labelSet];
    return {available:true,flagged:results.some((result:any)=>result.flagged===true),labels,transcripts};
  } catch(error) {
    console.error("aqx_review_ai_moderation_failed",String(error));
    return {available:false,flagged:false,labels:["moderation_unavailable"],reason:String(error).slice(0,240),transcripts};
  }
}

async function submitGuestReview(req:Request,guestId:string,b:Record<string,any>) {
  const rating=Number(b.rating),comment=String(b.comment||"").trim();
  if(!Number.isInteger(rating)||rating<1||rating>5)throw new ApiError("REVIEW_RATING_INVALID",400);
  if(comment.length>1200)throw new ApiError("REVIEW_COMMENT_TOO_LONG",400);
  const attachments=Array.isArray(b.attachments)?b.attachments:[];
  if(attachments.length>3)throw new ApiError("REVIEW_TOO_MANY_ATTACHMENTS",400);
  const prepared=attachments.map((a:any)=>{
    const mime=String(a.mime_type||"").toLowerCase(),type=String(a.media_type||"");
    if(!REVIEW_MIME.has(mime)||!["image","audio"].includes(type))throw new ApiError("REVIEW_MEDIA_TYPE_INVALID",400);
    if((type==="image"&&!mime.startsWith("image/"))||(type==="audio"&&!mime.startsWith("audio/")))throw new ApiError("REVIEW_MEDIA_TYPE_INVALID",400);
    const bytes=decodeBase64(a.base64); if(!bytes.length)throw new ApiError("REVIEW_MEDIA_EMPTY",400);
    return {mime,type,bytes};
  });
  if(prepared.filter(x=>x.type==="image").length>2||prepared.filter(x=>x.type==="audio").length>1)throw new ApiError("REVIEW_ATTACHMENT_LIMIT",400);
  const total=prepared.reduce((n,x)=>n+x.bytes.length,0);if(total>3*1024*1024)throw new ApiError("REVIEW_MEDIA_TOO_LARGE",413);
  const {data:existing,error:existingError}=await db.from("aqx_favorites_app_reviews").select("id").eq("owner_type","guest").eq("owner_id",guestId).maybeSingle();
  if(existingError)throw existingError;
  const reviewId=existing?.id||crypto.randomUUID();
  const now=new Date().toISOString();
  const moderation=await moderateReviewWithAI(comment,prepared);
  const hasMedia=prepared.length>0;
  const initialStatus=!moderation.available?"pending":(hasMedia?"pending":(moderation.flagged?"rejected":"published"));
  const moderationReason=!moderation.available?"تعذر إكمال الفحص الآلي؛ التقييم محجوز للمراجعة":(moderation.flagged?"رفض آلي بواسطة فاحص المحتوى: "+moderation.labels.join(", "):(hasMedia?"المرفقات تتطلب اعتمادًا بشريًا":null));
  const row={id:reviewId,owner_type:"guest",owner_id:guestId,rating,comment,status:initialStatus,published_at:initialStatus==="published"?now:null,moderation_reason:moderationReason,moderation_labels:moderation.labels,ai_reviewed_at:moderation.available?now:null,updated_at:now,country_code:countryFromRequest(req)};
  const {data:review,error}=await db.from("aqx_favorites_app_reviews").upsert(row,{onConflict:"owner_type,owner_id"}).select("*").single();
  if(error)throw error;
  const {data:oldMedia,error:oldError}=await db.from("aqx_favorites_app_review_media").select("storage_path").eq("review_id",reviewId).eq("owner_type","guest").eq("owner_id",guestId);
  if(oldError)throw oldError;
  if(oldMedia?.length) {
    const paths=oldMedia.map((m:any)=>m.storage_path);
    await db.storage.from(REVIEW_BUCKET).remove(paths);
    const {error:delError}=await db.from("aqx_favorites_app_review_media").delete().eq("review_id",reviewId).eq("owner_type","guest").eq("owner_id",guestId);
    if(delError)throw delError;
  }
  const uploaded=[];
  for(const item of prepared) {
    const ext=item.mime==="image/jpeg"?"jpg":item.mime==="image/png"?"png":item.mime==="image/webp"?"webp":item.mime==="audio/wav"?"wav":item.mime==="audio/webm"?"webm":item.mime==="audio/ogg"?"ogg":item.mime==="audio/mpeg"?"mp3":"m4a";
    const path="guest/"+guestId+"/"+reviewId+"/"+crypto.randomUUID()+"."+ext;
    const {error:uploadError}=await db.storage.from(REVIEW_BUCKET).upload(path,item.bytes,{contentType:item.mime,upsert:false});
    if(uploadError)throw uploadError;
    uploaded.push({review_id:reviewId,owner_type:"guest",owner_id:guestId,media_type:item.type,storage_path:path,mime_type:item.mime,size_bytes:item.bytes.length,moderation_status:"pending",transcript:item.transcript||null,ai_analyzed_at:moderation.available?now:null,moderation_reason:moderation.flagged?"فاحص المحتوى رصد محتوى يحتاج مراجعة":null});
  }
  if(uploaded.length) {
    const {error:mediaError}=await db.from("aqx_favorites_app_review_media").insert(uploaded);
    if(mediaError){await db.storage.from(REVIEW_BUCKET).remove(uploaded.map(x=>x.storage_path));throw mediaError;}
  }
  if(initialStatus==="pending") {
    const reason=!moderation.available?"الفحص الآلي غير متاح؛ يلزم فحص إداري":(hasMedia?"مرفقات صوتية أو صور تتطلب مراجعة بشرية":"التقييم ينتظر استكمال الفحص");
    await db.from("aqx_favorites_review_escalations").update({status:"superseded",resolved_at:now}).eq("review_id",reviewId).eq("status","open");
    const {error:escalationError}=await db.from("aqx_favorites_review_escalations").insert({review_id:reviewId,reason,priority:moderation.flagged?"high":"normal",status:"open"});
    if(escalationError)throw escalationError;
  }
  return {ok:true,review:await reviewPayload(review,guestId,false)};
}
async function getGuestReview(guestId:string) {
  const {data,error}=await db.from("aqx_favorites_app_reviews").select("*").eq("owner_type","guest").eq("owner_id",guestId).maybeSingle();
  if(error)throw error;
  if(!data)return {review:null};
  const {count,error:likeError}=await db.from("aqx_favorites_app_review_likes").select("id",{count:"exact",head:true}).eq("review_id",data.id).in("reaction_type",["like","love"]);
  if(likeError)throw likeError;
  return {review:await reviewPayload({...data,likes_count:count||0},guestId,false)};
}
async function guestCommunity(req:Request,guestId:string,url:URL) {
  const limit=Math.min(50,Math.max(1,Number(url.searchParams.get("limit")||20)));
  const offset=Math.min(100000,Math.max(0,Number(url.searchParams.get("offset")||0)));
  const sort=url.searchParams.get("sort")==="popular"?"popular":"latest";
  const {data:reviews,error}=await db.from("aqx_favorites_app_reviews").select("id,rating,comment,status,created_at,published_at,country_code,aqx_reply,likes_count")
    .eq("owner_type","guest").eq("status","published").order(sort==="popular"?"likes_count":"published_at",{ascending:false}).order("published_at",{ascending:false}).range(offset,offset+limit-1);
  if(error)throw error;
  const rows=reviews||[],ids=rows.map((r:any)=>r.id);
  let mediaRows:any[]=[];
  if(ids.length){const mr=await db.from("aqx_favorites_app_review_media").select("review_id,id,owner_id,media_type,storage_path,mime_type,size_bytes,moderation_status,created_at").eq("owner_type","guest").eq("moderation_status","approved").in("review_id",ids);if(mr.error)throw mr.error;mediaRows=mr.data||[];}
  let reactions:any[]=[];
  if(ids.length){const rr=await db.from("aqx_favorites_app_review_likes").select("review_id,owner_id,reaction_type").in("review_id",ids);if(rr.error)throw rr.error;reactions=rr.data||[];}
  const mediaByReview=new Map<string,any[]>(),countsByReview=new Map<string,Record<string,number>>(),mineByReview=new Map<string,string>();
  for(const m of mediaRows){const {data:signed,error:se}=await db.storage.from(REVIEW_BUCKET).createSignedUrl(m.storage_path,3600);if(se)continue;const a=mediaByReview.get(m.review_id)||[];a.push({id:m.id,media_type:m.media_type,mime_type:m.mime_type,size_bytes:m.size_bytes,preview_url:signed?.signedUrl||null});mediaByReview.set(m.review_id,a);}
  for(const r of reactions){const c=countsByReview.get(r.review_id)||{};c[r.reaction_type]=(c[r.reaction_type]||0)+1;countsByReview.set(r.review_id,c);if(r.owner_id===guestId)mineByReview.set(r.review_id,r.reaction_type);}
  const items=rows.map((r:any)=>({...r,media:mediaByReview.get(r.id)||[],reaction_counts:countsByReview.get(r.id)||{},my_reaction:mineByReview.get(r.id)||null,can_react:true,likes_count:(countsByReview.get(r.id)?.like||0)+(countsByReview.get(r.id)?.love||0)}));
  const {data:allStats,error:statsError}=await db.from("aqx_favorites_app_reviews").select("rating,country_code").eq("owner_type","guest").eq("status","published").limit(10000);
  if(statsError)throw statsError;
  const stats:any={},countries=new Map<string,number>();
  for(let n=1;n<=5;n++)stats["rating_"+n]=0;
  for(const r of allStats||[]){stats["rating_"+r.rating]=(stats["rating_"+r.rating]||0)+1;if(r.country_code){const code=String(r.country_code).trim();countries.set(code,(countries.get(code)||0)+1);}}
  const countryRows=[...countries.entries()].map(([country_code,review_count])=>({country_code,review_count})).sort((a,b)=>b.review_count-a.review_count);
  return {reviews:items,stats,countries:countryRows,next_offset:offset+rows.length,has_more:rows.length===limit};
}


function validAdmin(req:Request):boolean {
  const expected=Deno.env.get("AQX_REVIEW_ADMIN_TOKEN")||"";
  const supplied=req.headers.get("x-aqx-review-admin")||"";
  if(expected.length<32||supplied.length!==expected.length)return false;
  let diff=0;for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^supplied.charCodeAt(i);
  return diff===0;
}
async function adminReviews(req:Request) {
  if(!validAdmin(req))return out(req,{error:"REVIEW_ADMIN_UNAUTHORIZED"},401);
  const {data:reviews,error}=await db.from("aqx_favorites_app_reviews").select("*")
    .eq("owner_type","guest").eq("status","pending").order("created_at",{ascending:true}).limit(100);
  if(error)throw error;
  const rows=reviews||[],ids=rows.map((r:any)=>r.id);
  let media:any[]=[];
  if(ids.length) {
    const {data,error:me}=await db.from("aqx_favorites_app_review_media")
      .select("id,review_id,owner_id,media_type,storage_path,mime_type,size_bytes,moderation_status,moderation_reason,transcript,created_at")
      .eq("owner_type","guest").in("review_id",ids).order("created_at");
    if(me)throw me;
    for(const m of data||[]) {
      const {data:signed,error:se}=await db.storage.from(REVIEW_BUCKET).createSignedUrl(m.storage_path,900);
      media.push({...m,preview_url:se?null:signed?.signedUrl||null,storage_path:undefined});
    }
  }
  const auditByReview:any[]=[];
  if(ids.length) {
    const {data,error:ae}=await db.from("aqx_guest_favorites_review_audit").select("id,review_id,action,reason,created_at").in("review_id",ids).order("created_at",{ascending:false});
    if(ae)throw ae;
    auditByReview.push(...(data||[]));
  }
  let escalations:any[]=[];
  if(ids.length){const {data,error:ee}=await db.from("aqx_favorites_review_escalations").select("id,review_id,reason,priority,status,created_at,telegram_sent_at,telegram_attempts,telegram_last_error").in("review_id",ids).eq("status","open").order("created_at");if(ee)throw ee;escalations=data||[];}
  return out(req,{reviews:rows,media,escalations,audit:auditByReview});
}
async function adminDecision(req:Request,reviewId:string) {
  if(!validAdmin(req))return out(req,{error:"REVIEW_ADMIN_UNAUTHORIZED"},401);
  const b=await body(req),decision=String(b.decision||""),reason=String(b.reason||"").trim();
  if(!["publish","reject"].includes(decision))throw new ApiError("REVIEW_DECISION_INVALID",400);
  if(reason.length<3||reason.length>500)throw new ApiError("REVIEW_REASON_REQUIRED",400);
  const {data:review,error:re}=await db.from("aqx_favorites_app_reviews").select("id,owner_id,status")
    .eq("id",reviewId).eq("owner_type","guest").maybeSingle();
  if(re)throw re;if(!review)throw new ApiError("REVIEW_NOT_FOUND",404);
  if(review.status==="published"&&decision==="publish")return out(req,{ok:true,unchanged:true});
  const now=new Date().toISOString();
  const nextStatus=decision==="publish"?"published":"rejected";
  const {data:updated,error:ue}=await db.from("aqx_favorites_app_reviews").update({
    status:nextStatus,moderation_reason:reason,updated_at:now,published_at:decision==="publish"?now:null
  }).eq("id",reviewId).eq("owner_type","guest").select("id,status,published_at,moderation_reason").single();
  if(ue)throw ue;
  const {error:mediaError}=await db.from("aqx_favorites_app_review_media").update({
    moderation_status:decision==="publish"?"approved":"rejected",moderation_reason:reason
  }).eq("review_id",reviewId).eq("owner_type","guest");
  if(mediaError)throw mediaError;
  const actor=await sha(req.headers.get("x-aqx-review-admin")||"");
  const {error:logError}=await db.from("aqx_guest_favorites_review_audit").insert({
    review_id:reviewId,owner_type:"guest",owner_id:review.owner_id,action:decision,reason,actor_fingerprint:actor.slice(0,16)
  });
  if(logError)throw logError;
  const {error:resolveError}=await db.from("aqx_favorites_review_escalations").update({status:"resolved_human",resolved_at:now}).eq("review_id",reviewId).eq("status","open");
  if(resolveError)throw resolveError;
  return out(req,{ok:true,review:updated});
}

async function handle(req:Request) {
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:cors(req)});
  if(!["GET","POST","PATCH","DELETE"].includes(req.method)) return out(req,{error:"method_not_allowed"},405);
  const path=new URL(req.url).pathname.replace(/\/+$/,"");
  if(req.method==="POST" && /\/guest\/session$/.test(path)) return await createSession(req);
  if(req.method==="GET" && /\/health$/.test(new URL(req.url).pathname)) { await enforceIpRateLimit(req,"health",60,60); const {error}=await db.from("aqx_guest_favorites_sessions").select("id",{count:"exact",head:true}); if(error)throw error; return out(req,{ok:true,service:"aqx-favorites-guest",database:"connected",reviews:"enabled"}); }
  if(req.method==="GET" && /\/admin\/reviews$/.test(path)) { await enforceIpRateLimit(req,"admin-reviews",60,60); return await adminReviews(req); }
  const adminDecisionMatch=path.match(/\/admin\/reviews\/([0-9a-f-]{36})\/decision$/i);
  if(req.method==="POST" && adminDecisionMatch) { await enforceIpRateLimit(req,"admin-review-decision",30,60); return await adminDecision(req,adminDecisionMatch[1]); }
  const g=await getGuest(req);
  await enforceGuestRateLimit(req,g.guest_id,path);
  const url=new URL(req.url);
  if(req.method==="POST" && /\/guest\/library-sync$/.test(path)){
    const b=await body(req),targetKey=String(b.target_recovery_key||"").trim();
    if(targetKey.length<32||targetKey.length>256)throw new ApiError("RECOVERY_KEY_INVALID",400);
    const {data:target,error:te}=await db.from("aqx_guest_favorites_sessions").select("guest_id,status,expires_at").eq("recovery_key_hash",await sha(targetKey)).maybeSingle();
    if(te)throw te;
    if(!target||target.status!=="active"||new Date(target.expires_at).getTime()<=Date.now())throw new ApiError("RECOVERY_KEY_NOT_FOUND",404);
    if(target.guest_id===g.guest_id)throw new ApiError("SAME_GUEST_LIBRARY",409);
    const {data:sourceCollections,error:ce}=await db.from("aqx_guest_favorites_collections").select("*").eq("guest_id",g.guest_id).is("deleted_at",null);
    if(ce)throw ce;
    const collectionMap=new Map<string,string>();
    for(const c of sourceCollections||[]){
      const destId=await collectionFor(target.guest_id,c.name);
      if(destId)collectionMap.set(c.id,destId);
    }
    const {data:sourceItems,error:ie}=await db.from("aqx_guest_favorites_items").select("*").eq("guest_id",g.guest_id).is("deleted_at",null);
    if(ie)throw ie;
    let moved=0,duplicates=0;
    for(const item of sourceItems||[]){
      const {error}=await db.from("aqx_guest_favorites_items").insert({
        guest_id:target.guest_id,collection_id:item.collection_id?collectionMap.get(item.collection_id)||null:null,
        url:item.url,normalized_url:item.normalized_url,title:item.title,note:item.note,item_type:item.item_type,
        tags:item.tags,metadata:item.metadata,is_pinned:item.is_pinned,sort_order:item.sort_order
      });
      if(error?.code==="23505")duplicates++; else if(error)throw error; else moved++;
    }
    const nextToken=makeToken();
    const {error:rotateError}=await db.from("aqx_guest_favorites_sessions").update({token_hash:await sha(nextToken),last_activity_at:new Date().toISOString(),expires_at:new Date(Date.now()+180*86400000).toISOString()}).eq("guest_id",target.guest_id);
    if(rotateError)throw rotateError;
    await db.from("aqx_guest_favorites_sessions").update({status:"revoked",revoked_at:new Date().toISOString()}).eq("guest_id",g.guest_id);
    return out(req,{success:true,merged:true,guest_token:nextToken,moved,duplicates});
  }
  if(req.method==="GET" && /\/items$/.test(path)){
    const limit=Math.min(100,Math.max(1,Number(url.searchParams.get("limit")||50)));
    const offset=Math.max(0,Number(url.searchParams.get("offset")||0));
    const includeDeleted=url.searchParams.get("include_deleted")==="true";
    let q=db.from("aqx_guest_favorites_items").select("*").eq("guest_id",g.guest_id).order("created_at",{ascending:false}).range(offset,offset+limit-1);
    if(!includeDeleted)q=q.is("deleted_at",null);
    const {data,error}=await q; if(error)throw error;
    return out(req,{items:data||[],count:(data||[]).length});
  }
  if(req.method==="POST" && /\/items\/import$/.test(path)){
    const b=await body(req);
    if(!Array.isArray(b.items) || b.items.length===0) throw new ApiError("IMPORT_ITEMS_REQUIRED",400);
    if(b.items.length>100) throw new ApiError("IMPORT_LIMIT_EXCEEDED",413);
    let imported=0,duplicates=0,rejected=0;
    const errors:any[]=[];
    for(let i=0;i<b.items.length;i++){
      const x=b.items[i];
      try {
        if(!x || typeof x!=="object" || Array.isArray(x)) throw new ApiError("INVALID_ITEM");
        const u=normalizeUrl(x.url);
        const collectionName=String(x.collection_name||"").trim().slice(0,100);
        const collection_id=collectionName?await collectionFor(g.guest_id,collectionName):null;
        const tags=Array.isArray(x.tags)?x.tags.slice(0,30).map((t:any)=>String(t).slice(0,50)):[];
        const metadata=x.metadata&&typeof x.metadata==="object"&&!Array.isArray(x.metadata)?x.metadata:{};
        const {data,error}=await db.from("aqx_guest_favorites_items").insert({
          guest_id:g.guest_id,...u,title:String(x.title||u.url).slice(0,500),
          note:String(x.note||"").slice(0,5000),
          item_type:String(x.item_type||"link").slice(0,40),tags,metadata,
          is_pinned:x.is_pinned===true,sort_order:Number.isInteger(x.sort_order)?x.sort_order:0,collection_id
        }).select("id").single();
        if(error?.code==="23505"){duplicates++;continue;}
        if(error) throw error;
        imported++;
        const {error:eventError}=await db.from("aqx_guest_favorites_events").insert({guest_id:g.guest_id,item_id:data.id,event_type:"imported"});
        if(eventError) console.error("guest_import_event_failed",eventError.message);
      } catch(e) {
        rejected++;
        errors.push({index:i,code:e instanceof ApiError?e.code:"IMPORT_ROW_FAILED"});
      }
    }
    return out(req,{success:rejected===0,imported,duplicates,rejected,errors});
  }
  if(req.method==="POST" && /\/items$/.test(path)){
    const b=await body(req),u=normalizeUrl(b.url);
    const collection_id=b.collection_id?await assertGuestCollection(g.guest_id,b.collection_id):await collectionFor(g.guest_id,String(b.collection_name||""));
    const {data,error}=await db.from("aqx_guest_favorites_items").insert({guest_id:g.guest_id,...u,title:String(b.title||u.url).slice(0,500),note:String(b.note||"").slice(0,5000),item_type:String(b.item_type||"link").slice(0,40),tags:Array.isArray(b.tags)?b.tags.slice(0,30).map((t:any)=>String(t).slice(0,50)):[],metadata:b.metadata&&typeof b.metadata==="object"?b.metadata:{},collection_id}).select("*").single();
    if(error?.code==="23505")throw new ApiError("FAVORITE_ALREADY_EXISTS",409); if(error)throw error;
    await db.from("aqx_guest_favorites_events").insert({guest_id:g.guest_id,item_id:data.id,event_type:"saved"});
    return out(req,{success:true,item:data},201);
  }
  const itemMatch=path.match(/\/items\/([0-9a-f-]{36})(?:\/(restore))?$/i);
  if(itemMatch){
    const id=itemMatch[1];
    const {data:owned,error:oe}=await db.from("aqx_guest_favorites_items").select("id").eq("id",id).eq("guest_id",g.guest_id).maybeSingle();
    if(oe)throw oe; if(!owned)throw new ApiError("FAVORITE_NOT_FOUND",404);
    if(req.method==="POST" && itemMatch[2]==="restore"){
      const {data,error}=await db.from("aqx_guest_favorites_items").update({deleted_at:null,updated_at:new Date().toISOString()}).eq("id",id).eq("guest_id",g.guest_id).select("*").single();
      if(error)throw error; return out(req,{success:true,item:data});
    }
    if(req.method==="PATCH"){
      const b=await body(req),patch:any={updated_at:new Date().toISOString()};
      for(const k of ["title","note","item_type","tags","metadata","is_pinned","sort_order"])if(k in b)patch[k]=b[k];
      if("collection_id" in b)patch.collection_id=await assertGuestCollection(g.guest_id,b.collection_id);
      if("url" in b)Object.assign(patch,normalizeUrl(b.url));
      if("title" in patch && (typeof patch.title!=="string" || !patch.title.trim() || patch.title.length>500))throw new ApiError("TITLE_INVALID",400);
      if("note" in patch && (typeof patch.note!=="string" || patch.note.length>5000))throw new ApiError("NOTE_INVALID",400);
      if("item_type" in patch && (typeof patch.item_type!=="string" || !patch.item_type.trim() || patch.item_type.length>40))throw new ApiError("ITEM_TYPE_INVALID",400);
      if("tags" in patch && (!Array.isArray(patch.tags) || patch.tags.length>30 || patch.tags.some((x:any)=>typeof x!=="string" || x.length>50)))throw new ApiError("TAGS_INVALID",400);
      if("metadata" in patch && (!patch.metadata || typeof patch.metadata!=="object" || Array.isArray(patch.metadata)))throw new ApiError("METADATA_INVALID",400);
      if("is_pinned" in patch && typeof patch.is_pinned!=="boolean")throw new ApiError("PIN_STATE_INVALID",400);
      if("sort_order" in patch && !Number.isInteger(patch.sort_order))throw new ApiError("SORT_ORDER_INVALID",400);
      const {data,error}=await db.from("aqx_guest_favorites_items").update(patch).eq("id",id).eq("guest_id",g.guest_id).select("*").single();
      if(error?.code==="23505")throw new ApiError("FAVORITE_ALREADY_EXISTS",409); if(error)throw error; return out(req,{success:true,item:data});
    }
    if(req.method==="DELETE"){
      const {error}=await db.from("aqx_guest_favorites_items").update({deleted_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",id).eq("guest_id",g.guest_id);
      if(error)throw error; return out(req,{success:true,deleted:true});
    }
  }
  if(req.method==="GET" && /\/collections\/trash$/.test(path)){
    const url=new URL(req.url),limit=Math.min(100,Math.max(1,Number(url.searchParams.get("limit")||50))),offset=Math.max(0,Number(url.searchParams.get("offset")||0));
    const {data,error,count}=await db.from("aqx_guest_favorites_collections").select("*",{count:"exact"}).eq("guest_id",g.guest_id).not("deleted_at","is",null).order("deleted_at",{ascending:false}).range(offset,offset+limit-1);
    if(error)throw error;return out(req,{collections:data||[],count:count||0,limit,offset,has_more:(count||0)>offset+limit});
  }
  if(req.method==="GET" && /\/collections$/.test(path)){
    const {data,error}=await db.from("aqx_guest_favorites_collections").select("*").eq("guest_id",g.guest_id).is("deleted_at",null).order("sort_order").order("created_at");
    if(error)throw error;
    const {data:rows,error:ie}=await db.from("aqx_guest_favorites_items").select("collection_id,is_pinned").eq("guest_id",g.guest_id).is("deleted_at",null);
    if(ie)throw ie;
    const counts:any={};for(const row of rows||[]){const k=row.collection_id||"__unassigned";counts[k]??={items_count:0,pinned_count:0};counts[k].items_count++;if(row.is_pinned)counts[k].pinned_count++;}
    return out(req,{collections:(data||[]).map((c:any)=>({...c,...(counts[c.id]||{items_count:0,pinned_count:0})})),unassigned:counts.__unassigned||{items_count:0,pinned_count:0}});
  }
  if(req.method==="POST" && /\/collections$/.test(path)){
    const b=await body(req),name=String(b.name||"").trim().slice(0,100);
    if(!name)throw new ApiError("COLLECTION_NAME_REQUIRED");
    const {data,error}=await db.from("aqx_guest_favorites_collections").insert({
      guest_id:g.guest_id,name,description:String(b.description||"").slice(0,500),
      color:String(b.color||"purple").slice(0,32),sort_order:Number.isInteger(b.sort_order)?b.sort_order:0
    }).select("*").single();
    if(error?.code==="23505")throw new ApiError("COLLECTION_ALREADY_EXISTS",409);
    if(error)throw error;
    return out(req,{success:true,collection:data},201);
  }
  if(req.method==="POST" && /\/collections\/reorder$/.test(path)){
    const b=await body(req),rows=Array.isArray(b.collections)?b.collections:[];
    if(!rows.length||rows.length>200)throw new ApiError("COLLECTION_REORDER_INVALID",400);
    const seen=new Set<string>();
    for(const row of rows){if(!row||typeof row.id!=="string"||!Number.isInteger(row.sort_order)||seen.has(row.id))throw new ApiError("COLLECTION_REORDER_INVALID",400);seen.add(row.id);}
    const {data:owned,error}=await db.from("aqx_guest_favorites_collections").select("id").eq("guest_id",g.guest_id).is("deleted_at",null).in("id",Array.from(seen));
    if(error)throw error;if((owned||[]).length!==seen.size)throw new ApiError("COLLECTION_NOT_FOUND",404);
    for(const row of rows){const {error:e}=await db.from("aqx_guest_favorites_collections").update({sort_order:row.sort_order,updated_at:new Date().toISOString()}).eq("id",row.id).eq("guest_id",g.guest_id);if(e)throw e;}
    return out(req,{success:true,reordered:rows.length});
  }
  const collectionItemsMatch=path.match(/\/collections\/([0-9a-f-]{36})\/items$/i);
  if(collectionItemsMatch && req.method==="GET"){
    const id=collectionItemsMatch[1],bUrl=new URL(req.url);
    const limit=Math.min(100,Math.max(1,Number(bUrl.searchParams.get("limit")||50)));
    const offset=Math.max(0,Number(bUrl.searchParams.get("offset")||0));
    const search=(bUrl.searchParams.get("q")||"").trim().slice(0,100);
    const {data:owned,error:oe}=await db.from("aqx_guest_favorites_collections").select("id").eq("id",id).eq("guest_id",g.guest_id).is("deleted_at",null).maybeSingle();
    if(oe)throw oe;if(!owned)throw new ApiError("COLLECTION_NOT_FOUND",404);
    let query=db.from("aqx_guest_favorites_items").select("*",{count:"exact"}).eq("guest_id",g.guest_id).eq("collection_id",id).is("deleted_at",null).order("is_pinned",{ascending:false}).order("sort_order").order("created_at",{ascending:false});
    if(search)query=query.or("title.ilike.%"+search+"%,url.ilike.%"+search+"%,note.ilike.%"+search+"%");
    const {data,error,count}=await query.range(offset,offset+limit-1);
    if(error)throw error;return out(req,{items:data||[],count:count||0,limit,offset,has_more:(count||0)>offset+limit});
  }
  const collectionActionMatch=path.match(/\/collections\/([0-9a-f-]{36})\/(restore|duplicate|empty|bulk)$/i);
  if(collectionActionMatch){
    const id=collectionActionMatch[1],action=collectionActionMatch[2],b=req.method==="POST"?await body(req):{};
    const {data:owned,error:oe}=await db.from("aqx_guest_favorites_collections").select("*").eq("id",id).eq("guest_id",g.guest_id).maybeSingle();
    if(oe)throw oe;if(!owned)throw new ApiError("COLLECTION_NOT_FOUND",404);
    if(action==="restore" && req.method==="POST"){
      if(!owned.deleted_at) return out(req,{success:true,restored:false,collection:owned});
      const {data,error}=await db.from("aqx_guest_favorites_collections").update({deleted_at:null,updated_at:new Date().toISOString()}).eq("id",id).eq("guest_id",g.guest_id).select("*").single();
      if(error?.code==="23505")throw new ApiError("COLLECTION_NAME_ALREADY_IN_USE",409);if(error)throw error;
      return out(req,{success:true,restored:true,collection:data});
    }
    if(owned.deleted_at)throw new ApiError("COLLECTION_DELETED",410);
    if(action==="duplicate" && req.method==="POST"){
      const name=String(b.name||("نسخة من "+owned.name)).trim().slice(0,100);if(!name)throw new ApiError("COLLECTION_NAME_REQUIRED");
      const {data:copy,error}=await db.from("aqx_guest_favorites_collections").insert({guest_id:g.guest_id,name,description:owned.description,color:owned.color,sort_order:owned.sort_order+1}).select("*").single();
      if(error?.code==="23505")throw new ApiError("COLLECTION_ALREADY_EXISTS",409);if(error)throw error;
      if(b.copy_items===true){
        const {data:rows,error:re}=await db.from("aqx_guest_favorites_items").select("url,normalized_url,title,item_type,note,tags,metadata,is_pinned,sort_order").eq("guest_id",g.guest_id).eq("collection_id",id).is("deleted_at",null).limit(500);
        if(re)throw re;
        for(const row of rows||[]){const {error:ce}=await db.from("aqx_guest_favorites_items").insert({...row,guest_id:g.guest_id,collection_id:copy.id});if(ce&&ce.code!=="23505")throw ce;}
      }
      return out(req,{success:true,collection:copy,items_copied:b.copy_items===true},201);
    }
    if(action==="empty" && req.method==="POST"){
      const {data:rows,error:re}=await db.from("aqx_guest_favorites_items").select("id").eq("guest_id",g.guest_id).eq("collection_id",id).is("deleted_at",null).limit(1000);
      if(re)throw re;const ids=(rows||[]).map((x:any)=>x.id);
      if(ids.length){const {error:ue}=await db.from("aqx_guest_favorites_items").update({collection_id:null,updated_at:new Date().toISOString()}).eq("guest_id",g.guest_id).eq("collection_id",id);if(ue)throw ue;}
      return out(req,{success:true,items_unassigned:ids.length});
    }
    if(action==="bulk" && req.method==="POST"){
      const ids=Array.isArray(b.item_ids)?Array.from(new Set(b.item_ids.filter((x:any)=>typeof x==="string"))).slice(0,100):[];
      if(!ids.length)throw new ApiError("ITEM_IDS_REQUIRED");
      const {data:rows,error:re}=await db.from("aqx_guest_favorites_items").select("id").eq("guest_id",g.guest_id).eq("collection_id",id).is("deleted_at",null).in("id",ids);
      if(re)throw re;if((rows||[]).length!==ids.length)throw new ApiError("ITEM_NOT_FOUND",404);
      const actionName=String(b.action||"");
      let patch:any={updated_at:new Date().toISOString()};
      if(actionName==="move"){
        const target=b.target_collection_id??null;
        if(target!==null){const {data:t,error:te}=await db.from("aqx_guest_favorites_collections").select("id").eq("id",target).eq("guest_id",g.guest_id).is("deleted_at",null).maybeSingle();if(te)throw te;if(!t)throw new ApiError("TARGET_COLLECTION_NOT_FOUND",404);}
        patch.collection_id=target;
      }else if(actionName==="pin")patch.is_pinned=true;
      else if(actionName==="unpin")patch.is_pinned=false;
      else if(actionName==="remove")patch.collection_id=null;
      else throw new ApiError("BULK_ACTION_INVALID");
      const {error:ue}=await db.from("aqx_guest_favorites_items").update(patch).eq("guest_id",g.guest_id).in("id",ids);
      if(ue)throw ue;return out(req,{success:true,updated:ids.length,action:actionName});
    }
  }
  const collectionMatch=path.match(/\/collections\/([0-9a-f-]{36})$/i);
  if(collectionMatch && req.method==="PATCH"){
    const id=collectionMatch[1],b=await body(req),patch:any={updated_at:new Date().toISOString()};
    const {data:owned,error:oe}=await db.from("aqx_guest_favorites_collections").select("id").eq("id",id).eq("guest_id",g.guest_id).is("deleted_at",null).maybeSingle();
    if(oe)throw oe;if(!owned)throw new ApiError("COLLECTION_NOT_FOUND",404);
    if("name" in b){const name=String(b.name||"").trim().slice(0,100);if(!name)throw new ApiError("COLLECTION_NAME_REQUIRED");patch.name=name;}
    if("description" in b)patch.description=String(b.description||"").slice(0,500);
    if("color" in b)patch.color=String(b.color||"purple").slice(0,32);
    if("sort_order" in b){if(!Number.isInteger(b.sort_order))throw new ApiError("COLLECTION_SORT_INVALID");patch.sort_order=b.sort_order;}
    const {data,error}=await db.from("aqx_guest_favorites_collections").update(patch).eq("id",id).eq("guest_id",g.guest_id).select("*").single();
    if(error?.code==="23505")throw new ApiError("COLLECTION_ALREADY_EXISTS",409);
    if(error)throw error;return out(req,{success:true,collection:data});
  }
  if(collectionMatch && req.method==="DELETE"){
    const id=collectionMatch[1],now=new Date().toISOString();
    const {data:owned,error:oe}=await db.from("aqx_guest_favorites_collections").select("id").eq("id",id).eq("guest_id",g.guest_id).is("deleted_at",null).maybeSingle();
    if(oe)throw oe;if(!owned)throw new ApiError("COLLECTION_NOT_FOUND",404);
    const {error:itemsError}=await db.from("aqx_guest_favorites_items").update({collection_id:null,updated_at:now}).eq("guest_id",g.guest_id).eq("collection_id",id);
    if(itemsError)throw itemsError;
    const {error}=await db.from("aqx_guest_favorites_collections").update({deleted_at:now,updated_at:now}).eq("id",id).eq("guest_id",g.guest_id);
    if(error)throw error;return out(req,{success:true,deleted:true,items_unassigned:true});
  }
  if(req.method==="GET" && /\/guest\/devices$/.test(path)){
    const {data,error}=await db.from("aqx_guest_favorites_devices").select("id,device_label,created_at,last_seen_at,revoked_at").eq("guest_id",g.guest_id).is("revoked_at",null).order("last_seen_at",{ascending:false});
    if(error)throw error; return out(req,{devices:data||[]});
  }
  if(req.method==="POST" && /\/guest\/device\/trust$/.test(path)){
    const b=await body(req),device_token=makeToken();
    const {data,error}=await db.from("aqx_guest_favorites_devices").insert({guest_id:g.guest_id,device_token_hash:await sha(device_token),device_label:String(b.device_label||"جهاز جديد").slice(0,100)}).select("id").single();
    if(error)throw error; return out(req,{success:true,device_id:data.id,device_token});
  }
  const deviceMatch=path.match(/\/guest\/devices\/([0-9a-f-]{36})$/i);
  if(req.method==="DELETE" && deviceMatch){
    const {error}=await db.from("aqx_guest_favorites_devices").update({revoked_at:new Date().toISOString()}).eq("id",deviceMatch[1]).eq("guest_id",g.guest_id);
    if(error)throw error; return out(req,{success:true,revoked:true});
  }
  if(req.method==="POST" && /\/guest\/recovery-key$/.test(path)){
    const b=await body(req),key=String(b.recovery_key||"").trim();
    if(key.length<32||key.length>256)throw new ApiError("RECOVERY_KEY_INVALID",400);
    const {error}=await db.from("aqx_guest_favorites_sessions").update({recovery_key_hash:await sha(key)}).eq("guest_id",g.guest_id);
    if(error)throw error; return out(req,{success:true,saved:true});
  }

  if(req.method==="POST" && /\/reviews$/.test(path)) {
    const b=await body(req); return out(req,await submitGuestReview(req,g.guest_id,b),201);
  }
  if(req.method==="GET" && /\/reviews$/.test(path)) {
    return out(req,await getGuestReview(g.guest_id));
  }
  const reactionMatch=path.match(/\/reviews\/([0-9a-f-]{36})\/reaction$/i);
  if(reactionMatch && req.method==="POST") {
    const b=await body(req),reaction=String(b.reaction_type||"");
    if(!["like","love","angry","laugh","sad","dislike"].includes(reaction))throw new ApiError("REVIEW_REACTION_INVALID",400);
    const {data:review,error:re}=await db.from("aqx_favorites_app_reviews").select("id").eq("id",reactionMatch[1]).eq("owner_type","guest").eq("status","published").maybeSingle();
    if(re)throw re;if(!review)throw new ApiError("REVIEW_NOT_FOUND",404);
    const {error:upsertError}=await db.from("aqx_favorites_app_review_likes").upsert({review_id:review.id,owner_type:"guest",owner_id:g.guest_id,reaction_type:reaction},{onConflict:"review_id,owner_type,owner_id"});
    if(upsertError)throw upsertError;
    const {count,error:countError}=await db.from("aqx_favorites_app_review_likes").select("id",{count:"exact",head:true}).eq("review_id",review.id).in("reaction_type",["like","love"]);
    if(countError)throw countError;
    const {error:updateError}=await db.from("aqx_favorites_app_reviews").update({likes_count:count||0}).eq("id",review.id).eq("owner_type","guest");
    if(updateError)throw updateError;
    return out(req,{ok:true,reaction_type:reaction,likes_count:count||0});
  }
  if(req.method==="GET" && /\/community$/.test(path)) {
    return out(req,await guestCommunity(req,g.guest_id,url));
  }
  return out(req,{error:"not_found"},404);
}
Deno.serve(async(req)=>{
  try{return await handle(req)}
  catch(e){
    const status=e instanceof ApiError?e.status:500;
    const code=e instanceof ApiError?e.code:"guest_favorites_internal_error";
    console.error("aqx_favorites_guest_error",code,JSON.stringify({name:(e as any)?.name,message:(e as any)?.message,code:(e as any)?.code,details:(e as any)?.details,hint:(e as any)?.hint,status:(e as any)?.status,string:String(e)}));
    const headers=new Headers({...cors(req),"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
    if(e instanceof ApiError&&e.retryAfterSeconds>0)headers.set("Retry-After",String(e.retryAfterSeconds));
    return new Response(JSON.stringify({error:code}),{status,headers});
  }
});
