// Validação antes de gravar/enviar. Coleta quebrada nunca pode apagar o catálogo do app:
// a rota do Convex remove as turmas que não vieram, então um envio truncado seria destrutivo.

import type { ResultadoColeta } from './cagr';
import { LIMITES } from './parse';
import type { Catalogo, Turma } from './types';

export const chaveTurma = (t: Pick<Turma, 'subjectCode' | 'classGroup'>) =>
  `${t.subjectCode}-${t.classGroup}`;

function horarioValido(horaTexto: string, maxHour: number): boolean {
  const m = horaTexto.match(/^(\d{2}):(\d{2})$/);
  if (!m) return false;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour >= 0 && hour <= maxHour && minute >= 0 && minute <= 59;
}

export function validarTurma(t: Turma): string | null {
  if (!/^[A-Z]{3}\d{4}$/.test(t.subjectCode)) return 'subjectCode inválido';
  if (!t.classGroup || t.classGroup.length > LIMITES.classGroup) return 'classGroup inválido';
  if (!t.subjectName || t.subjectName.length > LIMITES.subjectName) return 'subjectName inválido';
  if (
    !Number.isFinite(t.weeklyClassCount) ||
    t.weeklyClassCount < LIMITES.weeklyClassCountMin ||
    t.weeklyClassCount > LIMITES.weeklyClassCountMax
  ) {
    return 'weeklyClassCount fora do intervalo';
  }
  if (t.professors.length > LIMITES.professors) return 'muitos professores';
  if (t.professors.some((p) => !p || p.length > LIMITES.professorName)) return 'professor inválido';
  if (t.schedule.length > LIMITES.schedule) return 'muitos horários';
  for (const aula of t.schedule) {
    if (!Number.isInteger(aula.weekDay) || aula.weekDay < 0 || aula.weekDay > 6) return 'weekDay inválido';
    if (!horarioValido(aula.startTime, 23)) return 'startTime inválido';
    if (!horarioValido(aula.endTime, 24)) return 'endTime inválido';
    if (aula.center.length > LIMITES.center) return 'center muito longo';
    if (aula.room.length > LIMITES.room) return 'room muito longa';
  }
  return null;
}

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
  const foraDosLimites: string[] = [];
  for (const t of turmas) {
    const motivo = validarTurma(t);
    if (motivo) foraDosLimites.push(`${chaveTurma(t)} (${motivo})`);
  }
  if (foraDosLimites.length) {
    erros.push(`${foraDosLimites.length} turmas fora dos limites esperados: ${foraDosLimites.slice(0, 5).join('; ')}`);
  }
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
