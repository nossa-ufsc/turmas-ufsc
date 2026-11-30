// Quais semestres coletar: o corrente e o seguinte, se o CAGR já os oferece.
// Só semestres regulares (YYYY1 / YYYY2); os especiais (YYYY3, YYYY4) são cursos de verão.

/**
 * Semestre corrente pela data (fuso de Brasília): agosto–dezembro é o .2, fevereiro–julho o .1,
 * janeiro ainda conta como o .2 do ano anterior (provas e recuperação).
 */
export function semestreCorrente(agora: Date): number {
  const [ano, mes] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' })
    .format(agora)
    .split('-')
    .map(Number);
  if (mes >= 8) return ano * 10 + 2;
  if (mes >= 2) return ano * 10 + 1;
  return (ano - 1) * 10 + 2;
}

export function proximoSemestre(semestre: number): number {
  const ano = Math.floor(semestre / 10);
  return semestre % 10 === 1 ? ano * 10 + 2 : (ano + 1) * 10 + 1;
}

export function semestresParaColetar(agora: Date, disponiveis: number[]): number[] {
  const atual = semestreCorrente(agora);
  return [atual, proximoSemestre(atual)].filter((s) => disponiveis.includes(s));
}

/**
 * Dia de coleta para o cron diário (`--agenda`): todo dia na janela de matrícula e ajustes
 * (≈ 2 semanas antes até 3 semanas depois do início das aulas: 15/02–31/03 e 15/07–05/09)
 * e só às segundas no resto do ano.
 */
export function diaDeColeta(agora: Date): boolean {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  }).formatToParts(agora);
  const valor = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? '';
  const mmdd = Number(valor('month')) * 100 + Number(valor('day'));
  const janela = (mmdd >= 215 && mmdd <= 331) || (mmdd >= 715 && mmdd <= 905);
  return janela || valor('weekday') === 'Mon';
}
