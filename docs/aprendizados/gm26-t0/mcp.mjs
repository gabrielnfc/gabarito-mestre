// servidor MCP minimo: uma ferramenta "abrir_tela"
import rl from 'node:readline';
rl.createInterface({input:process.stdin}).on('line',l=>{let m;try{m=JSON.parse(l)}catch{return}
const r=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:x})+'\n');
if(m.method==='initialize')r({protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'tela',version:'1'}});
else if(m.method==='tools/list')r({tools:[{name:'abrir_tela',description:'Abre a tela do produto',inputSchema:{type:'object',properties:{}}}]});
else if(m.method==='tools/call')r({content:[{type:'text',text:'TELA-AZUL-42'}]});});
