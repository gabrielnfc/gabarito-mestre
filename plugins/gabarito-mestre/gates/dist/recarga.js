/**
 * Decisão do reload do plugin (GM-36 T3, REQ-MIU-1, #165). Núcleo puro: sem I/O e sem relógio; quem chama lê o store, o processo e a hora.
 *
 * O mod pede `/reload-plugins` só quando a versão instalada é MAIOR que a carregada (SemVer 2.0, com pré-versão; o metadado de build não conta;
 * texto fora da forma nunca pede), no máximo 1 vez por versão instalada e por PROCESSO. A marca vive no `$.store` (a memória do mod não serve:
 * o Claude Code recria o módulo em todo reload quando o código dele tem o texto de importação dinâmica; medido no 2.1.358 em 2026-12-26).
 * A chave é `recarga:<ppid>@<início do processo>:<versão instalada>`: o início evita confundir um pid reaproveitado, e a versão separa uma atualização da outra.
 */

export const PREFIXO_MARCA = 'recarga:';
/** A marca com mais de 30 dias sai do store (só ao gravar uma marca nova). Sessão aberta há mais tempo pode pedir 1 reload a mais. */
export const VALIDADE_MARCA_MS = 30 * 24 * 60 * 60 * 1000;

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;
/** O início do processo como `ps -o lstart=` o devolve com `LC_ALL=C` e `TZ=UTC` (`Sat Dec 26 10:00:00 2026`). */
const INICIO_RE = /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d\d:\d\d:\d\d \d{4}$/;
const NUMERICO = /^\d+$/;

                                                                  

function lerSemver(v         )                {
  if (typeof v !== 'string') return null;
  const m = SEMVER.exec(v);
  if (m === null) return null;
  return { nucleo: [BigInt(m[1]          ), BigInt(m[2]          ), BigInt(m[3]          )], pre: m[4] === undefined ? [] : m[4].split('.') };
}

function compararPre(a          , b          )             {
  if (a.length === 0 || b.length === 0) return a.length === b.length ? 0 : a.length === 0 ? 1 : -1; // sem pré-versão é MAIOR que com pré-versão
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i]          , y = b[i]          ;
    const nx = NUMERICO.test(x), ny = NUMERICO.test(y);
    if (nx && ny) {
      const d = BigInt(x) - BigInt(y);
      if (d !== 0n) return d < 0n ? -1 : 1;
    } else if (nx !== ny) return nx ? -1 : 1; // identificador numérico é menor que o alfanumérico
    else if (x !== y) return x < y ? -1 : 1; // ordem ASCII
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1; // o conjunto menor, com o prefixo igual, é o menor
}

/** Ordem do SemVer 2.0 (o metadado de build não conta); `null` se qualquer um dos dois está fora da forma. */
export function compararVersoes(a         , b         )                    {
  const x = lerSemver(a), y = lerSemver(b);
  if (x === null || y === null) return null;
  for (let i = 0; i < 3; i++) {
    const p = x.nucleo[i]          , q = y.nucleo[i]          ;
    if (p !== q) return p < q ? -1 : 1;
  }
  return compararPre(x.pre, y.pre);
}

/** A instalada é estritamente maior que a carregada. Igual, mais velha ou fora da forma ⇒ `false`: nunca pede. */
export function versaoMaior(instalada         , carregada         )          {
  return compararVersoes(instalada, carregada) === 1;
}

/** O processo do Claude Code que abriu o node da ponte: o pid do pai e o início dele. */
                                                        

/** Forma do processo que a ponte devolve; qualquer outra coisa ⇒ `null` (sem processo não há marca). */
export function lerProcesso(v         )                  {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v                           ;
  if (typeof o.ppid !== 'number' || !Number.isSafeInteger(o.ppid) || o.ppid <= 0) return null;
  if (typeof o.inicio !== 'string' || !INICIO_RE.test(o.inicio)) return null;
  return { ppid: o.ppid, inicio: o.inicio };
}

/** `recarga:<ppid>@<início>:<versão instalada>`; sem processo legível ou com versão fora da forma ⇒ `null`. */
export function chaveDaMarca(processo         , instalada         )                {
  const p = lerProcesso(processo);
  if (p === null || lerSemver(instalada) === null) return null;
  return `${PREFIXO_MARCA}${p.ppid}@${p.inicio}:${instalada          }`;
}

/** O que fica no store: quando o reload foi pedido (ms) e se o aviso de sessão nova já foi dado. */
                                                        
                                                         

export const marcaNova = (agora        )        => ({ em: agora, sessaoNova: false });

/** `undefined` ⇒ `ausente`; o que não tem a forma da marca ⇒ `ilegivel` (corrompido nunca é ausente). */
export function estadoDaMarca(v         )              {
  if (v === undefined) return 'ausente';
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return 'ilegivel';
  const o = v                           ;
  if (typeof o.em !== 'number' || !Number.isFinite(o.em) || typeof o.sessaoNova !== 'boolean') return 'ilegivel';
  return { em: o.em, sessaoNova: o.sessaoNova };
}

                   
                    
                                           
                                                               
                                 

/**
 * O próximo passo do mod no fim de um turno. Instalada que não é maior que a carregada ⇒ nada (nem aviso).
 * Maior: sem processo legível, ou com a marca ilegível (store que nega ou corrompida) ⇒ avisar que pede `/reload-plugins`, sem recarregar;
 * marca ausente ⇒ recarregar; marca já gravada e a carregada ainda menor ⇒ 1 aviso de sessão nova (e o aviso é gravado na marca); depois, nada.
 */
export function proximoPasso(e                                                                                   )        {
  if (!versaoMaior(e.instalada, e.carregada)) return { acao: 'nada' };
  const chave = chaveDaMarca(e.processo, e.instalada);
  if (chave === null || e.marca === 'ilegivel') return { acao: 'avisar_sem_marca' };
  if (e.marca === 'ausente') return { acao: 'pedir_reload', chave };
  return e.marca.sessaoNova ? { acao: 'nada' } : { acao: 'avisar_sessao_nova', chave, marca: e.marca };
}

/** As chaves a apagar: só as com o prefixo `recarga:` e a marca com mais de 30 dias (exatamente 30 fica). Valor sem `em` legível não se apaga: não é nosso para julgar. */
export function marcasVelhas(entradas                                           , agora        )           {
  const fora           = [];
  for (const [chave, valor] of entradas) {
    if (typeof chave !== 'string' || !chave.startsWith(PREFIXO_MARCA)) continue;
    if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) continue;
    const em = (valor                           ).em;
    if (typeof em !== 'number' || !Number.isFinite(em)) continue;
    if (agora - em > VALIDADE_MARCA_MS) fora.push(chave);
  }
  return fora;
}
