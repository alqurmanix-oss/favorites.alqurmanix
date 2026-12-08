import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info, x-aqx-guest-token",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
  "Vary": "Origin"
};
function out(data: unknown, status=200) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
}
const sha = async (s:string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
const token = () => {
  const b=crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
};
function normalize(value:unknown) {
  if(typeof value!=="string" || value.length>2048) throw new Error("invalid_url");
  const u=new URL(value.trim());
  if(!["http:","https:"].includes(u.protocol)||u.username||u.password) throw new Error("invalid_url");
  u.hash="";u.hostname=u.hostname.toLowerCase();u.searchParams.sort();
  const url=u.toString();
  return {url,normalized_url:url.replace(/\/$/,"")};
}
async function body(req:Request) {
  const b=await req.json().catch(()=>null);
  return b&&typeof b==="object"&&!Array.isArray(b)?b:null;
}
async function guest(req:Request) {
  const raw=req.headers.get("x-aqx-guest-token")||"";
  if(raw.length<32||raw.length>256) throw new Error("GUEST_SESSION_INVALID");
  const hash=await sha(raw), now=new Date().toISOString();
  const {data:s,error}=await db.from("aqx_guest_favorites_sessions")
    .select("guest_id,status,expires_at").eq("token_hash",hash).is("revoked_at",null).maybeSingle();
  if(error) throw new Error("GUEST_DATABASE_ERROR");
  if(s && s.status==="active" && new Date(s.expires_at).getTime()>Date.now()) {
    await db.from("aqx_guest_favorites_sessions").update({
      last_activity_at:now,expires_at:new Date(Date.now()+180*86400000).toISOString()
    }).eq("guest_id",s.guest_id);
    return s.guest_id as string;
  }
  // Recovery key supports restoring the same guest library on a new device.
  const {data:recovery,error:re}=await db.from("aqx_guest_favorites_sessions")
    .select("guest_id,status,expires_at").eq("recovery_key_hash",hash)
    .eq("status","active").is("revoked_at",null).gt("expires_at",now).maybeSingle();
  if(re) throw new Error("GUEST_DATABASE_ERROR");
  if(recovery) {
    await db.from("aqx_guest_favorites_sessions").update({last_activity_at:now})
      .eq("guest_id",recovery.guest_id);
    return recovery.guest_id as string;
  }
  const {data:d,error:de}=await db.from("aqx_guest_favorites_devices").select("id,guest_id")
    .eq("device_token_hash",hash).is("revoked_at",null).maybeSingle();
  if(de||!d) throw new Error("GUEST_SESSION_INVALID");
  const {data:owner,error:oe}=await db.from("aqx_guest_favorites_sessions").select("guest_id")
    .eq("guest_id",d.guest_id).eq("status","active").is("revoked_at",null).gt("expires_at",now).maybeSingle();
  if(oe||!owner) throw new Error("GUEST_SESSION_INVALID");
  await db.from("aqx_guest_favorites_devices").update({last_seen_at:now}).eq("id",d.id);
  return d.guest_id as string;
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
  try {
    const path=new URL(req.url).pathname.replace(/\/+$/,"");
    if(req.method==="GET" && path.endsWith("/health")) {
      const {error}=await db.from("aqx_guest_favorites_sessions").select("guest_id",{head:true,count:"exact"});
      if(error) return out({ok:false,error:"database_unavailable"},503);
      return out({ok:true,service:"aqx-favorites-guest",database:"connected"});
    }
    if(req.method==="POST" && path.endsWith("/guest/session")) {
      const guest_token=token(),guest_id=crypto.randomUUID(),expires_at=new Date(Date.now()+180*86400000).toISOString();
      const {error}=await db.from("aqx_guest_favorites_sessions").insert({
        guest_id,token_hash:await sha(guest_token),user_agent:(req.headers.get("user-agent")||"").slice(0,500),expires_at
      });
      if(error) throw new Error("GUEST_SESSION_CREATE_FAILED");
      return out({success:true,guest_id,guest_token,expires_at},201);
    }
    const guest_id=await guest(req);
    if(req.method==="GET" && path.endsWith("/items")) {
      const u=new URL(req.url),limit=Math.min(100,Math.max(1,Number(u.searchParams.get("limit")||50)));
      const offset=Math.max(0,Number(u.searchParams.get("offset")||0));
      let q=db.from("aqx_guest_favorites_items").select("*").eq("guest_id",guest_id)
        .is("deleted_at",null).order("created_at",{ascending:false}).range(offset,offset+limit-1);
      const {data,error}=await q;
      if(error) throw new Error("FAVORITES_READ_FAILED");
      return out({guest_id,items:data||[],count:(data||[]).length});
    }
    if(req.method==="POST" && path.endsWith("/items")) {
      const b=await body(req);if(!b) return out({error:"invalid_json"},400);
      let u;try{u=normalize(b.url)}catch{return out({error:"invalid_url"},400)}
      const title=String(b.title||u.url).slice(0,500);
      const {data,error}=await db.from("aqx_guest_favorites_items").insert({
        guest_id,...u,title,note:String(b.note||"").slice(0,5000),
        item_type:String(b.item_type||"link").slice(0,40),
        tags:Array.isArray(b.tags)?b.tags.slice(0,30).map((x:unknown)=>String(x).slice(0,50)):[],
        metadata:b.metadata&&typeof b.metadata==="object"&&!Array.isArray(b.metadata)?b.metadata:{}
      }).select("*").single();
      if(error?.code==="23505") {
        const {data:existing}=await db.from("aqx_guest_favorites_items").select("*")
          .eq("guest_id",guest_id).eq("normalized_url",u.normalized_url).is("deleted_at",null).maybeSingle();
        return out({success:true,already_saved:true,item:existing},200);
      }
      if(error) throw new Error("FAVORITES_SAVE_FAILED");
      return out({success:true,item:data},201);
    }
    if(req.method==="GET" && path.endsWith("/guest/devices")) {
      const {data,error}=await db.from("aqx_guest_favorites_devices").select("id,device_label,created_at,last_seen_at,revoked_at")
        .eq("guest_id",guest_id).is("revoked_at",null).order("last_seen_at",{ascending:false});
      if(error) throw new Error("GUEST_DEVICES_READ_FAILED");
      return out({devices:data||[]});
    }
    if(req.method==="POST" && path.endsWith("/guest/device/trust")) {
      const b=await body(req),device_token=token();
      const {data,error}=await db.from("aqx_guest_favorites_devices").insert({
        guest_id,device_token_hash:await sha(device_token),device_label:String(b?.device_label||"جهاز جديد").slice(0,100)
      }).select("id").single();
      if(error) throw new Error("GUEST_DEVICE_TRUST_FAILED");
      return out({success:true,device_id:data.id,device_token},201);
    }
    if(req.method==="POST" && path.endsWith("/guest/recovery-key")) {
      const b=await body(req),key=String(b?.recovery_key||"").trim();
      if(key.length<32||key.length>256) return out({error:"RECOVERY_KEY_INVALID"},400);
      const {error}=await db.from("aqx_guest_favorites_sessions").update({recovery_key_hash:await sha(key)}).eq("guest_id",guest_id);
      if(error) throw new Error("RECOVERY_KEY_SAVE_FAILED");
      return out({success:true,saved:true});
    }
    return out({error:"not_found"},404);
  } catch(e) {
    const message=e instanceof Error?e.message:"internal_error";
    const status=message==="GUEST_SESSION_INVALID"?401:500;
    console.error("aqx-favorites-guest",message);
    return out({error:message},status);
  }
});