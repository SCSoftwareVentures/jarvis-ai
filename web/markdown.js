export function renderMarkdown(value,doc=document) {
  const root=doc.createDocumentFragment(),text=String(value??"");
  const lines=text.slice(0,16000).replace(/\r\n?/g,"\n").split("\n");
  const make=(tag,content)=>{const n=doc.createElement(tag);if(content!==undefined)n.textContent=content;return n;};
  function inline(node,source) {
    const pattern=/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_)/g;
    let cursor=0;
    for(const m of source.matchAll(pattern)){
      node.append(doc.createTextNode(source.slice(cursor,m.index)));
      const token=m[0],strong=token.startsWith("**")||token.startsWith("__"),code=token.startsWith("`");
      node.append(make(code?"code":strong?"strong":"em",token.slice(strong?2:1,strong?-2:-1)));
      cursor=m.index+token.length;
    }
    node.append(doc.createTextNode(source.slice(cursor)));
  }
  function cells(line) {
    const s=line.trim();if(!s.includes("|"))return null;
    const out=[];let value="",code=false;
    for(let i=0;i<s.length;i++){
      const ch=s[i];
      if(ch==="\\"&&s[i+1]==="|"){value+="|";i++;continue;}
      if(ch==="`")code=!code;
      if(ch==="|"&&!code){out.push(value.trim());value="";}else value+=ch;
    }
    out.push(value.trim());
    if(s.startsWith("|"))out.shift();
    if(s.endsWith("|")&&!s.endsWith("\\|"))out.pop();
    return out.length>=2&&out.length<=12?out:null;
  }
  const separator=(row,n)=>row?.length===n&&row.every(cell=>/^:?-{3,}:?$/.test(cell));
  const heading=/^ {0,3}(#{1,6})\s+(.+)$/,list=/^ {0,3}(?:([-+*])|(\d{1,3})[.)])\s+(.+)$/;
  let paragraph=[];
  function flush(){if(!paragraph.length)return;const p=make("p");inline(p,paragraph.join("\n"));root.append(p);paragraph=[];}
  for(let i=0;i<lines.length;){
    const line=lines[i];
    if(!line.trim()){flush();i++;continue;}
    const fence=/^ {0,3}(`{3,}|~{3,})[a-zA-Z0-9_+-]*\s*$/.exec(line);
    if(fence){
      flush();const body=[],marker=fence[1];
      const closes=new RegExp("^ {0,3}"+marker[0]+"{"+marker.length+",}\\s*$");
      i++;while(i<lines.length&&!closes.test(lines[i]))body.push(lines[i++]);
      if(i<lines.length)i++;
      const pre=make("pre");pre.append(make("code",body.join("\n")));root.append(pre);continue;
    }
    const header=cells(line);
    if(header&&separator(cells(lines[i+1]??""),header.length)){
      flush();
      const wrapper=make("div");wrapper.className="advisory-table";wrapper.tabIndex=0;
      wrapper.setAttribute("role","region");wrapper.setAttribute("aria-label","Response table");
      const table=make("table"),thead=make("thead"),tbody=make("tbody"),hr=make("tr");
      for(const cell of header){const th=make("th");th.setAttribute("scope","col");inline(th,cell);hr.append(th);}
      thead.append(hr);table.append(thead,tbody);wrapper.append(table);root.append(wrapper);i+=2;
      for(let rowCount=0;i<lines.length&&rowCount<100;rowCount++){
        const row=cells(lines[i]);if(!row||row.length!==header.length)break;
        const tr=make("tr");for(const cell of row){const td=make("td");inline(td,cell);tr.append(td);}
        tbody.append(tr);i++;
      }
      continue;
    }
    const h=heading.exec(line);
    if(h){flush();const node=make("h"+Math.min(6,3+h[1].length));inline(node,h[2].replace(/\s+#+\s*$/,""));root.append(node);i++;continue;}
    const item=list.exec(line);
    if(item){
      flush();const ordered=Boolean(item[2]),node=make(ordered?"ol":"ul");
      if(ordered)node.start=Number(item[2]);
      while(i<lines.length){
        const next=list.exec(lines[i]);if(!next||Boolean(next[2])!==ordered)break;
        const li=make("li");inline(li,next[3]);node.append(li);i++;
      }
      root.append(node);continue;
    }
    if(/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)){flush();root.append(make("hr"));i++;continue;}
    paragraph.push(line);i++;
  }
  flush();if(text.length>16000)root.append(make("p","[Display limit reached]"));
  return root;
}
