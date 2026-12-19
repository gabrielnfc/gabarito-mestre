import {execFileSync as x} from 'node:child_process';
const ls=a=>JSON.parse(x('claude',['agents','--json',...a],{encoding:'utf8'}));
for(const id of process.argv.slice(2)){const t=Date.now();x('claude',['stop',id]);const t1=Date.now();let n=0,some;
 do{some=!ls([]).some(s=>s.id===id);n++}while(!some&&n<40);
 const r=ls(['--all']).find(s=>s.id===id);console.log(id,'stop levou',t1-t,'ms; sumiu na leitura',n,'a',Date.now()-t1,'ms; some',some,'; em --all',r?Object.keys(r).join(',')+' state='+r.state:'NAO')}
