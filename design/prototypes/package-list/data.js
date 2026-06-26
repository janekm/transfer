// Shared fake data for the JTransfer package-list prototypes.
// Classic script (no ES modules) so it loads from file:// in each prototype.

var PACKAGES = [
  { id:"pkg_krea2_loras", title:"Krea2 paired style LoRAs", status:"open", items:6, size:2815892248, created:"2026-06-25", expires:"2026-07-02", kind:"mix" },
  { id:"pkg_civitai_krea2", title:"redcraftKREA2RedMix_krea2Edition.safetensors", status:"open", items:1, size:13141783440, created:"2026-06-26", expires:"2026-07-03", kind:"model" },
  { id:"pkg_mystrica", title:"Mystrica Colorimeter Play delivery v1.0.1", status:"open", items:6, size:1041427587, created:"2026-06-11", expires:"2026-06-18", kind:"code" },
  { id:"pkg_wellbeing_009", title:"wellbeing-009-fe-assets", status:"expired", items:1, size:85553, created:"2026-05-15", expires:"2026-05-22", kind:"assets" },
  { id:"pkg_wellbeing_008", title:"wellbeing-008-fe-assets", status:"expired", items:1, size:154044, created:"2026-05-14", expires:"2026-05-21", kind:"assets" },
  { id:"pkg_thermal_detail", title:"WELLBEING-005 Thermal Comfort detailed card design", status:"expired", items:2, size:131336, created:"2026-05-13", expires:"2026-05-20", kind:"design" },
  { id:"pkg_thermal_overview", title:"WELLBEING-004 Thermal Comfort overview design", status:"expired", items:2, size:25686, created:"2026-05-13", expires:"2026-05-20", kind:"design" },
  { id:"pkg_mould", title:"WELLBEING-003 Mould detailed card design", status:"expired", items:1, size:68907, created:"2026-05-12", expires:"2026-05-19", kind:"design" },
  { id:"pkg_enzian", title:"Enzian Gemini analysis overlay", status:"expired", items:1, size:13437534, created:"2026-05-20", expires:"2026-05-27", kind:"video" },
  { id:"pkg_mp4", title:"CLI MP4 share 2026-05-09", status:"expired", items:4, size:158510605, created:"2026-05-09", expires:"2026-05-16", kind:"video" },
  { id:"pkg_bang", title:"Bang Creations", status:"expired", items:4, size:265131402, created:"2026-04-25", expires:"2026-05-02", kind:"mix" },
  { id:"pkg_test", title:"test", status:"expired", items:12, size:147046, created:"2026-04-22", expires:"2026-04-29", kind:"mix" },
  { id:"pkg_images", title:"Images", status:"expired", items:100, size:160969263, created:"2026-04-19", expires:"2026-04-26", kind:"image" },
  { id:"pkg_webp", title:"WebP preview repro", status:"expired", items:1, size:9343, created:"2026-04-15", expires:"2026-04-22", kind:"image" }
];

var KIND_LABEL = { mix:"Mix", model:"Model", code:"Code", assets:"Assets", design:"Design", video:"Video", image:"Image" };

function fmtBytes(n){
  if(n<1024) return n+" B";
  var u=["KB","MB","GB","TB"], i=-1, v=n;
  do { v/=1024; i++; } while(v>=1024 && i<u.length-1);
  return v.toFixed(v>=100?0:v>=10?1:2)+" "+u[i];
}
function fmtRel(d){
  var then=new Date(d).getTime(), now=new Date("2026-06-26T19:30:00").getTime();
  var days=Math.round((then-now)/86400000);
  if(days===0) return "today";
  if(days===1||days===-1) return days>0?"tomorrow":"yesterday";
  if(days>0) return "in "+days+"d";
  return Math.abs(days)+"d ago";
}
function statusInfo(s){
  if(s==="open") return { label:"Open", cls:"open" };
  if(s==="closed") return { label:"Closed", cls:"closed" };
  return { label:"Archived", cls:"arch" };
}
function expiryInfo(p){
  var ex=new Date(p.expires).getTime(), now=new Date("2026-06-26T19:30:00").getTime();
  var days=Math.round((ex-now)/86400000);
  if(p.status!=="open") return { label:"Expired", danger:false, muted:true };
  if(days<0) return { label:"Expired", danger:true };
  if(days<=1) return { label:"Expires <1d", danger:true };
  if(days<=2) return { label:"Expires "+days+"d", warn:true };
  return { label:"Expires "+days+"d", danger:false };
}
function copyToast(msg){
  var t=document.createElement("div");
  t.textContent=msg||"Share link copied";
  t.style.cssText="position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#0b0d12;color:#fff;padding:10px 16px;border-radius:8px;font:600 13px Inter,sans-serif;z-index:9999;box-shadow:0 12px 30px rgba(0,0,0,.25)";
  document.body.appendChild(t);
  setTimeout(function(){ t.style.transition="opacity .3s"; t.style.opacity="0"; setTimeout(function(){ t.remove(); },300); }, 1400);
}
