export function directIntent(question) {
  if (typeof question!=="string" || question.length>1000) return null;
  const q=question.normalize("NFKC").toLowerCase().trim().replace(/[\s?.!？。！]+$/u,"").replace(/\s+/gu," ").replace(/^please /,"").replace(/,? please$/,"");
  if (!q || q.length>160) return null;
  if (/^(?:(?:what can (?:jarvis|you) do)(?: automatically)?|what (?:are|is) (?:your|jarvis's|jarvis’) (?:capabilities|purpose)|what does jarvis do)$/.test(q)) return "capabilities";
  if (/^(?:(?:what (?:is|are)|show me|tell me|check|display) (?:the |your |my |jarvis(?:'s|’s)? )?(?:(?:ai |model |inference )(?:budget|allowance|capacity|usage|limits?|quota)|(?:daily |monthly )(?:ai |inference )(?:budget|allowance|usage|limit|quota))|(?:how much|how many) (?:ai |inference )?(?:capacity|budget|allowance|neurons)(?: (?:is|are|do i have|do you have))?(?: (?:left|remaining|available))|can (?:jarvis|you) (?:reason|use ai) right now)$/.test(q)) return "budget";
  if (/^(?:(?:what is|show me|check) (?:the )?(?:current |latest )?(?:barbersrewards(?: saas)? )?(?:ci|github actions) status|(?:what is|show me|check) (?:the )?(?:barbersrewards(?: saas)? )?rc7 ci status|did (?:barbersrewards saas )?rc7 pass ci)$/.test(q)) return /\brc7\b/.test(q)?"ci_rc7":"ci_current";
  if (/^(?:(?:what is|show me|tell me|check) (?:the )?barbersrewards saas (?:pricing|price)|how much (?:is|does) barbersrewards saas(?: cost)?)$/.test(q)) return "pricing";
  return null;
}
