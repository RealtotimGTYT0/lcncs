// The admin web page: one self-contained HTML file. Everything shown is put on the page with textContent (never innerHTML),
// and the admin token is only kept in this browser tab (sessionStorage) and sent to the same website as a Bearer header.
export const ADMIN_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>TokenStore licenses</title>
<style>
:root{color-scheme:dark light;--bg:#111318;--card:#1a1d24;--fg:#e8e9ec;--mut:#9aa0ac;--line:#2b303a;--acc:#6aa9ff;--bad:#ff6b6b;--ok:#5fd38d}
@media (prefers-color-scheme:light){:root{--bg:#f4f5f7;--card:#fff;--fg:#1b1e24;--mut:#5d6573;--line:#dde0e6;--acc:#1f6feb;--bad:#c62828;--ok:#1b7f45}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,sans-serif}
main{max-width:980px;margin:0 auto;padding:20px 16px}
h1{font-size:22px;margin:0 0 14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;margin:0 0 14px}
label{display:block;font-size:13px;color:var(--mut);margin:0 0 3px}
input{width:100%;box-sizing:border-box;padding:8px;border:1px solid var(--line);border-radius:6px;background:transparent;color:inherit;font:inherit}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:10px}
button{padding:7px 12px;border-radius:6px;border:1px solid var(--line);background:var(--acc);color:#fff;font:inherit;cursor:pointer}
button.ghost{background:transparent;color:var(--fg)}
button:disabled{opacity:.5}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:7px 6px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--mut);font-weight:600;font-size:12px}
code{font-family:ui-monospace,Consolas,monospace}
.bad{color:var(--bad)}.ok{color:var(--ok)}.mut{color:var(--mut)}
.scroll{overflow-x:auto}
#msg{min-height:1.4em;margin:6px 0 0}
</style></head><body><main>
<h1>TokenStore licenses</h1>
<div class="card" id="login">
  <label for="tok">Admin token (ADMIN_TOKEN from your .env or Vercel settings)</label>
  <div class="row"><input id="tok" type="password" autocomplete="off"><div><button id="go">Sign in</button></div></div>
  <p class="mut" style="margin:0">The token stays in this browser tab only.</p>
</div>
<div id="app" hidden>
  <div class="card">
    <strong>Make a license</strong>
    <div class="row" style="margin-top:10px">
      <div><label for="name">Name (who it is for)</label><input id="name" maxlength="60"></div>
      <div><label for="days">Days (empty = never expires)</label><input id="days" type="number" min="1" max="3650"></div>
      <div><label for="inst">Websites allowed</label><input id="inst" type="number" min="1" max="50" value="1"></div>
      <div><label for="note">Private note</label><input id="note" maxlength="200"></div>
    </div>
    <button id="make">Create</button>
    <div id="msg"></div>
  </div>
  <div class="card scroll"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><strong>Licenses</strong><span><button class="ghost" id="reload">Refresh</button> <button class="ghost" id="out">Sign out</button></span></div>
    <table><thead><tr><th>Key</th><th>Name</th><th>Sites</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>
</div>
<script>
(function(){
  var $=function(id){return document.getElementById(id)};
  var tok=''; try{tok=sessionStorage.getItem('tok')||''}catch(e){}
  function msg(t,bad){var m=$('msg');m.textContent=t;m.className=bad?'bad':'ok'}
  function api(path,body){
    return fetch(path,{method:body?'POST':'GET',headers:{'authorization':'Bearer '+tok,'content-type':'application/json'},body:body?JSON.stringify(body):undefined})
      .then(function(r){return r.json().then(function(j){if(!r.ok||j.ok===false)throw new Error(j.error||('error '+r.status));return j})});
  }
  function cell(tr,text,cls){var td=document.createElement('td');td.textContent=text;if(cls)td.className=cls;tr.appendChild(td);return td}
  function btn(td,label,fn){var b=document.createElement('button');b.className='ghost';b.textContent=label;b.style.marginRight='4px';b.onclick=function(){b.disabled=true;fn().then(load).catch(function(e){msg(e.message,true);b.disabled=false})};td.appendChild(b)}
  function load(){
    return api('/admin/list',null).then(function(j){
      $('login').hidden=true;$('app').hidden=false;
      var rows=$('rows');rows.textContent='';
      j.licenses.forEach(function(l){
        var tr=document.createElement('tr');
        var k=cell(tr,'');var c=document.createElement('code');c.textContent=l.key;k.appendChild(c);
        cell(tr,l.name+(l.note?'  ('+l.note+')':''));
        var n=Object.keys(l.instances||{}).length;
        cell(tr,n+' / '+l.maxInstances);
        cell(tr,l.expiresAt?l.expiresAt.slice(0,10):'never');
        var expired=l.expiresAt&&new Date(l.expiresAt)<new Date();
        cell(tr,l.revoked?'revoked':expired?'expired':'active',l.revoked||expired?'bad':'ok');
        var td=document.createElement('td');
        btn(td,l.revoked?'Restore':'Revoke',function(){return api('/admin/revoke',{key:l.key,revoked:!l.revoked})});
        btn(td,'Reset sites',function(){return api('/admin/reset',{key:l.key})});
        tr.appendChild(td);rows.appendChild(tr);
      });
      if(!j.licenses.length){var tr=document.createElement('tr');cell(tr,'No licenses yet.','mut');rows.appendChild(tr)}
    });
  }
  $('go').onclick=function(){tok=$('tok').value.trim();load().then(function(){try{sessionStorage.setItem('tok',tok)}catch(e){}}).catch(function(e){tok='';alert('Could not sign in: '+e.message)})};
  $('out').onclick=function(){try{sessionStorage.removeItem('tok')}catch(e){}location.reload()};
  $('reload').onclick=load;
  $('make').onclick=function(){
    var body={name:$('name').value.trim(),instances:Number($('inst').value||1),note:$('note').value};
    if($('days').value)body.days=Number($('days').value);
    $('make').disabled=true;
    api('/admin/create',body).then(function(j){msg('Created: '+j.license.key+'  (copy it now, send it to the buyer privately)');$('name').value='';return load()})
      .catch(function(e){msg(e.message,true)}).then(function(){$('make').disabled=false});
  };
  if(tok){load().catch(function(){tok='';try{sessionStorage.removeItem('tok')}catch(e){}})}
})();
</script></main></body></html>`;
