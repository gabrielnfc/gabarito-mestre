// so prefixos e contagens; nada de conteudo de conector
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
const P=path.join(os.homedir(),'.claude/projects');
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):[path.join(d,e.name)]);
for(const id of process.argv.slice(2)){
 for(const d of fs.readdirSync(P).filter(x=>x.includes('gm31-m1'))) for(const f of walk(path.join(P,d)).filter(f=>f.includes(id)&&f.endsWith('.jsonl'))){
  const ls=fs.readFileSync(f,'utf8').trim().split('\n').map(x=>JSON.parse(x)); const at={},pre={},calls=[];let txt='',user='';
  for(const l of ls){ if(l.type==='attachment'){const t=l.attachment.type;at[t]=(at[t]||0)+1;
    for(const n of [...(l.attachment.addedNames||[]),...(l.attachment.names||[])]){const m=/^mcp__(.+?)__/.exec(n);const k=m?m[1]:'(nativa)';pre[k]=(pre[k]||0)+1}
    if(/mcp/.test(t))at[t+':'+(l.attachment.addedNames||[]).join('|')]=1;}
   const c=l.message?.content; if(l.type==='user'&&!user)user=typeof c==='string'?c:(c||[]).map(b=>b.text||'').join('');
   if(l.type==='assistant')for(const b of c||[]){if(b.type==='tool_use')calls.push(b.name);if(b.type==='text')txt=b.text}}
  console.log('##',path.relative(P,f).slice(-70));console.log(JSON.stringify({user:user.slice(0,50),prefixos:pre,anexos:at,calls}));console.log('texto:',txt.slice(0,700));
 }}
