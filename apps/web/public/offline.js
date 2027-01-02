"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const valid = value => /^[0-9a-f-]{36}$/i.test(value || "");
  const selected = valid(query.get("workspace")) && valid(query.get("project"));
  const prefix = "kanbrix:offline:";
  const say = message => { $("status").textContent = message; };
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const bytes = size => crypto.getRandomValues(new Uint8Array(size));
  const encode = buffer => {
    const data = new Uint8Array(buffer);
    let result = "";
    for(let i=0;i<data.length;i+=8192)result+=String.fromCharCode(...data.subarray(i,i+8192));
    return btoa(result);
  };
  const decode = value => Uint8Array.from(atob(value), c=>c.charCodeAt(0));
  let view, key, storage, salt, snapshot;
  let reconnectNeeded=!navigator.onLine, busy=false;
  function lock(){
    view=key=storage=salt=snapshot=null;
    $("rows").replaceChildren();
    $("editor").hidden=true;
    $("unlock").hidden=false;
    $("pass").value="";
    say("Locked");
  }
  async function api(path, body){
    const res=await fetch("/api/v1/"+path,{credentials:"same-origin",cache:"no-store",method:body?"POST":"GET",
      headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
    if(!res.ok){
      if(storage && [401,403,404].includes(res.status)){localStorage.removeItem(storage);lock();}
      throw Error(res.status===409?"Another edit arrived. Review the saved version again.":"Access unavailable. Sign in and check project permissions.");
    }
    return res.json();
  }
  async function derive(passphrase,salt){
    const material=await crypto.subtle.importKey("raw",enc.encode(passphrase),"PBKDF2",false,["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",iterations:600000,salt},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  }
  async function persist(){
    const id=storage, previous=snapshot, iv=bytes(12);
    const raw=enc.encode(JSON.stringify(view));
    if(raw.length>600000)throw Error("Offline copy exceeds 600 KB. Shorten draft comments.");
    const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(id)},key,raw);
    if(!id||storage!==id||localStorage.getItem(id)!==previous)throw Error("Local copy changed. Reopen this page before saving.");
    const next=JSON.stringify({salt:encode(salt),iv:encode(iv),data:encode(data)});
    localStorage.setItem(id,next);
    snapshot=next;
  }
  const planning=()=> "workspaces/"+view.workspace+"/planning";
  async function reconcile(){
    const account=await api("auth/me");
    if(view.user!==account.id){lock();throw Error("The active account differs from this offline copy.");}
    const project=(await api(planning())).find(p=>p.project_id===view.project);
    if(!project){localStorage.removeItem(storage);lock();throw Error("Project unavailable. Removed the local copy.");}
    const latest=new Map(project.items.map(item=>[item.id,item]));
    const retained=[];
    for(const old of view.items){
      const current=latest.get(old.id);
      if(!current)continue;
      const next={...current,comment:old.comment};
      if(old.move&&current.due_date?.slice(0,10)!==old.move){
        next.move=old.move;
        if(old.updated_at!==current.updated_at||old.conflict)next.conflict=true;
      }
      retained.push(next);
    }
    for(const current of project.items){
      if(retained.length>=200)break;
      if(!retained.some(x=>x.id===current.id))retained.push(current);
    }
    view.items=retained;
    // Best-effort incremental docs & tombstones sync (do not lock/wipe on 404)
    try{
      const qs=view.synced_at?"?since="+encodeURIComponent(view.synced_at):"";
      const res=await fetch("/api/v1/projects/"+view.project+"/offline-sync"+qs,{credentials:"same-origin",cache:"no-store"});
      if(res.ok){
        const delta=await res.json();
        const deletedIssues=new Set((delta.tombstones||[]).filter(t=>t.entity_type==="issue").map(t=>t.entity_id));
        if(deletedIssues.size)view.items=view.items.filter(i=>!deletedIssues.has(i.id));
        const deletedDocs=new Set((delta.tombstones||[]).filter(t=>t.entity_type==="doc").map(t=>t.entity_id));
        const docMap=new Map((view.docs||[]).filter(d=>!deletedDocs.has(d.id)).map(d=>[d.id,d]));
        for(const d of (delta.docs||[]))docMap.set(d.id,d);
        view.docs=Array.from(docMap.values()).slice(0,50);
        if(delta.synced_at)view.synced_at=delta.synced_at;
      }
    }catch{/* Planning reconciliation succeeded; ignore optional delta sync errors */}
    await persist();
  }
  function show(){
    $("unlock").hidden=true;
    $("editor").hidden=false;
    $("rows").replaceChildren();
    for(const item of view.items){
      const article=document.createElement("article");
      const heading=document.createElement("strong");
      heading.textContent=view.name+"-"+item.issue_number+" · "+item.title;
      const label=document.createElement("label");
      label.textContent="Saved due date · "+(item.due_date?.slice(0,10)??"none")+" · Proposed date ";
      const date=document.createElement("input");date.type="date";date.value=item.move??"";
      date.oninput=()=>{item.move=date.value;say("Unsaved changes");};
      label.append(date);article.append(heading,label);
      if(item.conflict){
        const choice=document.createElement("p");
        choice.textContent="This ticket changed. Compare dates before applying. ";
        for(const keep of [false,true]){
          const button=document.createElement("button");
          button.textContent=keep?"Keep my proposed date":"Use server date";
          button.onclick=()=>{delete item.conflict;if(!keep)delete item.move;show();say("Save this choice locally.");};
          choice.append(button);
        }
        article.append(choice);
      }
      const comment=document.createElement("textarea");comment.maxLength=2000;
      comment.setAttribute("aria-label","Private draft for "+heading.textContent);
      comment.placeholder="Private comment draft";comment.value=item.comment??"";
      comment.oninput=()=>{item.comment=comment.value;say("Unsaved changes");};
      article.append(comment);$("rows").append(article);
    }
    say(view.items.length+" saved tickets · "+view.items.filter(i=>i.move).length+" pending date edits");
  }
  async function perform(task){
    if(busy)return;
    busy=true;
    const controls=[...document.querySelectorAll("button,input,textarea")];
    controls.forEach(c=>{c.disabled=true;});
    try{await task();}catch(e){say(e.message);}
    finally{controls.forEach(c=>{c.disabled=false;});busy=false;}
  }
  $("unlock").onsubmit=e=>{
    e.preventDefault();
    const pass=$("pass").value;$("pass").value="";
    perform(async()=>{
      if(!window.isSecureContext||!navigator.serviceWorker)throw Error("Use HTTPS or localhost in a supported browser.");
      let account=null;
      if(navigator.onLine){
        try{account=await api("auth/me");}
        catch(error){if(!(error instanceof TypeError))throw error;}
      }
      reconnectNeeded=!account;
      const ids=Object.keys(localStorage).filter(k=>k.startsWith(prefix+(account?account.id+":":""))&&(!selected||k.endsWith(":"+query.get("project"))));
      if(ids.length){
        for(const id of ids){
          const saved=localStorage.getItem(id);
          let decrypted,derived,record;
          try{
            record=JSON.parse(saved);
            derived=await derive(pass,decode(record.salt));
            decrypted=await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(record.iv),additionalData:enc.encode(id)},derived,decode(record.data));
          }catch{continue;}
          view=JSON.parse(dec.decode(decrypted));key=derived;storage=id;salt=decode(record.salt);snapshot=saved;
          if(account)await reconcile();
          show();return;
        }
        throw Error("Could not unlock this copy. Check the passphrase.");
      }
      if(!selected||!account)throw Error("Select a project in Portfolio while online first.");
      const ws=query.get("workspace"),project=query.get("project");
      const plan=(await api("workspaces/"+ws+"/planning")).find(p=>p.project_id===project);
      if(!plan)throw Error("No open tickets available.");
      await navigator.serviceWorker.register("/offline-sw.js");
      await navigator.serviceWorker.ready;
      storage=prefix+account.id+":"+project;
      view={workspace:ws,project,user:account.id,name:plan.key,items:plan.items.slice(0,200)};
      salt=bytes(16);key=await derive(pass,salt);snapshot=null;
      await persist();show();
    });
  };
  $("save").onclick=()=>perform(async()=>{await persist();show();});
  $("sync").onclick=()=>perform(async()=>{
    await persist();
    if(!navigator.onLine)throw Error("Saved locally. Reconnect before applying dates.");
    await reconcile();show();
    if(view.items.some(i=>i.conflict))throw Error("Resolve changed tickets first.");
    const batch=view.items.filter(i=>i.move).slice(0,100);
    if(!batch.length)return;
    if(!confirm("Apply these dates?\n"+batch.map(i=>view.name+"-"+i.issue_number+" → "+i.move).join("\n")))return;
    await api(planning(),batch.map(i=>({id:i.id,updated_at:i.updated_at,due_date:i.move+"T12:00:00Z"})));
    await reconcile();show();
  });
  $("lock").onclick=lock;
  $("forget").onclick=()=>{if(confirm("Remove the saved project and pending drafts from this device?")){localStorage.removeItem(storage);lock();}};
  function reconnect(){
    if(!view||!reconnectNeeded||busy||!navigator.onLine)return;
    perform(async()=>{
      await reconcile();
      reconnectNeeded=false;
      show();
    });
  }
  addEventListener("offline",()=>{reconnectNeeded=true;});
  addEventListener("online",reconnect);
  addEventListener("focus",reconnect);
  setInterval(reconnect,2000);
  addEventListener("storage",e=>{if(storage&&e.key===storage)lock();});
  addEventListener("pagehide",lock);
  $("submit").textContent=selected?"Save or unlock this project":"Unlock saved project";
  $("hint").textContent="Bookmark this address. For a new copy, use Portfolio → Offline while connected.";
})();
