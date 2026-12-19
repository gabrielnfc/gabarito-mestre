import subprocess as sp, json, sys, os, re, time, pty, select, glob, fcntl, termios, struct, signal, threading
M=os.path.dirname(os.path.abspath(__file__)); W=M+'/w'; L=M+'/log.jsonl'
NOME=['?']
def grava(**o):
    o={'t':round(time.time(),4),'onde':'roteiro','nome':NOME[0],**o}; open(L,'a').write(json.dumps(o,ensure_ascii=False)+'\n'); print(json.dumps(o,ensure_ascii=False),flush=True)
def lista(*a): return json.loads(sp.run(['claude','agents','--json',*a],capture_output=True,text=True,cwd=W).stdout)
def eu(i,*a): return next((s for s in lista(*a) if s.get('id')==i),None)
def linhas(): return [json.loads(l) for l in open(L)]
def ate(f,prazo,p=.2):
    fim=time.time()+prazo
    while time.time()<fim:
        v=f()
        if v: return v
        time.sleep(p)
def vivo(p):
    try: os.kill(p,0); return True
    except ProcessLookupError: return False
def abre(args,instr,sett='s2.json'):
    n=sum(1 for _ in open(M+'/ids.txt'))
    if n>=10: raise SystemExit('teto de 10')
    r=sp.run(['claude','--bg','--model','haiku',*args,'--strict-mcp-config','--plugin-dir',M+'/mod','--settings',f'{M}/{sett}',instr],capture_output=True,text=True,cwd=W)
    m=re.search(r'backgrounded · (\w{8})',r.stdout); out=re.sub(r'\x1b\[[0-9;?]*\w','',r.stdout+r.stderr)[:500]
    if m: open(M+'/ids.txt','a').write(m[1]+'\n')
    return (m and m[1]),r.returncode,out
def espera(f,n0,prazo): return ate(lambda:next((l for l in linhas()[n0:] if f(l)),None),prazo)
class Pty:
    def __init__(s,argv):
        s.pid,s.fd=pty.fork()
        if s.pid==0: os.chdir(W); os.execvp(argv[0],argv)
        fcntl.ioctl(s.fd,termios.TIOCSWINSZ,struct.pack('HHHH',45,150,0,0)); s.buf=b''; s.rc=None; s.on=True
        s.th=threading.Thread(target=s.le,daemon=True); s.th.start()
    def le(s):
        while s.on:
            try:
                if select.select([s.fd],[],[],.1)[0]:
                    d=os.read(s.fd,65536)
                    if not d: break
                    s.buf+=d
            except OSError: break
    def envia(s,t): os.write(s.fd,t.encode()); time.sleep(.7); os.write(s.fd,b'\r')
    def texto(s): 
        t=re.sub(rb'\x1b\[\d*C',b' ',s.buf); t=re.sub(rb'\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b\[[0-9;?<>=]*[a-zA-Z]|\x1b.',b'\n',t).decode('utf8','replace'); return re.sub(r'\s*\n\s*','\n',t)
    def saiu(s):
        try:
            q,st=os.waitpid(s.pid,os.WNOHANG)
            if q: s.rc=os.waitstatus_to_exitcode(st)
            return q!=0
        except ChildProcessError: return True
    def fecha(s,arq):
        open(f'{M}/{arq}','w').write(s.texto()[-30000:]); ja=s.saiu()
        if not ja:
            os.kill(s.pid,signal.SIGTERM)
            if not ate(s.saiu,6,.1): os.kill(s.pid,signal.SIGKILL); ate(s.saiu,3,.1)
        s.on=False; s.th.join(); os.close(s.fd)
def para(i):
    sp.run(['claude','stop',i],capture_output=True); grava(passo='fim',id=i,ativa=bool(eu(i)),em_all=(eu(i,'--all') or {}).get('state'))
