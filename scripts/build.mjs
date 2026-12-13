import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const inputs = {
  "/index.html":"text/html; charset=utf-8",
  "/offline.html":"text/html; charset=utf-8",
  "/style.css":"text/css; charset=utf-8",
  "/app.js":"application/javascript; charset=utf-8",
  "/markdown.js":"application/javascript; charset=utf-8",
  "/sw.js":"application/javascript; charset=utf-8",
  "/manifest.webmanifest":"application/manifest+json; charset=utf-8",
  "/icon-180.png":"image/png",
  "/icon-192.png":"image/png",
  "/icon-512.png":"image/png",
};

export async function readAssets() {
  const entries = await Promise.all(Object.entries(inputs).map(async([route,type])=>{
    const body = await readFile(new URL("../web"+route,import.meta.url));
    return [route,{type,body:type==="image/png"?new Uint8Array(body):body.toString("utf8")}];
  }));
  return Object.fromEntries(entries);
}

export async function build() {
  const target = new URL("../dist/",import.meta.url);
  await mkdir(target,{recursive:true});
  await cp(new URL("../src/",import.meta.url),new URL("src/",target),{recursive:true});
  const assets = await readAssets();
  const packed = Object.entries(assets).map(([path,{type,body}])=>{
    const value = typeof body==="string"?JSON.stringify(body)
      : "Uint8Array.from(atob("+JSON.stringify(Buffer.from(body).toString("base64"))+"),code=>code.charCodeAt(0))";
    return JSON.stringify(path)+":{type:"+JSON.stringify(type)+",body:"+value+"}";
  });
  await writeFile(new URL("assets.mjs",target),"export default Object.freeze({\n"+packed.join(",\n")+"\n});\n");
  await writeFile(new URL("worker.mjs",target),`import {createWorker} from "./src/worker.mjs";
import assets from "./assets.mjs";
export default createWorker(assets);
`);
  return Object.fromEntries(Object.entries(assets).map(([path,{body}])=>[path,Buffer.byteLength(body)]));
}

if (process.argv[1] && new URL("file:"+process.argv[1]).href===import.meta.url) {
  console.log(JSON.stringify(await build(),null,2));
}
