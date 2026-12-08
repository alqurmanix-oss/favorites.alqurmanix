const $=id=>document.getElementById(id);
function send(type,extra={}){return chrome.runtime.sendMessage({type,...extra});}
function show(message){$("message").textContent=message;}
function downloadJson(data){
 const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json;charset=utf-8"});
 const url=URL.createObjectURL(blob);
 const a=document.createElement("a");
 a.href=url;
 a.download="AQX-Favorites-Local-Backup-"+new Date().toISOString().slice(0,10)+".json";
 document.body.appendChild(a);
 a.click();
 a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1500);
}
async function refresh(){
 const r=await send("AQX_STATUS");
 if(!r?.ok)return;
 $("connection").textContent="حفظ محلي فقط";
 $("pending").textContent=r.pending;
 $("sync").disabled=!r.pending;
}
$("save").addEventListener("click",async()=>{
 const b=$("save");b.disabled=true;show("جارٍ حفظ الصفحة محليًا…");
 const r=await send("AQX_SAVE_CURRENT");
 show(r?.ok?r.result.message:r?.error||"تعذر الحفظ.");
 await refresh();b.disabled=false;
});
$("sync").addEventListener("click",async()=>{
 const b=$("sync");b.disabled=true;show("جارٍ تجهيز نسخة المحفوظات المحلية…");
 const r=await send("AQX_EXPORT_LOCAL_QUEUE");
 if(r?.ok){
  downloadJson(r.backup);
  show("تم تنزيل النسخة المحلية. بقيت كل العناصر محفوظة داخل الإضافة دون حذف.");
 }else show(r?.error||"تعذر تجهيز النسخة.");
 await refresh();b.disabled=false;
});
refresh();
