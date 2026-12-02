import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {writeFile} from "node:fs/promises";
import WebSocket from "ws";
const origin="http://localhost:5173",base=origin+"/api/v1";
async function account(){
  const credentials = {name:"Feature test",email:randomUUID()+"@example.test",password:randomUUID()};
  const res=await fetch(base+"/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(credentials)});
  assert.equal(res.status,201);
  const cookie=res.headers.get("set-cookie").split(";")[0];
  const call=(url,options={})=>fetch(base+url,{...options,headers:{Cookie:cookie,...options.headers}});
  const json=async(url,body,method="POST")=>{
    const res=await call(url,body===undefined?{}:{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    assert.ok(res.ok,url+" "+res.status);return res.json();
  };
  return {cookie,call,json,credentials};
}
const user=await account(), outsider=await account();
const ws=(await user.json("/workspaces"))[0].id;
const project=await user.json(`/workspaces/${ws}/projects`,{name:"Feature checks",project_key:"CHECK"});
const prefix=`/projects/${project.id}`;
const socket=new WebSocket(base.replace("http:","ws:")+prefix+"/live",{origin,headers:{Cookie:user.cookie}});
function message(){return new Promise((resolve,reject)=>{
  const cleanup=()=>{clearTimeout(t);socket.off("message",onMessage);socket.off("error",onError);};
  const t=setTimeout(()=>{cleanup();reject(Error("Board notification timed out"));},10000);
  const onMessage=data=>{
    const text=String(data);
    // Presence frames share the board socket; wait for board invalidations only.
    if(text.startsWith("{")){
      try{if(JSON.parse(text)?.type==="presence")return;}catch{/* treat as board payload */}
    }
    cleanup();
    resolve(text);
  };
  const onError=err=>{cleanup();reject(err);};
  socket.on("message",onMessage);socket.on("error",onError);
});}
try{
  assert.equal(await message(),"refresh");
  const update=message();
  const issue=await user.json(prefix+"/issues",{title:"Release issue",description:"**Release**",status_id:project.statuses[0].id});
  assert.equal(await update,"refresh");
  const hits=await user.json(`/workspaces/${ws}/search?q=${issue.identifier}`);assert.equal(hits[0].id,issue.id);
  const path=`/issues/${issue.id}/attachments`, form=new FormData();
  form.append("file",new Blob(["release notes"]),"release.txt");
  const uploaded=await user.call(path,{method:"POST",body:form});assert.equal(uploaded.status,201);
  const {id}=await uploaded.json();assert.equal((await user.json(path))[0].id,id);
  const file=await user.call(path+"/"+id);assert.equal(await file.text(),"release notes");assert.match(file.headers.get("content-disposition"),/^attachment/);
  assert.equal((await outsider.call(path+"/"+id)).status,404);
  if (process.env.RECOVERY_FIXTURE) {
    await writeFile(process.env.RECOVERY_FIXTURE, JSON.stringify({credentials:user.credentials, issue:issue.id, attachment:id}), {mode:0o600});
  }
  const days=await user.json(prefix+"/report");assert.equal(days.at(-1).backlog,1);
  const pilot=await user.json(`/workspaces/${ws}/projects`,{name:"Migration pilot",project_key:"PILOT"});
  const sync=`/workspaces/${ws}/sync/import`;
  const batch={target_project_id:pilot.id,project_name:"Migration pilot",project_key:"PILOT",
    issues:Array.from({length:600},(_,i)=>({external_id:"SRC-"+i,title:"Imported "+i,issue_type:"Task",priority:"Medium",status:"Todo",labels:["pilot-only"]}))};
  const first=await user.json(sync,batch);
  assert.equal(first.imported_count-first.updated_count,600);
  assert.equal((await user.json(sync,batch)).updated_count,600);
  const labels=id=>user.json(`/workspaces/${ws}/labels?project_id=${id}`);
  assert.ok((await labels(pilot.id)).some(l=>l.name==="pilot-only"));
  assert.ok(!(await labels(project.id)).some(l=>l.name==="pilot-only"));
  const gitSettings=`/workspaces/${ws}/projects/${pilot.id}/git-transitions`;
  const rules={opened:null,merged:pilot.statuses[0].id};
  assert.deepEqual(await user.json(gitSettings,rules,"PUT"),rules);
  assert.deepEqual(await user.json(gitSettings),rules);
  const {token}=await user.json(`/workspaces/${ws}/integrations/credential`,true);
  const merged=await user.call(`/workspaces/${ws}/integrations/git-webhook`,{
    method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
    body:JSON.stringify({action:"closed",pull_request:{title:"PILOT-1 and CHECK-1",merged:true}}),
  });
  assert.ok(merged.ok);
  assert.equal((await user.json("/issues/"+issue.id)).status_id,project.statuses.find(s=>s.category==="Done").id);
  const [imported]=await user.json(`/workspaces/${ws}/search?q=PILOT-1`);
  assert.equal((await user.json("/issues/"+imported.id)).status_id,rules.merged);
  await user.json(prefix);await user.json(`/workspaces/${ws}/configuration`);

  const assignee = (await user.json("/auth/me")).id;
  const todo = project.statuses.find(status => status.category === "Todo").id;
  const done = project.statuses.find(status => status.category === "Done").id;
  for (let index = 0; index < 21; index++) {
    await user.json(prefix + "/issues", {
      title: "Assigned deadline " + index, status_id: todo, assignee_id: assignee,
      due_date: "2026-02-03T00:00:00Z",
    });
  }
  const oldest = await user.json(prefix + "/issues", {
    title: "Oldest deadline added last", status_id: todo, due_date: "2026-02-01T00:00:00Z",
  });
  await user.json(prefix + "/issues", {
    title: "Completed deadline", status_id: done, assignee_id: assignee,
    due_date: "2026-01-01T00:00:00Z",
  });
  await user.json(prefix + "/issues", {
    title: "Due today", status_id: todo, assignee_id: assignee, due_date: "2026-02-04T00:00:00Z",
  });
  const deadlines = prefix + "/deadlines?today=2026-02-04";
  const all = await user.json(deadlines);
  assert.equal(all.overdue_count, 22);
  assert.equal(all.items.length, 20);
  assert.equal(all.items[0].id, oldest.id);
  const mine = await user.json(deadlines + "&only_mine=true");
  assert.equal(mine.overdue_count, 21);
  assert.equal(mine.items.length, 20);
  assert.ok(mine.items.every(item => item.title.startsWith("Assigned deadline")));
  assert.equal((await outsider.call(deadlines)).status, 404);
  const myWorkPath = `/workspaces/${ws}/my-work`;
  await user.json("/issues/" + imported.id, { assignee_id: assignee }, "PATCH");
  for (let index = 0; index < 8; index++) {
    await user.json(`/projects/${pilot.id}/issues`, {
      title: "Pilot assignment " + index, status_id: pilot.statuses[0].id, assignee_id: assignee,
    });
  }
  const firstPage = await user.json(myWorkPath);
  assert.equal(firstPage.items.length, 30);
  assert.equal(firstPage.next_offset, 30);
  const lastPage = await user.json(myWorkPath + "?offset=" + firstPage.next_offset);
  assert.equal(lastPage.items.length, 1);
  assert.equal(lastPage.next_offset, null);
  const assignments = [...firstPage.items, ...lastPage.items];
  assert.equal(new Set(assignments.map(item => item.id)).size, 31);
  assert.ok(assignments.some(item => item.id === imported.id && item.project_name === "Migration pilot"));
  assert.ok(assignments.every(item => item.title !== "Completed deadline"));
  assert.equal((await outsider.call(myWorkPath)).status, 403);
}finally{socket.close();}
