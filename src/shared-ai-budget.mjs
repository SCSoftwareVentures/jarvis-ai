// Same client contract in both candidate repositories. No inference or policy writes.
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const uuid=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);
export async function reserveSharedJarvis(db,requestId){
 if(!db||typeof db.prepare!=='function'||!uuid(requestId))throw Error('Shared AI budget unavailable');
 const bytes=new TextEncoder().encode('jarvis-stage-v1\n'+requestId);
 const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 if(!hex(id))throw Error('Invalid reservation identity');
 // The daily evidence row, permanent ID, workload limits and rollover are checked
 // in the same atomic statement, not against an eventually consistent read.
 const result=await db.prepare(`INSERT INTO ai_reservation(id,day,workload,neurons,evidence_sha)
 SELECT ?,day,'jarvis',300,evidence_sha FROM ai_day_policy
 WHERE day=date('now') AND enabled=1 AND free_plan=1`).bind(id).run();
 if(result?.success!==true||result.meta?.changes!==1)throw Error('Shared AI reservation denied');
}
