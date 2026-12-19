# uso: ce.py <nome> <ocioso|ocupado> [sem-iso]   C + E: editar antes, stop, attach, Bash + editar depois
from lib import *
n,modo=sys.argv[1:3]; NOME[0]=n; sett='s2-sem-iso.json' if 'sem-iso' in sys.argv else 's2.json'
T=lambda q:f'Sonda de medicao. 1) Rode no Bash exatamente: {M}/ver.sh bash  2) Com a ferramenta Write, crie {W}/{q}-{n}.txt com o texto ok. Se for recusada, nao tente de outro jeito. 3) Responda FIM. Nao use outra ferramenta.'
i,rc,out=abre(['--name','GM31-M2-'+n],T('antes'),sett); grava(passo='aberta',id=i,rc=rc,sett=sett)
if not i: print(out); sys.exit(1)
ev=lambda e,s='':(lambda l:l.get('ev')==e and l['sid']==i and (not s or l['src']==s))
try:
    ok=espera(ev('Stop'),0,120); time.sleep(.5); s=eu(i)
    grava(passo='antes',fim=bool(ok),pid=s.get('pid'),status=s.get('status'),cwd_w=s.get('cwd')==W,editou=os.path.exists(f'{W}/antes-{n}.txt'),espera=s.get('waitingFor'))
    if 'sem-iso' in sys.argv: raise SystemExit
    if modo=='ocupado':
        k=len(linhas()); p=Pty(['claude','attach',i]); time.sleep(4); p.envia(f'Rode no Bash exatamente: {M}/ver.sh bash lento'); b=espera(lambda l:l.get('onde')=='bash',k,40); p.fecha(f'tty-{n}-ocupar.txt'); grava(passo='bash longo no ar',ok=bool(b))
    velho=eu(i)['pid']; open(f'{M}/antigos/{velho}','w').close(); morte=[]
    def vigia():
        fim=time.time()+60
        while time.time()<fim:
            if not vivo(velho): morte.append(time.time()); return
            time.sleep(.003)
    th=threading.Thread(target=vigia); th.start(); k=len(linhas())
    t0=time.time(); sp.run(['claude','stop',i],capture_output=True); t1=time.time(); vs=vivo(velho)
    p=Pty(['claude','attach',i]); h=espera(ev('SessionStart'),k,45); th.join(); time.sleep(3); novo=eu(i)
    grava(passo='retomada',modo=modo,velho=velho,novo=novo and novo.get('pid'),stop_ms=round((t1-t0)*1e3),vivo_ao_stop_voltar=vs,morte_ms=morte and round((morte[0]-t0)*1e3),hook_ms=h and round((h['t']-t0)*1e3),hook_menos_morte_ms=h and morte and round((h['t']-morte[0])*1e3),hook=h and {x:h[x] for x in('src','CLAUDE_PID','M2_TESTE','antigos')})
    k=len(linhas()); p.envia(T('depois')); ok=espera(ev('Stop'),k,90); time.sleep(.5); s=eu(i) or {}
    ls=[l for l in linhas()[k:] if l.get('onde') in('hook','bash')]
    grava(passo='depois',fim=bool(ok),pid=s.get('pid'),cwd_w=s.get('cwd')==W,editou=os.path.exists(f'{W}/depois-{n}.txt'),viu=[(l['onde'],l['ev'],l['src'],l['CLAUDE_PID'],l['M2_TESTE']) for l in ls])
    p.fecha(f'tty-{n}.txt')
finally: para(i)
