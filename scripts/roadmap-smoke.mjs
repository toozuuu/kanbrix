// Run only with scripts/roadmap-fixture.sql in the isolated two-server test network.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";

const [token, leftWs, leftIssue, rightWs, rightIssue] = (await process.stdin.toArray()).join("").trim().split(/\s+/);
for (const value of [token,leftWs,leftIssue,rightWs,rightIssue]) assert.match(value, /^[0-9a-f-]{36}$/);

function endpoint(port, path, session=token) {
  return async (data, expected = 200, method = data ? "POST" : "GET", suffix = "") => {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/${path}${suffix}`, {
      headers: {authorization:`Bearer ${session}`, "content-type":"application/json"},
      method,body:data ? JSON.stringify(data) : undefined,signal:AbortSignal.timeout(10000)
    });
    const body = await res.json();
    assert.equal(res.status,expected,`${path}${suffix}: ${res.status} ${body.error?.message ?? ""}`);
    return body;
  };
}
const ticket=n=>`20000000-0000-4000-8000-00000000000${n}`;
const org=n=>`10000000-0000-4000-8000-00000000000${n}`;
const matches=endpoint(8080,`issues/${ticket(1)}/matches`);
const candidates=await matches();
assert.deepEqual(candidates.map(m=>m.id).sort(),[ticket(2),ticket(3)]);
assert.ok(!JSON.stringify(candidates).includes("Client-specific"));
await matches({candidate_id:ticket(2),decision:"grouped"});
await matches({candidate_id:ticket(3),decision:"dismissed"});
const linked=await matches();
assert.equal(linked.length,1);
assert.equal(linked[0].grouped,true);
await matches({candidate_id:ticket(3),decision:"undo_dismissed"});
assert.equal((await matches()).length,2);
console.log("PASS incident grouping with two older positives and 511 negatives, persistent dismissal and undo");
for(const n of [1,2,3]){
  const report=endpoint(8080,`issues/${ticket(n)}/installations`);
  const data={organization_id:org(n),operation_id:crypto.randomUUID(),product:"Export",release_line:"stable",
    environment:"production",installed:n===1?"2":"1",fixed_version:"2",source:"manual",published:true,
    outcome:n===1?"verified fixed":"fix available",observed_at:new Date(Date.now()-(n===3?31:0)*86400000).toISOString()};
  await report({...data,organization_id:org(n%3+1)},409);
  const first=await report(data);
  assert.equal(await report(data),first);
  assert.equal((await report()).length,1);
}
for(const n of [1,2,3]){
  for(const other of [1,2,3]){
    const read=endpoint(8080,`portal/rollout/requests/${ticket(other)}`,`${token}-client-${n}`);
    const view=await read(null,n===other?200:404,"GET");
    if(n===other){
      assert.equal(view.installation_updates.length,1);
      const serialized=JSON.stringify(view);
      assert.ok(serialized.includes(`Client-specific message ${n}`));
      for(const client of [1,2,3])if(client!==n)assert.ok(!serialized.includes(`Client-specific message ${client}`));
      assert.equal(view.installation_updates[0].status,["verified fixed","fix available","unknown"][n-1]);
    }
  }
}
console.log("PASS three customer portals, verified, waiting and stale reports, replay and cross-organization denial");
const left=endpoint(8080,`issues/${leftIssue}/exchange`);
const right=endpoint(8081,`issues/${rightIssue}/exchange`);
const a=await left({action:"create"}), b=await right({action:"create"});
const channel=async (get,id)=>(await get()).find(c=>c.id===id);
await left({action:"pair",channel:a,peer:(await channel(right,b)).public_key});
await right({action:"pair",channel:b,peer:(await channel(left,a)).public_key});
async function packet(from,id,recipient,kind,text,sequence){
  await from({action:"send",channel:id,kind,text,sequence});
  const outgoing=(await channel(from,id)).messages.filter(m=>!m.incoming);
  const {payload,signature}=outgoing.at(-1);
  assert.equal(JSON.parse(payload).text,text);
  assert.ok(!payload.includes("Private engineering note")&&!payload.includes("fixture-secret"));
  return {action:"accept",channel:recipient,payload,signature};
}
const escalation=await packet(left,a,b,"escalation","Validate staging",1);
const status=await packet(left,a,b,"status","Under review",2);
await right(status,422);
await right(escalation);
await right(escalation);
await right(status);
assert.equal((await channel(right,b)).messages.length,2);
const reply=await packet(right,b,a,"reply","Staging verified",1);
await left(reply);
assert.equal((await channel(left,a)).messages.length,3);
await right({action:"revoke",channel:b});
await right(status,409);
console.log("PASS two API instances, signed escalation, ordering, replay, reply, status and revocation");

const ai=endpoint(8080,`workspaces/${leftWs}/ai-bot`);
const settings={enabled:true,provider:"ollama",bot_name:"Fixture",bot_handle:"fixture",model:"local-stub",
  api_base_url:"http://127.0.0.1:11434/v1",auto_reply_mentions:false};
await ai({...settings,provider:"openai"},403,"PUT");
await ai(settings,200,"PUT");
const prompts=[];
const model=createServer(async(req,res)=>{
  assert.equal(req.url,"/v1/chat/completions");
  assert.equal(req.headers.authorization,undefined);
  const body=JSON.parse((await req.toArray()).join(""));
  const prompt=body.messages.at(-1).content;
  assert.ok(!prompt.includes("fixture-secret")&&!prompt.includes("Private engineering note"));
  prompts.push(prompt);
  res.setHeader("Content-Type","application/json");
  res.end(prompts.length===7?"{}":JSON.stringify({choices:[{message:{content:"Draft from local fixture"}}]}));
});
model.listen(11434,"127.0.0.1");
await once(model,"listening");
const assist=(action,code)=>ai({action,post_comment:false},code,"POST",`/issues/${leftIssue}/assist`);
try {
  for(const name of ["developer","qa","support","pm","docs","devops"]){
    await ai({action:name,post_comment:true},422,"POST",`/issues/${leftIssue}/assist`);
    const result=await assist(name,200);
    assert.equal(result.sources.ticket,"REL-1");
    assert.deepEqual(result.sources.comments,[]);
    assert.match(prompts.at(-1),/missing evidence/);
    assert.equal(result.content,"Draft from local fixture");
    assert.equal(result.comment_id,null);
  }
  assert.equal(new Set(prompts).size,6);
  await assist("qa",500);
} finally {
  model.closeAllConnections();
  model.close();
  await once(model,"close");
}
await assist("docs",422);
await assist("developer",403);
assert.equal(prompts.length,7);
console.log("PASS six specialist prompts, local-only enforcement, redaction, invalid response, model outage and daily limit");
