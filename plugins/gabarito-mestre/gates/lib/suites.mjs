/** Nome de recurso (banco, fila, arquivo de estado): a regra única do gate e de `loop.mjs recurso limpar`, lida por `lib/restauro.mjs`: começa por letra ou dígito, sem `..`, sem barra nem controle. Este arquivo não importa nada: o Stop o carrega. */
export const RECURSO_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

/** Devolve { suites, erros }: entrada sem `cmd` string não vazio é erro, não suíte ignorada. */
// Com --red, o resumo e o rc de partes diferentes de um comando composto se misturam: só comando simples.
const COMPOSTO = /[;&|`\n\r]|\$\(/;

export function normalizarSuites(lista, comRed = false) {
  if (!Array.isArray(lista)) return { suites: [], erros: ['suítes devem ser uma lista'] };
  const suites = [];
  const erros = [];
  lista.forEach((s, i) => {
    const o = typeof s === 'string' ? { cmd: s } : (s ?? {});
    const nome = o.nome ?? `suite-${i + 1}`;
    // GM-27 T11: `recursos` declara o que a suíte suja; `[]` é declaração (distinta de ausente, que a T13 usa), lista torta é erro e nunca vira "sem recurso"
    const recursosOk = o.recursos === undefined || (Array.isArray(o.recursos) && o.recursos.every((r) => typeof r === 'string' && RECURSO_RE.test(r)));
    if (typeof o.cmd !== 'string' || !o.cmd.trim()) erros.push(`suíte ${nome}: comando vazio ou ausente`);
    else if (comRed && COMPOSTO.test(o.cmd)) erros.push(`suíte ${nome}: com --red, a suíte precisa ser comando simples (sem &&, ||, ;, |, &, quebra de linha, $( ou crase): ${JSON.stringify(o.cmd.slice(0, 80))}`);
    else if (!recursosOk) erros.push(`suíte ${nome}: recursos deve ser uma lista de nomes na forma ${RECURSO_RE}`);
    else suites.push({ nome, cmd: o.cmd, cwd: o.cwd, semContagem: o.semContagem === true, serial: o.serial === true, ...(o.recursos === undefined ? {} : { recursos: o.recursos }) });
  });
  return { suites, erros };
}
