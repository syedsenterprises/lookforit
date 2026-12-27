(function(){
"use strict";
function esc(s){return String(s||"").replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function api(path,opts){return fetch(path,Object.assign({headers:{"Content-Type":"application/json"}},opts||{})).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j};});});}
var signup=document.getElementById("signup-form");
if(signup){signup.addEventListener("submit",function(e){e.preventDefault();var f=signup.elements,out=document.getElementById("auth-result");
 api("/api/auth?action=signup",{method:"POST",body:JSON.stringify({username:f.username.value,name:f.name.value,email:f.email.value,password:f.password.value})})
 .then(function(x){if(x.ok){try{localStorage.setItem("lfi-username",x.j.user.username);}catch(err){}location.href="/dashboard/";}
  else out.innerHTML='<p class="form-note">'+esc(x.j.error||"Sign up failed.")+'</p>';})
 .catch(function(){out.innerHTML='<p class="form-note">Accounts API unavailable on this host yet. Submissions still work by email via <a href="/submit/">/submit/</a>.</p>';});});}
var login=document.getElementById("login-form");
if(login){login.addEventListener("submit",function(e){e.preventDefault();var f=login.elements,out=document.getElementById("auth-result");
 api("/api/auth?action=login",{method:"POST",body:JSON.stringify({id:f.id.value,password:f.password.value})})
 .then(function(x){if(x.ok){try{localStorage.setItem("lfi-username",x.j.user.username);}catch(err){}location.href="/dashboard/";}
  else out.innerHTML='<p class="form-note">'+esc(x.j.error||"Sign in failed.")+'</p>';})
 .catch(function(){out.innerHTML='<p class="form-note">Accounts API unavailable on this host yet.</p>';});});}
var dash=document.getElementById("dashboard");
if(dash){
 api("/api/auth?action=me").then(function(x){
  if(!x.j.user){dash.innerHTML='<p>Please <a href="/login/">sign in</a> or <a href="/signup/">create your maker profile</a>.</p>';return;}
  var u=x.j.user;
  document.getElementById("dash-name").textContent=u.name+" (@"+u.username+")";
  var pf=document.getElementById("profile-form");
  pf.elements.name.value=u.name||"";pf.elements.bio.value=u.bio||"";pf.elements.website.value=u.website||"";
  pf.elements.x.value=(u.socials||{}).x||"";pf.elements.github.value=(u.socials||{}).github||"";
  document.getElementById("profile-link").href="/u/"+u.username;
  api("/api/my").then(function(y){
   var box=document.getElementById("my-submissions");
   if(!y.ok){box.innerHTML='<p class="form-note">'+esc(y.j.error||"")+'</p>';return;}
   if(!y.j.submissions.length){box.innerHTML='<p>No submissions yet. <a href="/submit/">Submit your first tool</a> — free with the badge.</p>';return;}
   box.innerHTML=y.j.submissions.map(function(s){
    return '<article class="card"><h3><a href="/p/'+esc(s.slug)+'">'+esc(s.name)+'</a></h3><p>'+esc(s.tagline)+'</p><p class="form-note">Ref '+esc(s.ref)+' · Status: <strong>'+esc(s.status)+'</strong> · Launch: '+esc(s.launchDate)+(s.queuePosition?' · Queue position: '+s.queuePosition:'')+' · Path: '+esc(s.path)+'</p><p><a href="/badge/">Badge code</a> · <a href="mailto:founder@syedsenterprises.org?subject='+encodeURIComponent("Upgrade "+s.ref+" — skip queue / featured")+'">Request upgrade invoice (skip queue +$29 / featured $49/mo)</a></p></article>';
   }).join("");
  });
 }).catch(function(){dash.innerHTML='<p class="form-note">Accounts API unavailable on this host yet. Your submissions by email are unaffected.</p>';});
 var pf2=document.getElementById("profile-form");
 if(pf2){pf2.addEventListener("submit",function(e){e.preventDefault();var f=pf2.elements;
  api("/api/profile",{method:"POST",body:JSON.stringify({name:f.name.value,bio:f.bio.value,website:f.website.value,socials:{x:f.x.value,github:f.github.value}})})
  .then(function(x){document.getElementById("profile-result").textContent=x.ok?"Profile saved ✓":(x.j.error||"Save failed.");});});}
 var lo=document.getElementById("logout");
 if(lo){lo.addEventListener("click",function(){api("/api/auth?action=logout",{method:"POST",body:"{}"}).then(function(){try{localStorage.removeItem("lfi-username");}catch(e){}location.href="/";});});}
}
var prof=document.getElementById("maker-profile");
if(prof){
 var username=(location.pathname.match(/\/u\/([a-z0-9_]+)/i)||[])[1]||new URLSearchParams(location.search).get("username")||"";
 api("/api/profile?username="+encodeURIComponent(username)).then(function(x){
  if(!x.ok){prof.innerHTML='<p class="form-note">'+esc(x.j.error||"Profile not found.")+'</p>';return;}
  var p=x.j.profile,initials=(p.name||p.username).split(/\s+/).map(function(w){return w[0];}).join("").slice(0,2).toUpperCase();
  prof.innerHTML='<div class="key-box"><p style="font-size:2rem;margin:0" aria-hidden="true">'+esc(initials)+'</p><h1>'+esc(p.name)+'</h1><p class="form-note">@'+esc(p.username)+' · Maker since '+esc((p.createdAt||"").slice(0,10))+'</p><p>'+esc(p.bio||"")+'</p>'
   +(p.website?'<p><a href="'+esc(p.website)+'" rel="noopener">'+esc(p.website)+'</a></p>':'')
   +((p.socials||{}).x?'<p>X: '+esc(p.socials.x)+'</p>':'')+((p.socials||{}).github?'<p>GitHub: '+esc(p.socials.github)+'</p>':'')+'</div>'
   +'<h2>Launched products</h2>'+(x.j.products.length?x.j.products.map(function(s){
      return '<article class="card"><h3><a href="/p/'+esc(s.slug)+'">'+esc(s.name)+'</a></h3><p>'+esc(s.tagline)+'</p><p class="form-note">'+esc(s.status)+' · Launch '+esc(s.launchDate)+'</p></article>';}).join("")
     :'<p class="form-note">No launches yet.</p>');
 }).catch(function(){prof.innerHTML='<p class="form-note">Profiles API unavailable on this host yet.</p>';});
}
var prod=document.getElementById("product-page");
if(prod){
 var slug=(location.pathname.match(/\/p\/([a-z0-9-]+)/i)||[])[1]||new URLSearchParams(location.search).get("slug")||"";
 function load(){api("/api/product?slug="+encodeURIComponent(slug)).then(function(x){
  if(!x.ok){prod.innerHTML='<p class="form-note">'+esc(x.j.error||"Product not found.")+' Browse the <a href="/tools/">catalog</a>.</p>';return;}
  var s=x.j.product;
  prod.innerHTML=(s.logo?'<p><img src="'+esc(s.logo)+'" alt="'+esc(s.name)+' logo" style="max-height:72px"></p>':'')
   +'<h1>'+esc(s.name)+'</h1><p class="lede">'+esc(s.tagline)+'</p><p>'+esc(s.description)+'</p>'
   +'<p class="form-note">'+esc(s.category)+' · '+esc(s.pricing)+' · Launch '+esc(s.launchDate)+' · '+esc(s.status)
   +(/whitelist|badge verified/i.test(s.status)?' · ✓ Badge verified':'')
   +(s.username?' · Maker: <a href="/u/'+esc(s.username)+'">@'+esc(s.username)+'</a>':'')+'</p>'
   +'<p><a class="button primary" href="'+esc(s.url)+'" rel="noopener" target="_blank">Visit product</a> '
   +'<button class="button ghost" id="upvote">▲ Upvote ('+x.j.upvotes+')</button></p><p id="upvote-result" class="form-note"></p>'
   +'<h2>Comments</h2><div>'+(x.j.comments.length?x.j.comments.map(function(c){return '<div class="search-result"><p><strong>@'+esc(c.user)+'</strong> · '+esc((c.at||"").slice(0,10))+'</p><p>'+esc(c.text)+'</p></div>';}).join(""):'<p class="form-note">No comments yet.</p>')+'</div>'
   +'<form id="comment-form" class="tool-panel"><div class="row"><label>Comment (sign-in required)<textarea name="text" rows="3" maxlength="1000"></textarea></label></div><p><button class="button primary" type="submit">Post comment</button></p></form>';
  document.getElementById("upvote").addEventListener("click",function(){
   api("/api/product?slug="+encodeURIComponent(slug),{method:"POST",body:JSON.stringify({action:"upvote"})}).then(function(y){
    document.getElementById("upvote-result").textContent=y.ok?(y.j.already?"You already upvoted.":"Thanks for the upvote ✓"):(y.j.error||"Sign in to upvote.");
    if(y.ok&&!y.j.already)load();});});
  document.getElementById("comment-form").addEventListener("submit",function(e){e.preventDefault();
   api("/api/product?slug="+encodeURIComponent(slug),{method:"POST",body:JSON.stringify({action:"comment",text:e.target.elements.text.value})})
   .then(function(y){if(y.ok)load();else alert(y.j.error||"Sign in to comment.");});});
 }).catch(function(){prod.innerHTML='<p class="form-note">Product API unavailable on this host yet.</p>';});}
 load();
}
var board=document.getElementById("launch-board");
if(board){
 api("/api/board").then(function(x){
  function list(title,items){return '<h2>'+title+'</h2>'+(items.length?items.map(function(s){
   return '<article class="card"><h3><a href="/p/'+esc(s.slug)+'">'+esc(s.name)+'</a></h3><p>'+esc(s.tagline)+'</p><p class="form-note">Launch '+esc(s.launchDate)+' · '+esc(s.status)+(s.username?' · <a href="/u/'+esc(s.username)+'">@'+esc(s.username)+'</a>':'')+'</p></article>';}).join("")
   :'<p class="form-note">Nothing here yet — real launches will appear as makers submit. <a href="/submit/">Be the first</a>.</p>');}
  board.innerHTML=list("Today's launches",x.j.today||[])+list("This week's queue",x.j.thisWeek||[])+list("Upcoming dated queue",x.j.upcoming||[]);
 }).catch(function(){board.innerHTML='<p class="form-note">Launch board API unavailable on this host yet. <a href="/submit/">Submit your tool</a>.</p>';});
}
})();
