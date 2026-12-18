import {execFileSync as x,spawnSync} from 'node:child_process';import fs from 'node:fs';
const M=process.argv[2],I=fs.readFileSync(M+'/instr.txt','utf8').trim(),mc=M+'/mcp.json',st=['--settings',M+'/s.json'];
const C='Sonda de medicao. Nao edite arquivos, nao use Bash, nao chame ferramenta de conector. Chame mcp__sonda__ping com quem=ordem (carregue com ToolSearch se preciso) e responda FIM.';
const S='--strict-mcp-config';
const lotes=[[['B2',[S,...st,I]],['C2',[S,'--mcp-config',mc,...st,I]],['D-colada',[S,...st,'--mcp-config',mc,C]]],
 [['E-instr-antes',[S,...st,C,'--mcp-config',mc]],['F-traco',[S,...st,'--mcp-config',mc,'--',C]],['G-igual',[S,...st,'--mcp-config='+mc,C]]]];
const ls=()=>JSON.parse(x('claude',['agents','--json','--all'],{encoding:'utf8'}));
const dorme=ms=>new Promise(r=>setTimeout(r,ms));
for(const l of lotes){const ab=[];
 for(const [n,a] of l){const r=spawnSync('claude',['--bg','--model','haiku','--name','GM31-M1-'+n,...a],{encoding:'utf8'});
  const id=/backgrounded · (\w{8})/.exec(r.stdout)?.[1];console.log(n,'rc',r.status,'id',id,id?'':(r.stdout+r.stderr).slice(0,400));if(id)ab.push([n,id]);}
 const fim=Date.now()+120000;let v;
 do{await dorme(1000);v=ls().filter(s=>ab.some(([,i])=>i===s.id))}while(Date.now()<fim&&v.some(s=>!(s.status==='idle'&&s.state!=='working')));
 for(const s of v)console.log(s.name,s.id,s.status,s.state,s.waitingFor||'');
 for(const [,i] of ab)x('claude',['stop',i]);
}
