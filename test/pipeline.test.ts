import { describe, expect, test } from 'bun:test';
import { parseHorario, parsePagina, parseSemestres } from '../src/lib/parse';
import { diaDeColeta, proximoSemestre, semestreCorrente, semestresParaColetar } from '../src/lib/semestres';
import { chaveTurma, diferenca, hashTurmas, semDuplicatas, validar } from '../src/lib/validate';
import { planoDeEnvio } from '../src/lib/convex';
import type { ResultadoColeta } from '../src/lib/cagr';
import type { Turma } from '../src/lib/types';

const fixture = (nome: string) => Bun.file(`${import.meta.dir}/fixtures/${nome}`).text();

describe('parseHorario', () => {
  test('expande o bloco em aulas de 50 min da grade da UFSC', () => {
    expect(parseHorario('2.1330-3 / CCS-J006')).toEqual([
      { weekDay: 1, startTime: '13:30', endTime: '14:20', center: 'CCS', room: 'J006' },
      { weekDay: 1, startTime: '14:20', endTime: '15:10', center: 'CCS', room: 'J006' },
      { weekDay: 1, startTime: '15:10', endTime: '16:00', center: 'CCS', room: 'J006' },
    ]);
  });

  test('pula o intervalo das 10:00 e o almoço como o CAGR', () => {
    const aulas = parseHorario('7.0910-3 / CTC-CTC107')!;
    expect(aulas.map((a) => a.startTime)).toEqual(['09:10', '10:10', '11:00']);
    expect(aulas[0].weekDay).toBe(6);
  });

  test('bloco que cruza o almoço segue a grade (11:00 → 13:30)', () => {
    expect(parseHorario('2.1100-2 / CTC-CTC107')!.map((a) => a.startTime)).toEqual([
      '11:00',
      '13:30',
    ]);
  });

  test('horário fora da grade segue de 50 em 50 min', () => {
    expect(parseHorario('3.0800-2 / AUX-ALOCAR')!.map((a) => [a.startTime, a.endTime])).toEqual([
      ['08:00', '08:50'],
      ['08:50', '09:40'],
    ]);
  });

  test('sala sem centro e formato desconhecido', () => {
    expect(parseHorario('4.1010-1 / ONLINE')![0]).toMatchObject({ center: '', room: 'ONLINE' });
    expect(parseHorario('segunda 10h')).toBeNull();
  });
});

describe('parsePagina', () => {
  test('primeira página: total, turmas e canceladas', async () => {
    const p = parsePagina(await fixture('florianopolis-20262-p1.html'));
    expect(p.total).toBe(5471);
    expect(p.pagina).toBe(1);
    expect(p.turmas.length + p.canceladas).toBe(50);
    expect(p.canceladas).toBe(2);
    expect(p.invalidas).toEqual([]);
    expect(p.turmas[0]).toMatchObject({
      subjectCode: 'ACL5134',
      classGroup: '08102A',
      subjectName: 'Atenção à Saúde IV',
      weeklyClassCount: 3,
      professors: ['Cleonice Maria Michelon', 'Izabel Galhardo Demarchi', 'Jussara Kasuko Palmeiro'],
    });
  });

  test('turma sem horário usa horas-aula / 18', async () => {
    const p = parsePagina(await fixture('florianopolis-20262-p1.html'));
    const semHorario = p.turmas.find((t) => t.classGroup === '08102Q')!;
    expect(semHorario.schedule).toEqual([]);
    expect(semHorario.weeklyClassCount).toBe(3);
  });

  test('última página (resposta do paginador)', async () => {
    const p = parsePagina(await fixture('florianopolis-20262-ultima.html'));
    expect(p.pagina).toBe(110);
    expect(p.turmas.length + p.canceladas).toBe(21);
  });

  test('semestres do select', async () => {
    const s = parseSemestres(await fixture('inicial.html'));
    expect(s).toContain(20271);
    expect(s).toContain(20262);
  });
});

describe('semestres', () => {
  test('corrente pela data de Brasília', () => {
    expect(semestreCorrente(new Date('2026-11-29T12:00:00Z'))).toBe(20262);
    expect(semestreCorrente(new Date('2027-01-15T12:00:00Z'))).toBe(20262);
    expect(semestreCorrente(new Date('2027-03-10T12:00:00Z'))).toBe(20271);
    // 31/07 21h em Brasília ainda é julho
    expect(semestreCorrente(new Date('2027-08-01T00:30:00Z'))).toBe(20271);
  });

  test('próximo só se o CAGR já oferece', () => {
    expect(proximoSemestre(20262)).toBe(20271);
    expect(proximoSemestre(20271)).toBe(20272);
    const agora = new Date('2026-11-29T12:00:00Z');
    expect(semestresParaColetar(agora, [20271, 20264, 20263, 20262])).toEqual([20262, 20271]);
    expect(semestresParaColetar(agora, [20262, 20261])).toEqual([20262]);
  });
});

describe('agenda', () => {
  test('todo dia na janela de matrícula, só às segundas fora dela', () => {
    expect(diaDeColeta(new Date('2027-03-03T15:00:00Z'))).toBe(true); // quarta, em março
    expect(diaDeColeta(new Date('2027-08-12T15:00:00Z'))).toBe(true); // quinta, em agosto
    expect(diaDeColeta(new Date('2026-11-25T15:00:00Z'))).toBe(false); // quarta, novembro
    expect(diaDeColeta(new Date('2026-11-30T15:00:00Z'))).toBe(true); // segunda
    // domingo 22h em Brasília já é segunda em UTC: vale o dia de Brasília
    expect(diaDeColeta(new Date('2026-11-30T01:00:00Z'))).toBe(false);
  });
});

describe('validação', () => {
  const turma = (i: number, comHorario = true): Turma => ({
    subjectCode: `INE${5400 + i}`,
    classGroup: '01208',
    subjectName: 'X',
    weeklyClassCount: 2,
    professors: [],
    schedule: comHorario
      ? [{ weekDay: 1, startTime: '08:20', endTime: '09:10', center: 'CTC', room: '1' }]
      : [],
  });
  const coleta = (turmas: Turma[], total = turmas.length): ResultadoColeta => ({
    total,
    turmas,
    canceladas: 0,
    invalidas: [],
    paginas: 1,
  });

  test('aceita coleta completa', () => {
    const ts = Array.from({ length: 20 }, (_, i) => turma(i));
    expect(validar(coleta(ts), ts, 10, null)).toEqual([]);
  });

  test('recusa coleta truncada, pequena ou que encolheu demais', () => {
    const ts = Array.from({ length: 20 }, (_, i) => turma(i));
    expect(validar(coleta(ts, 70), ts, 10, null)[0]).toContain('truncada');
    expect(validar(coleta(ts), ts, 50, null)[0]).toContain('mínimo');
    const anterior = { versao: 1, semester: 20262, campus: 'joinville', fonte: '', coletadoEm: '', turmas: Array.from({ length: 40 }, (_, i) => turma(i)) } as const;
    expect(validar(coleta(ts), ts, 10, { ...anterior, turmas: [...anterior.turmas] })[0]).toContain('30%');
  });

  test('recusa coleta com muitas linhas ilegíveis', () => {
    const ts = Array.from({ length: 20 }, (_, i) => turma(i));
    const ruim = { ...coleta(ts, 30), invalidas: Array.from({ length: 10 }, (_, i) => `X${i}`) };
    expect(validar(ruim, ts, 10, null).join(' ')).toContain('ilegíveis');
  });

  test('recusa catálogo quase sem horários', () => {
    const ts = Array.from({ length: 20 }, (_, i) => turma(i, i < 5));
    expect(validar(coleta(ts), ts, 10, null)[0]).toContain('horário');
  });

  test('remove repetidas', () => {
    const { turmas, duplicadas } = semDuplicatas([turma(1), turma(1), turma(2)]);
    expect(turmas).toHaveLength(2);
    expect(duplicadas).toEqual(['INE5401-01208']);
  });
});

describe('envio ao Convex', () => {
  const turma = (subjectCode: string, classGroup: string, professors: string[] = []): Turma => ({
    subjectCode,
    classGroup,
    subjectName: 'Disciplina',
    weeklyClassCount: 4,
    professors,
    schedule: [],
  });

  test('diferenca separa novas, alteradas e removidas', () => {
    const antes = [turma('INE5402', '01208A'), turma('INE5403', '01208A'), turma('INE5404', '01208A')];
    const agora = [turma('INE5402', '01208A'), turma('INE5403', '01208A', ['Ana']), turma('INE5405', '01208A')];
    const d = diferenca(agora, antes);
    expect(d.novas.map(chaveTurma)).toEqual(['INE5405-01208A']);
    expect(d.alteradas.map(chaveTurma)).toEqual(['INE5403-01208A']);
    expect(d.removidas).toEqual(['INE5404-01208A']);
  });

  test('hash muda com qualquer campo e é estável para o mesmo catálogo', () => {
    const a = [turma('INE5402', '01208A', ['Ana'])];
    expect(hashTurmas(a)).toBe(hashTurmas([turma('INE5402', '01208A', ['Ana'])]));
    expect(hashTurmas(a)).not.toBe(hashTurmas([turma('INE5402', '01208A', ['Bia'])]));
  });

  test('planoDeEnvio', () => {
    expect(planoDeEnvio('x', 'x', 'w', 0)).toBe('pular');
    expect(planoDeEnvio('w', 'x', 'w', 3)).toBe('diferenca');
    expect(planoDeEnvio('w', 'x', 'w', 51)).toBe('completo');
    expect(planoDeEnvio(null, 'x', 'w', 0)).toBe('completo');
    expect(planoDeEnvio('z', 'x', 'w', 0)).toBe('completo');
    expect(planoDeEnvio(null, 'x', null, 0)).toBe('completo');
  });
});
