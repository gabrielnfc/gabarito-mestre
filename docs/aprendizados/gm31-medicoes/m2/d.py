# uso: d.py <nome> ; dona viva em --bg; copia por --resume no terminal (pty) e depois por --bg --resume
from lib import *
n=sys.argv[1]; NOME[0]=n
B=lambda q:f'Sonda de medicao ({q}). Rode no Bash exatamente: {M}/ver.sh bash\nDepois responda so FIM. Nao use outra ferramenta.'.replace('\n',' . ') if 0 else f'Sonda de medicao ({q}). Rode no Bash o comando entre aspas: "{M}/ver.sh bash". Depois responda so FIM. Nao use outra ferramenta.'
i,rc,out=abre(['--name','GM31-M2-'+n],B('dona')); grava(passo='aberta',id=i,rc=rc)
if not i: print(out); sys.exit(1)
viu=lambda k:[(l['onde'],l['ev'],l['src'],l['sid'],l['CLAUDE_PID'],l['M2_TESTE']) for l in linhas()[k:] if l.get('onde') in('hook','bash')]
bg=None
try:
    espera(lambda l:l.get('ev')=='Stop' and l['sid']==i,0,90); time.sleep(.5); s=eu(i); dona=s['pid']; S=s['sessionId']
    grava(passo='dona',pid=dona,status=s.get('status'),sessionId=S)
    def respondeu(rot):
        k=len(linhas()); p=Pty(['claude','attach',i]); time.sleep(4); p.envia(B(rot)); ok=espera(lambda l:l.get('ev')=='Stop' and l['CLAUDE_PID']==str(dona),k,60); p.fecha(f'tty-{n}-{rot}.txt')
        x=eu(i) or {}; grava(passo=rot,dona_respondeu=bool(ok),dona_viva=vivo(dona),pid_lista=x.get('pid'),viu=viu(k))
    # 1. terminal
    open(M+'/ids.txt','a').write('resume-pty-'+n+'\n'); k=len(linhas())
    p=Pty(['claude','--resume',S,'--model','haiku','--strict-mcp-config','--plugin-dir',M+'/mod','--settings',M+'/s2.json',B('copia-terminal')])
    ok=ate(lambda:any(l.get('ev')=='Stop' for l in linhas()[k:]) or p.saiu(),60); time.sleep(.5)
    st=next((l for l in linhas()[k:] if l.get('ev')=='SessionStart'),None); ls=[(x.get('id'),x.get('kind'),x.get('pid'),x.get('sessionId')) for x in lista() if x.get('sessionId')==S or x.get('pid')==p.pid or (st and x.get('sessionId')==st['sessionId'])]
    grava(passo='resume-terminal',fim=bool(ok),pid_do_cliente=p.pid,saiu=p.saiu(),rc=p.rc,dona_viva=vivo(dona),mesmo_sessionId=st and st['sessionId']==S,start=st and {x:st[x] for x in('src','sessionId','CLAUDE_PID','ancestral','M2_TESTE')},viu=viu(k),lista=ls)
    respondeu('dona-com-copia-no-terminal'); p.fecha(f'tty-{n}-resume.txt'); print('TTY:',p.texto()[-900:])
    # 2. --bg --resume
    k=len(linhas()); bg,rc,out=abre(['--resume',S],B('copia-bg')); ok=espera(lambda l:l.get('ev')=='Stop',k,60); time.sleep(.5)
    st=next((l for l in linhas()[k:] if l.get('ev')=='SessionStart'),None); x=eu(bg) if bg else None
    grava(passo='resume-bg',rc=rc,id=bg,aviso=out,fim=bool(ok),dona_viva=vivo(dona),pid_lista=x and x.get('pid'),sessionId_lista=x and x.get('sessionId'),mesmo_sessionId=st and st['sessionId']==S,start=st and {y:st[y] for y in('src','sessionId','CLAUDE_PID','M2_TESTE')},viu=viu(k))
    if bg and bg!=i: para(bg)
    respondeu('dona-depois-da-copia-bg')
finally:
    if bg and bg!=i and eu(bg): para(bg)
    para(i)
