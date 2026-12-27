(function(){
"use strict";
function slugify(s){return (s||"").toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"your-tool";}
function badgeCode(slug,variant){return '<a href="https://lookforit.xyz/tools/'+slug+'.html" target="_blank" rel="noopener"><img src="https://lookforit.xyz/assets/badge-'+(variant||"dark")+'.svg" alt="Featured on LookForIt" width="220" height="48" loading="lazy"></a>';}
function nextLaunchDate(from){var d=new Date(from||Date.now());d.setDate(d.getDate()+7);while(d.getDay()!==1){d.setDate(d.getDate()+1);}return d;}
function refCode(){var c="ABCDEFGHJKMNPQRSTUVWXYZ23456789",s="";for(var i=0;i<6;i++){s+=c[Math.floor(Math.random()*c.length)];}return "LFI-"+s;}
function copyText(t,btn){function done(){if(btn){var o=btn.textContent;btn.textContent="Copied ✓";setTimeout(function(){btn.textContent=o;},1600);}}
 if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done).catch(function(){fallback();});}else{fallback();}
 function fallback(){var ta=document.createElement("textarea");ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand("copy");}catch(e){}ta.remove();done();}}
window.LookForItLaunch={slugify:slugify,badgeCode:badgeCode,nextLaunchDate:nextLaunchDate,refCode:refCode};

var form=document.getElementById("launch-form");
if(form){
 var nameI=form.elements.name,code=document.getElementById("badge-code"),path=document.getElementById("launch-path"),box=document.getElementById("badge-box");
 function refresh(){code.value=badgeCode(slugify(nameI.value),"dark");box.style.display=(path.value.indexOf("badge")===0)?"":"none";}
 nameI.addEventListener("input",refresh);path.addEventListener("change",refresh);refresh();
 document.getElementById("copy-badge").addEventListener("click",function(){copyText(code.value,this);});
 document.getElementById("verify-badge").addEventListener("click",function(){
  var out=document.getElementById("verify-result"),url=form.elements.url.value.trim();
  if(!url){out.textContent="Enter your product URL first.";return;}
  out.textContent="Checking your site for the badge link…";
  fetch("/api/verify-badge",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url:url,slug:slugify(nameI.value)})})
   .then(function(r){return r.json();})
   .then(function(j){out.textContent=j.verified?"✓ Badge verified on your site. You are whitelisted for the free dated queue.":"Badge not found yet ("+(j.reason||"not detected")+"). Add the code to your footer, or submit anyway — status: Whitelisted, verification pending (manual check).";})
   .catch(function(){out.textContent="Automated check unavailable here. Submit anyway — status: Whitelisted, verification pending (manual check from your email).";});
 });
 form.addEventListener("submit",function(ev){
  ev.preventDefault();
  if(!form.checkValidity()){form.reportValidity();return;}
  var data={};["name","url","tagline","description","category","pricing","email","logo","path"].forEach(function(k){data[k]=form.elements[k].value.trim();});
  data.slug=slugify(data.name);try{data.username=localStorage.getItem("lfi-username")||"";}catch(e){data.username="";}data.ref=refCode();
  var fast=data.path.indexOf("fast")>-1;
  data.launchDate=fast?new Date(Date.now()+48*3600*1000).toISOString().slice(0,10):nextLaunchDate().toISOString().slice(0,10);
  data.status=data.path.indexOf("badge")===0?"Whitelisted — verification pending":"Waitlist — review pending";
  data.submittedAt=new Date().toISOString();
  try{localStorage.setItem("lfi-submission-"+data.ref,JSON.stringify(data));localStorage.setItem("lfi-last-ref",data.ref);}catch(e){}
  var fees={"badge":"Free (badge)","nobadge":"$19 one-time","badge-fast":"$29 fast-track","nobadge-fast":"$48 ($19+$29)","featured":"$49/month sponsored featured","verified":"$9/month verified add-on"};
  var lines=["LookForIt launch submission "+data.ref,"Product: "+data.name,"URL: "+data.url,"Tagline: "+data.tagline,"Description: "+data.description,"Category: "+data.category,"Pricing model: "+data.pricing,"Founder email: "+data.email,"Logo: "+(data.logo||"-"),"Path: "+data.path+" ("+fees[data.path]+")","Status: "+data.status,"Estimated launch date: "+data.launchDate,"Listing slug: "+data.slug];
  var mailto="mailto:founder@syedsenterprises.org?subject="+encodeURIComponent("LookForIt submission "+data.ref+" — "+data.name)+"&body="+encodeURIComponent(lines.join("\n"));
  var result=document.getElementById("submit-result");
  result.innerHTML='<div class="key-box"><h3>Queue entry created: '+data.ref+'</h3><p>Status: <strong>'+data.status+'</strong><br>Estimated launch date: <strong>'+data.launchDate+'</strong>'+(fast?" (fast-track, within 48h after approval and payment)":" (Monday launch queue)")+'<br>Fee: <strong>'+fees[data.path]+'</strong> — invoiced via PayPal after approval, nothing charged now.</p><p><a class="button primary" href="'+mailto+'">Send confirmation email to complete submission</a> <a class="button ghost" href="/queue/">Check status</a></p></div>';
  fetch("/api/submit",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)})
   .then(function(r){return r.json();})
   .then(function(j){if(j&&j.stored){result.insertAdjacentHTML("beforeend",'<p class="form-note">✓ Also saved to the server queue.</p>');}})
   .catch(function(){});
  result.scrollIntoView({behavior:"smooth",block:"center"});
 });
}
var gen=document.getElementById("badge-gen");
if(gen){
 var slugI=document.getElementById("badge-slug"),varI=document.getElementById("badge-variant"),out=document.getElementById("badge-gen-code");
 function g(){out.value=badgeCode(slugify(slugI.value),varI.value);}
 slugI.addEventListener("input",g);varI.addEventListener("change",g);g();
 document.getElementById("copy-gen").addEventListener("click",function(){copyText(out.value,this);});
}
var sf=document.getElementById("status-form");
if(sf){
 sf.addEventListener("submit",function(ev){
  ev.preventDefault();
  var ref=document.getElementById("status-ref").value.trim().toUpperCase(),out=document.getElementById("status-result");
  function show(d,src){out.innerHTML='<div class="key-box"><p><strong>'+d.ref+'</strong> — '+d.name+'<br>Status: <strong>'+d.status+'</strong><br>Estimated launch: <strong>'+d.launchDate+'</strong><br><span class="form-note">Source: '+src+'. Email confirmation is authoritative.</span></p></div>';}
  fetch("/api/status?ref="+encodeURIComponent(ref)).then(function(r){return r.json();}).then(function(j){
   if(j&&j.found){show(j.submission,"server queue");return;} throw new Error("notfound");
  }).catch(function(){
   try{var raw=localStorage.getItem("lfi-submission-"+ref);if(raw){show(JSON.parse(raw),"this browser");return;}}catch(e){}
   out.innerHTML='<p class="form-note">No entry found for that code here. Check the code, or email founder@syedsenterprises.org — the confirmation email is authoritative.</p>';
  });
 });
}
var af=document.getElementById("admin-form");
if(af){
 af.addEventListener("submit",function(ev){
  ev.preventDefault();
  var out=document.getElementById("admin-result");out.textContent="Loading…";
  fetch("/api/admin",{headers:{"x-admin-password":document.getElementById("admin-pass").value}})
   .then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j};});})
   .then(function(x){
    if(!x.ok){out.innerHTML='<p class="form-note">'+(x.j.error||"Admin unavailable.")+'</p>';return;}
    if(!x.j.submissions.length){out.innerHTML='<p class="form-note">No submissions in server queue yet.</p>';return;}
    out.innerHTML=x.j.submissions.map(function(s){return '<div class="search-result"><h3>'+s.ref+' — '+s.name+'</h3><p>'+s.url+' · '+s.path+' · '+s.status+' · launch '+s.launchDate+'<br>'+s.email+'</p></div>';}).join("");
   }).catch(function(){out.innerHTML='<p class="form-note">Admin API unavailable on this host (static hosting). Submissions arrive by email until the Vercel deployment is live.</p>';});
 });
}
})();
