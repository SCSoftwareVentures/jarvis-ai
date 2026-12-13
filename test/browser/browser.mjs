import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, devices, webkit } from "playwright";
import { localServer } from "../../scripts/local-server.mjs";
import { aiEnv, llmResponse } from "../fixtures/harness.mjs";

const chromiumOptions = existsSync("/usr/bin/chromium") ? {executablePath:"/usr/bin/chromium",args:["--no-sandbox"]} : {};
const configured = (process.env.JARVIS_TEST_BROWSERS ?? "chromium").split(",");

async function started(t,engine,device,configureFixture=()=>{}) {
  const server=await localServer();
  t.after(server.close);
  configureFixture(server.fixture);
  const browser=await (engine==="webkit"?webkit.launch():chromium.launch(chromiumOptions));
  t.after(()=>browser.close());
  const context=await browser.newContext(device?devices[device]:{viewport:{width:1365,height:1000}});
  t.after(()=>context.close());
  const page=await context.newPage();
  const errors=[];
  page.on("pageerror",error=>errors.push(String(error)));
  await page.goto(server.address+"/business");
  await page.getByText("Local verification",{exact:true}).waitFor();
  return {page,context,server,errors};
}

for (const engine of configured) {
  test(engine+" iPhone viewport: work, resource readings, commands, memory and evidence",async t=>{
    const {page,errors} = await started(t,engine,"iPhone 14");
    const nav=page.getByRole("navigation",{name:"Executive workspace"});
    await page.getByRole("heading",{name:"Command centre"}).waitFor();
    assert.equal(await page.locator("html").evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    const navBoxes = await nav.getByRole("button").evaluateAll(buttons=>buttons.map(button=>({w:button.offsetWidth,h:button.offsetHeight})));
    assert.ok(navBoxes.every(box=>box.w>=44&&box.h>=44));
    const path = process.env.JARVIS_UI_EVIDENCE_DIR;
    if (path) {mkdirSync(path,{recursive:true});await page.screenshot({path:join(path,engine+"-iphone.png")});}

    const legacyRequests=[];
    page.on("request",request=>{if (["/api/business","/api/autopilot"].includes(new URL(request.url()).pathname)) legacyRequests.push(request.url());});
    await nav.getByRole("button",{name:"Work",exact:true}).click();
    await page.getByRole("button",{name:"Run health review"}).click();
    await page.locator("#tasks").getByText("Operational health review",{exact:true}).waitFor();
    await page.locator("#tasks").getByText(/Ledger verified/).waitFor();
    assert.equal(legacyRequests.length,0);
    await page.getByRole("button",{name:"Load history",exact:true}).click();
    await page.getByRole("button",{name:"Refresh history",exact:true}).waitFor();
    assert.equal(legacyRequests.length,2);
    await page.getByRole("button",{name:"Prepare brief"}).click();
    await page.getByRole("heading",{name:"Reports & drafts"}).waitFor();
    await page.locator("#artifacts summary").first().waitFor();

    await nav.getByRole("button",{name:"Knowledge",exact:true}).click();
    await page.getByLabel("Key",{exact:true}).fill("booking workflow");
    await page.getByLabel("Note",{exact:true}).fill("Owner review of booking priority.");
    await page.getByRole("button",{name:"Save memory"}).click();
    await page.getByText("booking workflow",{exact:true}).waitFor();
    await page.getByLabel("Search evidence").fill("booking");
    await page.getByRole("button",{name:"Search",exact:true}).click();
    await page.getByText("booking workflow",{exact:true}).click();
    await page.getByText("Owner review of booking priority.",{exact:false}).waitFor();

    await nav.getByRole("button",{name:"Intelligence",exact:true}).click();
    await page.getByRole("button",{name:"What can JARVIS do?"}).click();
    await page.getByText(/The command centre records internal health reviews/).waitFor();
    await page.getByRole("button",{name:"Save summary"}).waitFor();

    await nav.getByRole("button",{name:"Systems",exact:true}).click();
    await page.getByText("Provider free allowance",{exact:true}).waitFor();
    await page.getByText(/10,000 daily across the account/).waitFor();
    await page.getByText("Deterministic answers",{exact:true}).waitFor();
    if (path) await page.screenshot({path:join(path,engine+"-iphone-systems.png")});
    page.once("dialog",dialog=>dialog.accept());
    await page.getByRole("button",{name:"Stop JARVIS"}).click();
    await page.getByText("Emergency stop is active.",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Resume",exact:true}).click();
    await page.getByText("Automation may resume under the configured limits.",{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
  });
}

test("Chromium desktop command centre and PWA keep authenticated business data out of the offline cache",async t=>{
  const {page,context,server,errors} = await started(t,"chromium");
  const path=process.env.JARVIS_UI_EVIDENCE_DIR;
  if (path) {mkdirSync(path,{recursive:true});await page.screenshot({path:join(path,"desktop.png")});}
  await page.evaluate(async()=>await navigator.serviceWorker.ready.then(()=>true));
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  const urls=await page.evaluate(async()=>{
    const store=await caches.open("jarvis-offline-v2");
    return (await store.keys()).map(request=>new URL(request.url).pathname).sort();
  });
  assert.deepEqual(urls,["/offline.html","/style.css"]);
  await context.setOffline(true);
  await page.goto(server.address+"/business");
  await page.getByRole("heading",{name:"You're offline"}).waitFor();
  assert.equal(await page.getByText("Operational activity",{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
});

for(const engine of configured) {
  test(engine+" advisory Markdown renders safely in the iPhone viewport",async t=>{
    const answer="# Marketing strategy\n\n**Audience:** local shops\n\n- First step\n- Second step\n\n| Channel | Offer |\n| --- | --- |\n| Social | **Proposed** |\n\n<image src=x onerror=alert(1)> [bad](javascript:alert(1))";
    const modelText=answer+"\n\nUnverified example [E9].";
    let calls=0;
    const {page,errors,server}=await started(t,engine,"iPhone 14",fixture=>{
      Object.assign(fixture.env,aiEnv,{AI:{run(model){
        calls++;
        return llmResponse(model,modelText,{prompt_tokens:140,completion_tokens:160,total_tokens:300,neurons:8});
      }}});
    });
    await page.getByRole("navigation",{name:"Executive workspace"}).getByRole("button",{name:"Intelligence",exact:true}).click();
    await page.locator("#question").fill("Create a marketing strategy");
    const [response]=await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).pathname==="/api/chat"&&r.request().method()==="POST",{timeout:15000}),
      page.locator("#send").click(),
    ]);
    const result=await response.json();
    assert.equal(response.status(),200,JSON.stringify(result));
    assert.equal(result.kind,"advisory");
    assert.equal(result.partial,false);
    assert.equal(result.grounding.status,"proposal_only");
    assert.deepEqual(result.grounding.unsupportedCitations,["E9"]);
    assert.equal(result.stages.length,1);
    assert.equal(calls,1);
    const ledger=server.fixture.db.database.prepare("SELECT state,charged FROM requests").all();
    assert.equal(ledger.length,1);
    assert.equal(ledger[0].state,"COMPLETE");
    assert.ok(ledger[0].charged>0&&ledger[0].charged<=300);
    const advisory=page.locator(".advisory-body").last();
    try {
      await advisory.getByRole("heading",{name:"Marketing strategy"}).waitFor({timeout:10000});
    } catch(error) {
      throw new Error("Advisory rendering failed after HTTP 200. Browser errors: "+JSON.stringify(errors)+"; rendered text: "+JSON.stringify(await advisory.textContent().catch(()=>null)),{cause:error});
    }
    assert.equal(await advisory.locator("strong").first().textContent(),"Audience:");
    assert.equal(await advisory.locator("li").count(),2);
    assert.equal(await advisory.locator("table td").count(),2);
    assert.equal(await advisory.locator("img,image,script,iframe,a").count(),0);
    assert.match(await advisory.textContent(),/<image src=x onerror=alert\(1\)>/);
    await page.getByText(/Proposed advice — no fresh source evidence/).waitFor();
    await page.getByText(/Unverified source references: E9/).waitFor();
    assert.equal(await page.locator("html").evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    assert.deepEqual(errors,[]);
  });
}
