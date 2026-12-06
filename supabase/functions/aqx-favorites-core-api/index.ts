import { createClient } from "npm:@supabase/supabase-js@2.95.0";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"GET, POST, DELETE, OPTIONS","Content-Type":"application/json; charset=utf-8"};
const out=(x:unknown,s=200)=>new Response(JSON.stringify(x),{status:s,headers:cors});
const issuer="https://fkiokwwztbyztleeuwks.supabase.co/auth/v1";
function valid(t:string){try{const p=t.split(".")[1];if(!p)return false;const b=p.replace(/-/g,"+").replace(/_/g,"/");const c=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,"=")));return c?.iss===issuer&&c?.role==="authenticated"&&typeof c?.sub==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(c.sub)&&typeof c?.exp==="number"&&c.exp>Math.floor(Date.now()/1000)}catch{return false}}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(!["GET","POST","DELETE"].includes(req.method))return out({error:"method_not_allowed"},405);
 const h=req.headers.get("authorization")||"";if(!h.startsWith("Bearer "))return out({error:"authentication_required"},401);
 const token=h.slice(7).trim();if(!valid(token))return out({error:"invalid_or_untrusted_identity_token"},401);
 const url=Deno.env.get("SUPABASE_URL");let key=Deno.env.get("SUPABASE_ANON_KEY");
 if(!key){try{key=JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")||"{}").default}catch{}}
 if(!url||!key)return out({error:"service_configuration_error"},500);
 const db=createClient(url,key,{accessToken:async()=>token,auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 const u=new URL(req.url),path=u.pathname.split("/aqx-favorites-core-api")[1]?.replace(/\/+$/,"")||"/";
 try{
  if(req.method==="GET"&&path==="/favorites"){const {data,error}=await db.rpc("fav2_list_items",{p_search:u.searchParams.get("q"),p_collection_id:u.searchParams.get("collection_id"),p_limit:Number(u.searchParams.get("limit")||50),p_offset:Number(u.searchParams.get("offset")||0)});if(error)return out({error:"favorites_fetch_failed",code:error.code},400);return out({items:data||[]})}
  if(req.method==="GET"&&path==="/collections"){const {data,error}=await db.from("fav2_collections").select("*").is("deleted_at",null).order("sort_order").order("created_at");if(error)return out({error:"collections_fetch_failed",code:error.code},400);return out({collections:data||[]})}
  if(req.method==="GET"&&path==="/usage"){const {data,error}=await db.rpc("fav2_usage_summary");if(error)return out({error:"usage_fetch_failed",code:error.code},400);return out(data)}
  if(req.method==="GET"&&path==="/archive-search"){const q=u.searchParams.get("q")||"";if(q.length<2||q.length>200)return out({error:"invalid_search_query"},400);const {data,error}=await db.rpc("fav2_search_archives",{p_query:q,p_limit:Number(u.searchParams.get("limit")||20)});if(error)return out({error:"archive_search_failed",code:error.code},400);return out({results:data||[]})}
  if(req.method==="POST"){let b:any;try{b=await req.json()}catch{return out({error:"invalid_json"},400)}if(!b||typeof b!=="object"||Array.isArray(b))return out({error:"invalid_payload"},400);
   if(path==="/favorites"){const {data,error}=await db.rpc("fav2_save_item",{p_url:b.url,p_title:b.title,p_collection_id:b.collection_id??null,p_item_type:b.item_type??"link",p_description:b.description??null,p_notes:b.notes??null,p_tags:Array.isArray(b.tags)?b.tags:[]});if(error)return out({error:error.message==="invalid_url"?"invalid_url":error.message==="invalid_title"?"invalid_title":"favorite_save_failed",code:error.code},400);return out({item:data},201)}
   if(path==="/collections"){const {data,error}=await db.rpc("fav2_create_collection",{p_name:b.name,p_description:b.description??null,p_color:b.color??"purple"});if(error)return out({error:"collection_create_failed",code:error.code},400);return out({collection:data},201)}
   if(path==="/reminders"){const {data,error}=await db.rpc("fav2_create_reminder",{p_title:b.title,p_remind_at:b.remind_at,p_item_id:b.item_id??null,p_body:b.body??null,p_timezone:b.timezone??"UTC"});if(error)return out({error:"reminder_create_failed",code:error.code},400);return out({reminder:data},201)}
   if(path==="/annotations"){const {data,error}=await db.rpc("fav2_add_annotation",{p_item_id:b.item_id,p_kind:b.kind??"note",p_selected_text:b.selected_text??null,p_body:b.body??"",p_color:b.color??"yellow",p_anchor:b.anchor??{}});if(error)return out({error:"annotation_create_failed",code:error.code},400);return out({annotation:data},201)}
   if(path==="/reading-progress"){const {data,error}=await db.rpc("fav2_set_reading_progress",{p_item_id:b.item_id,p_progress:b.progress,p_last_position:b.last_position??{}});if(error)return out({error:"reading_progress_update_failed",code:error.code},400);return out({progress:data})}
   if(path==="/saved-searches"){const {data,error}=await db.rpc("fav2_save_search",{p_name:b.name,p_query:b.query,p_filters:b.filters??{}});if(error)return out({error:"saved_search_create_failed",code:error.code},400);return out({saved_search:data},201)}
  }
  const m=path.match(/^\/favorites\/([0-9a-f-]{36})$/i);if(req.method==="DELETE"&&m){const {data,error}=await db.rpc("fav2_delete_item",{p_item_id:m[1]});if(error)return out({error:"favorite_delete_failed",code:error.code},400);return data===true?out({deleted:true}):out({error:"favorite_not_found"},404)}
  return out({error:"not_found"},404);
 }catch(e){console.error("favorites_core_api_error",e);return out({error:"internal_error"},500)}
});