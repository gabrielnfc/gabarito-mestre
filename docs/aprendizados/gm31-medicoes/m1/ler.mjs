import fs from 'node:fs';
const d=process.argv[2], ids=process.argv.slice(3);
for (const f of ['ativas','todas']) {
  const l=JSON.parse(fs.readFileSync(`${d}/${f}.json`,'utf8'));
  console.log(f,'total',l.length,'das procuradas',l.filter(s=>ids.includes(s.id)).length);
  for (const s of l.filter(s=>ids.includes(s.id))) console.log(JSON.stringify({id:s.id,campos:Object.keys(s),kind:s.kind,status:s.status,state:s.state,pid:s.pid,startedAt:s.startedAt&&new Date(s.startedAt).toISOString()}));
}
