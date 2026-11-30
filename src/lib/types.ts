// Contrato com o app (nossa-ufsc/convex/courseCatalog.ts). Um item por turma ofertada.

export type CampusChave = 'florianopolis' | 'joinville' | 'blumenau' | 'ararangua' | 'curitibanos';

/** Uma aula de 50 min, no mesmo formato que o app grava a partir da grade do CAGR. */
export interface Aula {
  /** 0 = domingo … 6 = sábado (o CAGR usa 2 = segunda … 7 = sábado). */
  weekDay: number;
  startTime: string; // "13:30"
  endTime: string; // "14:20"
  center: string; // "CCS"
  room: string; // "J006"
}

export interface Turma {
  subjectCode: string; // "INE5402"
  classGroup: string; // "02208A"
  subjectName: string;
  /** Aulas por semana (número de linhas em `schedule`, ou horas-aula / 18 se não houver horário). */
  weeklyClassCount: number;
  professors: string[];
  schedule: Aula[];
}

export interface Catalogo {
  versao: 1;
  semester: number; // 20262
  campus: CampusChave;
  fonte: string;
  coletadoEm: string;
  turmas: Turma[];
}
