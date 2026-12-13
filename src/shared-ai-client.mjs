// Capability-only client. No raw D1 binding, external network or retry.
// Manual mode is supported by older workerd dates; every non-204 (including 3xx) is denied.
export async function claimSharedJarvis(broker,id){
 if(typeof broker?.fetch!=='function'||typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(id))throw Error('Shared authority unavailable');
 const response=await broker.fetch(new Request('https://shared-neurons.invalid/reserve/jarvis',{method:'POST',headers:{'content-type':'text/plain'},body:id,redirect:'manual'}));
 if(response?.status!==204)throw Error('Shared authority denied');
}
