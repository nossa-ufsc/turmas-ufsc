// Validação antes de gravar/enviar. Coleta quebrada nunca pode apagar o catálogo do app:
// a rota do Convex remove as turmas que não vieram, então um envio truncado seria destrutivo.

import type { ResultadoColeta } from './cagr';
import type { Catalogo, Turma } from './types';

export const chaveTurma = (t: Pick<Turma, 'subjectCode' | 'classGroup'>) =>
  `${t.subjectCode}-${t.classGroup}`;

export function validar(
  coleta: ResultadoColeta,
  turmas: Turma[],
  minimo: number,
  anterior: Catalogo | null
): string[] {
  const erros: string[] = [];
  const lidas = coleta.turmas.length + coleta.canceladas + coleta.invalidas.length;
  if (lidas !== coleta.total) {
    erros.push(`o CAGR declarou ${coleta.total} turmas e vieram ${lidas} linhas (coleta truncada?)`);
  }
  if (coleta.invalidas.length > Math.max(5, coleta.total * 0.01)) {
    erros.push(`${coleta.invalidas.length} linhas ilegíveis (formato mudou?): ${coleta.invalidas.slice(0, 5).join('; ')}`);
  }
  if (turmas.length < minimo) erros.push(`só ${turmas.length} turmas (mínimo ${minimo})`);
  const comHorario = turmas.filter((t) => t.schedule.length).length;
  if (turmas.length && comHorario / turmas.length < 0.5) {
    erros.push(`só ${comHorario} de ${turmas.length} turmas têm horário`);
  }
  // Semestre já coletado não encolhe de uma vez: turmas não somem aos milhares.
  if (anterior && turmas.length < anterior.turmas.length * 0.7) {
    erros.push(`caiu de ${anterior.turmas.length} para ${turmas.length} turmas (> 30%)`);
  }
  return erros;
}

/** Remove turmas repetidas (mesmo código + turma), mantendo a primeira. */
export function semDuplicatas(turmas: Turma[]): { turmas: Turma[]; duplicadas: string[] } {
  const vistas = new Set<string>();
  const duplicadas: string[] = [];
  const unicas = turmas.filter((t) => {
    const chave = chaveTurma(t);
    if (vistas.has(chave)) {
      duplicadas.push(chave);
      return false;
    }
    vistas.add(chave);
    return true;
  });
  return { turmas: unicas, duplicadas };
}

/** Diferença entre a coleta e o snapshot anterior: turmas a enviar e chaves que saíram. */
export function diferenca(atual: Turma[], anterior: Turma[]) {
  const antes = new Map(anterior.map((t) => [chaveTurma(t), JSON.stringify(t)]));
  const agora = new Set(atual.map(chaveTurma));
  const novas: Turma[] = [];
  const alteradas: Turma[] = [];
  for (const t of atual) {
    const a = antes.get(chaveTurma(t));
    if (a === undefined) novas.push(t);
    else if (a !== JSON.stringify(t)) alteradas.push(t);
  }
  const removidas = [...antes.keys()].filter((k) => !agora.has(k));
  return { novas, alteradas, removidas };
}

export function mudancas(atual: Turma[], anterior: Catalogo | null) {
  const d = diferenca(atual, anterior?.turmas ?? []);
  return { novas: d.novas.length, alteradas: d.alteradas.length, removidas: d.removidas.length };
}

/**
 * Impressão digital de um catálogo (turmas já ordenadas). O Convex guarda a do último envio
 * de cada semestre × campus; igual à da coleta, não há nada a enviar.
 */
export function hashTurmas(turmas: Turma[]): string {
  return new Bun.CryptoHasher('sha256').update(turmas.map((t) => JSON.stringify(t)).join('\n')).digest('hex');
}
