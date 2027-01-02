import {test,expect} from "@playwright/test";
import {createServer} from "node:http";
import {readFileSync} from "node:fs";
let server;
test.afterEach(()=>{server?.closeAllConnections();server?.close();});

test("offline dates survive navigation and reconnect without overwriting newer edits",async({page,context})=>{
 const project="11111111-1111-4111-8111-111111111111";
 const workspace="22222222-2222-4222-8222-222222222222";
 const user="33333333-3333-4333-8333-333333333333";
 let account=user;
 const url="/offline.html?workspace="+workspace+"&project="+project;
 const title="Isolated delivery example";
 const item={id:project,title,issue_number:1,updated_at:"2027-01-01T10:00:00Z",due_date:null};
 let writes=0, permitted=true;
 const files={"/offline.html":"text/html","/offline.js":"text/javascript","/offline-sw.js":"text/javascript","/kanbrix.svg":"image/svg+xml","/manifest.webmanifest":"application/manifest+json"};
 let disconnected=false;
 server=createServer(async(req,res)=>{
   if(disconnected){req.socket.destroy();return;}
   const path=req.url.split("?")[0];
   if(Object.hasOwn(files,path)){
     res.setHeader("Content-Type",files[path]+";charset=utf-8");
     return res.end(readFileSync(new URL("../public"+path,import.meta.url)));
   }
   res.setHeader("Content-Type","application/json");
   if(path==="/api/v1/auth/me")return res.end(JSON.stringify({id:account}));
   if(path!=="/api/v1/workspaces/"+workspace+"/planning"){res.statusCode=404;return res.end("{}");}
   if(req.method==="POST"){
    let data="";
    for await(const part of req)data+=part;
    const [move]=JSON.parse(data);
    if(move.updated_at!==item.updated_at){res.statusCode=409;return res.end("{}");}
    item.due_date=move.due_date;
    item.updated_at="2027-01-03T10:00:00Z";
    writes++;
    return res.end("1");
   }
   return res.end(JSON.stringify(permitted?[{project_id:project,key:"OPS",items:[item]}]:[]));
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const unlock=async()=>{
    await page.locator("#pass").fill("a unique local test passphrase");
    await page.locator("#submit").click();
    await expect(page.getByText("OPS-1 · "+title)).toBeVisible({timeout:15000});
 };
 await page.goto("http://127.0.0.1:"+server.address().port+url);
 await unlock();
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 disconnected=true;
 await context.setOffline(true);
 await page.locator('input[type=date]').fill("2027-02-01");
 await page.locator('textarea').fill("Personal release question");
 await page.getByRole("button",{name:"Save locally"}).click();
 await expect(page.locator("#status")).toContainText("1 pending");
 expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain(title);
 await page.reload();
 await page.locator("#pass").fill("wrong offline passphrase");
 await page.locator("#submit").click();
 await expect(page.locator("#status")).toContainText("Could not unlock");
 await expect(page.locator("#rows")).toBeEmpty();
 await unlock();
 await expect(page.locator("textarea")).toHaveValue("Personal release question");
 await expect(page.locator('input[type=date]')).toHaveValue("2027-02-01");
 item.updated_at="2027-01-02T10:00:00Z";item.due_date="2027-02-04T12:00:00Z";
 disconnected=false;
 await context.setOffline(false);
 await expect(page.getByText(/This ticket changed/)).toBeVisible();
 expect(writes).toBe(0);
 await page.getByText("Keep my proposed date").click();
 page.on("dialog",dialog=>dialog.accept());
 await page.locator("#sync").click();
 await expect(page.locator("#status")).toContainText("0 pending");
 expect(writes).toBe(1);
 account="44444444-4444-4444-8444-444444444444";
 await page.locator("#sync").click();
 await expect(page.locator("#status")).toContainText("active account differs");
 await expect(page.locator("#rows")).toBeEmpty();
 await unlock();
 await expect(page.locator("textarea")).toHaveValue("");
 page.removeAllListeners("dialog");
 page.once("dialog",dialog=>dialog.accept());
 await page.locator("#forget").click();
 await expect(page.locator("#editor")).toBeHidden();
 account=user;
 await unlock();
 await expect(page.locator("textarea")).toHaveValue("Personal release question");
 permitted=false;
 await page.locator("#sync").click();
 await expect(page.locator("#status")).toContainText("Removed the local copy");
 expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("kanbrix:offline:")))).toEqual([]);
});
