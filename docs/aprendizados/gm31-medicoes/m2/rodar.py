# uso: rodar.py <nome> <espera_s entre stop e attach>... ; abre 1 sessao, mede A/B e faz 1 retomada por espera
import subprocess as sp, json, sys, os, re, time, pty, select, threading, glob, fcntl, termios, struct, signal
M=os.path.dirname(os.path.abspath(__file__)); W=M+'/w'; nome=sys.argv[1]; esperas=[float(x) for x in sys.argv[2:]]
def grava(**o):
    o={'t':round(time.time(),4),'onde':'roteiro','nome':nome,**o}; open(M+'/log.jsonl','a').write(json.dumps(o)+'\n'); print(json.dumps(o),flush=True)
def lista(*a): return json.loads(sp.run(['claude','agents','--json',*a],capture_output=True,text=True,cwd=W).stdout)
def eu(i,*a): return next((s for s in lista(*a) if s.get('id')==i),None)
def linhas(): return [json.loads(l) for l in open(M+'/log.jsonl')] if os.path.exists(M+'/log.jsonl') else []
def ate(f,prazo,p=.3):
    fim=time.time()+prazo
    while time.time()<fim:
        v=f()
        if v: return v
        time.sleep(p)
def vivo(p):
    try: os.kill(p,0); return True
    except ProcessLookupError: return False
r=sp.run(['claude','--bg','--model','haiku','--name','GM31-M2-'+nome,'--strict-mcp-config','--plugin-dir',M+'/mod','--settings',M+'/s.json',
  f'Sonda de medicao. Rode no Bash exatamente: {M}/ver.sh bash . Depois responda so FIM. Nao use outra ferramenta.'.replace(' . Depois','\nDepois')],capture_output=True,text=True,cwd=W)
m=re.search(r'backgrounded · (\w{8})',r.stdout)
if not m: print('SEM ID',r.returncode,(r.stdout+r.stderr)[:600]); sys.exit(1)
i=m[1]; open(M+'/ids.txt','a').write(i+'\n'); grava(passo='aberta',id=i)
try:
    sid=i
    ok=ate(lambda:any(l.get('ev')=='Stop' and l['sid']==sid for l in linhas()),90)
    s=eu(i); grava(passo='turno',fim=bool(ok),pid=s and s.get('pid'),status=s and s.get('status'),state=s and s.get('state'),espera=s and s.get('waitingFor'))
    ate(lambda:len(glob.glob(f'{M}/mod-{sid}-*.json'))>=2,10)
    if not ok: raise SystemExit('turno nao terminou')
    for n,esp in enumerate(esperas):
        velho=eu(i)['pid']; open(f'{M}/antigos/{velho}','w').close(); morte=[]
        def vigia():
            fim=time.time()+60
            while time.time()<fim:
                if not vivo(velho): morte.append(time.time()); return
                time.sleep(.003)
        th=threading.Thread(target=vigia); th.start()
        t0=time.time(); rs=sp.run(['claude','stop',i],capture_output=True,text=True); t1=time.time(); vs=vivo(velho)
        time.sleep(esp); n0=len(linhas()); ta=time.time()
        pid,fd=pty.fork()
        if pid==0: os.chdir(W); os.execvp('claude',['claude','attach',i])
        fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',40,140,0,0)); buf=b''; h=None; fim=time.time()+45; tl=0
        while time.time()<fim:
            if select.select([fd],[],[],.1)[0]:
                try: buf+=os.read(fd,65536)
                except OSError: break
            if not h and time.time()-tl>.3:
                tl=time.time(); h=next((l for l in linhas()[n0:] if l.get('ev')=='SessionStart' and l['sid']==sid),None)
                if h: fim=min(fim,time.time()+5)
        open(f'{M}/tty-{nome}-{n}.txt','wb').write(buf[-20000:]); s=eu(i)
        try: os.write(fd,b'\x1a')
        except OSError: pass
        def saiu():
            try: return os.waitpid(pid,os.WNOHANG)[0]!=0
            except ChildProcessError: return True
        det=bool(ate(saiu,4,.1))
        if not det: os.kill(pid,signal.SIGTERM); ate(saiu,4,.1)
        os.close(fd); th.join()
        grava(passo='retomada',n=n,espera=esp,velho=velho,novo=s and s.get('pid'),stop_rc=rs.returncode,stop_ms=round((t1-t0)*1e3),vivo_ao_stop_voltar=vs,
          morte_apos_stop_chamado_ms=morte and round((morte[0]-t0)*1e3),attach_apos_stop_ms=round((ta-t1)*1e3),
          hook_apos_attach_ms=h and round((h['t']-ta)*1e3),hook_menos_morte_ms=(h and morte) and round((h['t']-morte[0])*1e3) or None,hook=h and {k:h[k] for k in('src','CLAUDE_PID','M2_TESTE','antigos')},soltou_ctrl_z=det)
finally:
    sp.run(['claude','stop',i],capture_output=True); grava(passo='fim',id=i,ativa=bool(eu(i)),em_all=(eu(i,'--all') or {}).get('state'))
