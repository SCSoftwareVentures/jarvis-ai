import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { harness, origin } from "../test/fixtures/harness.mjs";

export async function localServer({host = "127.0.0.1",port = 0,previewOrigin, database = {}} = {}) {
  const fixture = await harness({database});
  let address;
  const server = createServer(async(incoming,outgoing)=>{
    try {
      const requestUrl = new URL(incoming.url,origin);
      if (requestUrl.origin!==origin) {outgoing.writeHead(400).end();return;}
      const headers = new Headers(incoming.headers);
      if ([address,previewOrigin].includes(headers.get("origin"))) headers.set("origin",origin);
      if (headers.get("sec-fetch-site")==="same-origin" && headers.get("origin")===origin) headers.set("sec-fetch-site","same-origin");
      const hasBody = !["GET","HEAD"].includes(incoming.method);
      const request = new Request(requestUrl,{method:incoming.method,headers,
        ...(hasBody ? {body:Readable.toWeb(incoming),duplex:"half"} : {})});
      const ctx = {access:{aud:fixture.env.JARVIS_ACCESS_AUDIENCE,getIdentity:async()=>({email:fixture.env.JARVIS_OWNER_EMAIL})},waitUntil:()=>{}};
      const result = await fixture.worker.fetch(request,fixture.env,ctx);
      outgoing.writeHead(result.status,Object.fromEntries(result.headers));
      outgoing.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      outgoing.writeHead(503,{"Content-Type":"application/json"}).end('{"code":"local_fixture_unavailable"}');
    }
  });
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(port,host,resolve);
  });
  address = "http://"+(host==="0.0.0.0"?"127.0.0.1":host)+":"+server.address().port;
  const close = async()=>{ await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));fixture.close(); };
  return {address,close,fixture};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const {address} = await localServer({
    host:process.env.JARVIS_PREVIEW_HOST??"127.0.0.1",
    port:Number(process.env.JARVIS_PREVIEW_PORT??3000),
    previewOrigin:process.env.JARVIS_PREVIEW_ORIGIN,
    database:{path:process.env.JARVIS_LOCAL_DB??":memory:"},
  });
  console.log("Isolated local verification server with no provider connections: "+address);
}
