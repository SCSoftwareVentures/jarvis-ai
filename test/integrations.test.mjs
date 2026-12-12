import test from "node:test";
import assert from "node:assert/strict";
import { analyticsMetrics, stripeMetrics, createReaders, providerConfigured } from "../src/integrations.mjs";
import { integrationView } from "../src/workflows.mjs";
import { harness } from "./fixtures/harness.mjs";

const stripeItem = amount => ({quantity:1,discounts:[],price:{
  currency:"aud",billing_scheme:"per_unit",unit_amount:amount,
  recurring:{usage_type:"licensed",interval:"month",interval_count:1},
}});
const paid = {id:"sub_1",customer:"cus_1",status:"active",livemode:true,discounts:[],
  latest_invoice:{status:"paid",amount_paid:1999,currency:"aud"},
  items:{has_more:false,data:[stripeItem(1999)]}};
const stripePage = (...data) => ({object:"list",has_more:false,data});
const analytics = {schemaVersion:1,currency:"AUD",windowStart:"2026-01-01",windowEnd:"2026-01-31",startingPaid:20,
  churned:2,trialsEligible:10,trialsConverted:5,newPaid:5,revenueCents:20000,priorRevenueCents:10000,
  operatingCostCents:9000,acquisitionCostCents:10000,variableCostCents:5000};

test("Stripe totals use pricing rows linked to paid invoices and separate trials and unsupported prices",()=>{
  const trial={id:"sub_2",customer:"cus_2",status:"trialing",livemode:true};
  assert.deepEqual(stripeMetrics(stripePage(paid,trial),true),{
    coverage:"complete",currency:"AUD",mrrCents:1999,arrCents:23988,paying:1,trials:1,
  });
  assert.equal(stripeMetrics({...stripePage(paid),has_more:true}).mrrCents,null);
  assert.equal(stripeMetrics(stripePage({...paid,discounts:["discount"]})).coverage,"unsupported_pricing");
  assert.throws(()=>stripeMetrics(stripePage(paid,paid)),{code:"subscription_payload_unverified"});
  assert.throws(()=>stripeMetrics(stripePage(paid),false),{code:"subscription_payload_unverified"});
});

test("aggregate financial calculations validate denominators and distinguish a lifetime value estimate",()=>{
  const stats=analyticsMetrics(analytics);
  assert.equal(stats.trialConversion,0.5);
  assert.equal(stats.churn,0.1);
  assert.equal(stats.contributionMargin,0.75);
  assert.equal(stats.cacCents,2000);
  assert.equal(stats.estimatedLtvCents,7500);
  assert.equal(stats.growth,1);
  assert.equal(analyticsMetrics({...analytics,priorRevenueCents:0}).growth,null);
  assert.throws(()=>analyticsMetrics({...analytics,churned:25}),{code:"aggregate_payload_unverified"});
});

test("Cloudflare, Gmail, Search Console, Stripe and SaaS fetch narrowly scoped aggregate reads",async t=>{
  const env={JARVIS_READS:"enabled",CLOUDFLARE_READ_TOKEN:"synthetic-fixture",CLOUDFLARE_ACCOUNT_ID:"a".repeat(32),
    CLOUDFLARE_WORKER_NAME:"fixture-worker",GMAIL_READ_ACCESS_TOKEN:"synthetic-fixture",GMAIL_READ_LABEL_ID:"Label_X",
    SEARCH_CONSOLE_READ_ACCESS_TOKEN:"synthetic-fixture",SEARCH_CONSOLE_PROPERTY:"sc-domain:example.test",
    STRIPE_READ_TOKEN:"rk_live_synthetic",BARBERSREWARDS_ANALYTICS_READ_TOKEN:"synthetic-fixture",
    BARBERSREWARDS_ANALYTICS_ORIGIN:"https://example.test"};
  const h=await harness({env});t.after(h.close);
  const seen=[];
  const readers=createReaders(h.env,async(url,options)=>{
    const u=new URL(url);
    assert.equal(options.method,"GET");
    assert.equal(options.redirect,"manual");
    seen.push(u.hostname);
    if (u.hostname==="api.cloudflare.com") return Response.json({success:true,result:{deployments:[
      {versions:[{version_id:"1451c577-17bb-4092-a1e5-64a2083cb4af",percentage:100}]},
    ]}});
    if (u.hostname==="gmail.googleapis.com") {
      assert.ok(u.pathname.endsWith("/labels/Label_X"));
      return Response.json({id:"Label_X",messagesTotal:5,messagesUnread:2,message:"Should not be returned"});
    }
    if (u.hostname==="searchconsole.googleapis.com") return Response.json({siteUrl:env.SEARCH_CONSOLE_PROPERTY,permissionLevel:"siteOwner"});
    if (u.hostname==="api.stripe.com") return Response.json(stripePage(paid));
    if (u.hostname==="example.test") return Response.json({...analytics,tenantName:"Should not be returned"});
    assert.fail("Unrecognised adapter host");
  });
  assert.equal((await readers.provider("cloudflare")).value.versions[0].percentage,100);
  assert.deepEqual((await readers.provider("gmail")).value,{total:5,unread:2});
  assert.equal((await readers.provider("searchConsole")).value.access,"siteOwner");
  assert.equal((await readers.provider("stripe")).value.mrrCents,1999);
  assert.equal((await readers.provider("analytics")).value.tenantName,undefined);
  assert.equal(seen.length,5);
  await assert.rejects(readers.provider("unknown"),{code:"operation_not_allowed"});
});

test("providers do not follow redirects, and expired credentials and disconnected states are explicit",async t=>{
  let calls=0;
  const h=await harness({env:{JARVIS_READS:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture"},transport:async()=>{
    calls++;
    return new Response(null,{status:401});
  }});t.after(h.close);
  assert.equal((await h.request("/api/sync",{})).status,409);
  const overview=await (await h.request("/api/overview")).json();
  assert.equal(overview.integrations.find(row=>row.provider==="github").status,"reauthorisation_needed");
  assert.equal(overview.integrations.find(row=>row.provider==="stripe").status,"disconnected");
  assert.equal(overview.integrations.find(row=>row.provider==="market").status,"unverified");
  assert.equal(calls,1);
  const readers=createReaders(h.env,async()=>new Response(null,{status:301,headers:{Location:"https://example.test/"}}));
  await assert.rejects(readers.githubRef("main"),{code:"unexpected_http_status"});
  assert.throws(()=>readers.market("arbitrary"),{code:"source_not_allowed"});
  assert.equal(providerConfigured({...h.env,STRIPE_READ_TOKEN:"sk_live_fixture"},"stripe"),false);
  assert.equal(integrationView(h.env,[{status:"verified",provider:"github",checked:1}],1000000)[0].status,"stale");
});
