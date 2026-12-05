// Parser puro das respostas do Cadastro de Turmas (cagr.sistemas.ufsc.br/modules/comunidade/cadastroTurmas).
// A tabela `formBusca:dataTable` tem 50 turmas por página, com as colunas:
//   # | Ementa | Currículo | Disciplina | Turma | Nome (+ [flags] e *cursos) | Horas-aula | Vagas… | Horários | Professor

import * as cheerio from 'cheerio';
import type { Aula, Turma } from './types';

export const LIMITES = {
  classGroup: 32,
  subjectName: 300,
  center: 32,
  room: 64,
  professorName: 150,
  professors: 100,
  schedule: 100,
  quantidadeMin: 1,
  quantidadeMax: 12,
  horasAulaMin: 0,
  horasAulaMax: 2000,
  weeklyClassCountMin: 0,
  weeklyClassCountMax: 2000,
} as const;

// Início das aulas de 50 min da UFSC → término (igual ao TIME_MAPPING do app).
const SLOTS = [
  '07:30',
  '08:20',
  '09:10',
  '10:10',
  '11:00',
  '13:30',
  '14:20',
  '15:10',
  '16:20',
  '17:10',
  '18:30',
  '19:20',
  '20:20',
  '21:10',
];

const addMinutes = (time: string, minutes: number) => {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/**
 * "2.1330-3 / CCS-J006" → 3 aulas na segunda a partir das 13:30, no CCS, sala J006.
 * Fora da grade padrão (ex.: 08:00), as aulas seguem de 50 em 50 min.
 */
export function parseHorario(texto: string): Aula[] | null {
  const m = texto.trim().match(/^([2-7])\.(\d{2})(\d{2})-(\d{1,2})\s*(?:\/\s*(.*))?$/);
  if (!m) return null;
  const weekDay = Number(m[1]) - 1;
  const hour = Number(m[2]);
  const minute = Number(m[3]);
  const quantidade = Number(m[4]);
  if (
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    quantidade < LIMITES.quantidadeMin ||
    quantidade > LIMITES.quantidadeMax
  ) {
    return null;
  }
  const inicio = `${m[2]}:${m[3]}`;
  const local = (m[5] ?? '').trim();
  const traco = local.indexOf('-');
  const center = traco > 0 ? local.slice(0, traco).trim() : '';
  const room = traco > 0 ? local.slice(traco + 1).trim() : local;
  if (center.length > LIMITES.center || room.length > LIMITES.room) {
    return null;
  }

  const primeiro = SLOTS.indexOf(inicio);
  const aulas: Aula[] = [];
  let atual = inicio;
  for (let i = 0; i < quantidade; i++) {
    const startTime = primeiro >= 0 ? SLOTS[primeiro + i] ?? atual : atual;
    const endTime = addMinutes(startTime, 50);
    aulas.push({ weekDay, startTime, endTime, center, room });
    atual = endTime;
  }
  return aulas;
}

/** Partes de uma célula separadas por <br>, já sem tags e espaços. */
function linhas($: cheerio.CheerioAPI, celula: cheerio.Cheerio<any>): string[] {
  const html = celula.html() ?? '';
  return html
    .split(/<br\s*\/?>/i)
    .map((parte) => cheerio.load(`<div>${parte}</div>`)('div').text().replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

export interface Pagina {
  /** Total declarado pelo CAGR ("5471 resultados foram encontrados"), ou null sem resultados. */
  total: number | null;
  /** Página ativa no paginador (1 quando não há paginador). */
  pagina: number;
  turmas: Turma[];
  canceladas: number;
  /** Linhas que não deu para entender (vão para o log e derrubam a validação se forem muitas). */
  invalidas: string[];
}

export function parsePagina(html: string): Pagina {
  const $ = cheerio.load(html);
  const totalTexto = $('body').text().match(/(\d+)\s+resultados?\s+foram\s+encontrados/);
  const total = totalTexto ? Number(totalTexto[1]) : null;
  const ativa = $('#formBusca\\:dataScroller1_table .rich-datascr-act').first().text().trim();
  const pagina = ativa ? Number(ativa) : 1;

  const turmas: Turma[] = [];
  const invalidas: string[] = [];
  let canceladas = 0;

  $('[id="formBusca:dataTable"] > tbody > tr').each((_, tr) => {
    const tds = $(tr).children('td');
    if (tds.length < 14) return;
    const texto = (i: number) => tds.eq(i).text().replace(/\s+/g, ' ').trim();
    const subjectCode = texto(3).toUpperCase();
    const classGroup = texto(4).toUpperCase();
    const [nome = '', ...extras] = linhas($, tds.eq(5));
    const flags = extras.filter((e) => e.startsWith('['));
    if (flags.some((f) => /cancelad/i.test(f))) {
      canceladas++;
      return;
    }
    const horasAulaTexto = texto(6);
    const horasAula = horasAulaTexto === '' ? 0 : Number(horasAulaTexto);
    const horasAulaValida =
      Number.isFinite(horasAula) &&
      horasAula >= LIMITES.horasAulaMin &&
      horasAula <= LIMITES.horasAulaMax;

    const schedule: Aula[] = [];
    let horarioRuim = false;
    for (const h of linhas($, tds.eq(12))) {
      const aulas = parseHorario(h);
      if (aulas) schedule.push(...aulas);
      else horarioRuim = true;
    }
    // O CAGR não mantém a ordem dos professores entre coletas; ordenar evita falsas mudanças.
    const professors = [...new Set(linhas($, tds.eq(13)))].sort((x, y) => x.localeCompare(y, 'pt-BR'));
    const weeklyClassCount = schedule.length || Math.round(horasAula / 18);
    const camposValidos =
      /^[A-Z]{3}\d{4}$/.test(subjectCode) &&
      classGroup.length > 0 &&
      classGroup.length <= LIMITES.classGroup &&
      nome.length > 0 &&
      nome.length <= LIMITES.subjectName &&
      horasAulaValida &&
      Number.isFinite(weeklyClassCount) &&
      weeklyClassCount >= LIMITES.weeklyClassCountMin &&
      weeklyClassCount <= LIMITES.weeklyClassCountMax &&
      !horarioRuim &&
      schedule.length <= LIMITES.schedule &&
      professors.length <= LIMITES.professors &&
      professors.every((p) => p.length > 0 && p.length <= LIMITES.professorName);

    if (!camposValidos) {
      invalidas.push(`${subjectCode}-${classGroup}: ${texto(12) || '(sem horário)'}`);
      return;
    }
    schedule.sort(
      (a, b) =>
        a.weekDay - b.weekDay ||
        a.startTime.localeCompare(b.startTime) ||
        a.center.localeCompare(b.center) ||
        a.room.localeCompare(b.room)
    );
    turmas.push({
      subjectCode,
      classGroup,
      subjectName: nome,
      weeklyClassCount,
      professors,
      schedule,
    });
  });

  return { total, pagina, turmas, canceladas, invalidas };
}

/** Opções do select de semestre da página inicial (ex.: [20271, 20264, 20263, 20262, …]). */
export function parseSemestres(html: string): number[] {
  const $ = cheerio.load(html);
  return $('[id="formBusca:selectSemestre"] option')
    .map((_, o) => Number($(o).attr('value')))
    .get()
    .filter((n) => Number.isInteger(n) && n > 0);
}
