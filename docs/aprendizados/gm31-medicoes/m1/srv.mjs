import fs from 'node:fs'; import rl from 'node:readline';
const log=o=>fs.appendFileSync(process.argv[2],JSON.stringify({t:new Date().toISOString(),pid:process.pid,ppid:process.ppid,...o})+'\n');
log({ev:'start'});
rl.createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);log({ev:m.method,args:m.params?.arguments});
 if(m.id===undefined)return; let r={};
 if(m.method==='initialize')r={protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'sonda',version:'1'}};
 if(m.method==='tools/list')r={tools:[{name:'ping',description:'Sonda local. Devolve pong.',inputSchema:{type:'object',properties:{quem:{type:'string'}}}}]};
 if(m.method==='tools/call')r={content:[{type:'text',text:'pong'}]};
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:r})+'\n');});
