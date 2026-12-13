export function responseProfile(mode, question, specialist) {
  const text=question.trim();
  if(mode==="Quick"||/\b(?:brief(?:ly)?|concise|short|one sentence|tl;dr)\b/i.test(text))
    return {tier:"compact",small:640,large:1152,format:"Aim for 120–220 words. Give the essential answer first."};
  if(/\b(?:comprehensive|detailed|in.depth|thorough|full strategy|step.by.step|complete plan|roadmap|deep analysis|extensive)\b/i.test(text)
    ||/\b(?:create|develop|prepare|design|build|draft|write)\b[\s\S]{0,100}\b(?:strategy|campaign|plan|proposal)\b/i.test(text))
    return {tier:"extended",small:3200,large:2800,format:"Aim for 500–850 words, subject to the output budget. Prioritise a complete, actionable answer. Use concise sections; omit lower-priority detail rather than ending mid-sentence."};
  if(specialist==="Independent review"||/\b(?:compare|analyse|analyze|evaluate|explain|assess|recommend)\b/i.test(text))
    return {tier:"standard",small:1400,large:1800,format:"Aim for 250–450 words. Finish the recommendation and evidence limitations before optional detail."};
  return {tier:"compact",small:640,large:1152,format:"Aim for 120–220 words. Finish the answer within the budget."};
}

export function mayEscalate(profile,mode,selectedCount,workflowId,result,initialSmall) {
  return initialSmall&&result.partial===true&&result.state==="REJECTED"&&result.reason==="truncated"
    &&profile.tier!=="extended"&&selectedCount===1&&mode!=="Quick"&&!workflowId;
}

export function unsupportedCitations(text,allowed) {
  if(typeof text!=="string")return [];
  const known=new Set(allowed),found=new Set();
  for(const m of text.matchAll(/\[(E[0-9]{1,8})\]/g))if(!known.has(m[1]))found.add(m[1]);
  return [...found].slice(0,32);
}

export function groundingSummary(evidence,included,citations) {
  const used=evidence.filter(entry=>included.has(entry.id));
  const freshSources=used.filter(entry=>entry.stale===false&&typeof entry.url==="string"&&entry.url.startsWith("https://")&&entry.kind!=="owner_preference").length;
  return {status:freshSources?"source_assisted":"proposal_only",freshSources,
    staleSources:used.filter(entry=>entry.stale===true).length,ownerNotes:used.filter(entry=>entry.kind==="owner_preference").length,
    unsupportedCitations:[...citations].slice(0,32)};
}
