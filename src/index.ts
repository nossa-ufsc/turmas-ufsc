// Coleta do catálogo de turmas da graduação (Cadastro de Turmas público do CAGR).
//
//   bun src/index.ts                       semestre corrente + próximo (se aberto), 5 campi:
//                                          coleta, valida, grava data/<semestre>/<campus>.json e envia ao Convex
//   bun src/index.ts joinville             só um campus
//   bun src/index.ts --semestre 20271      só um semestre
//   bun src/index.ts --skip-db             grava os snapshots, sem enviar
//   bun src/index.ts --dry-run             coleta e valida; não grava nem envia
//   bun src/index.ts --agenda              sai sem fazer nada fora dos dias de coleta (cron diário)
//
// Cada semestre × campus é independente: se um falhar na validação, os outros seguem e o
// processo termina com erro.

import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { CAMPI } from './campi';
import { coletarTurmas, FONTE_PUBLICA, semestresDisponiveis } from './lib/cagr';
import { enviarParaConvex } from './lib/convex';
import { diaDeColeta, semestresParaColetar } from './lib/semestres';
import { mudancas, semDuplicatas, validar } from './lib/validate';
import type { Catalogo } from './lib/types';

const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const SKIP_DB = DRY || args.includes('--skip-db');
const iSem = args.indexOf('--semestre');
const semestreForcado = iSem >= 0 ? Number(args[iSem + 1]) : null;
const escolhidos = args.filter((a, i) => !a.startsWith('--') && i !== iSem + 1);

const agora = new Date();
if (args.includes('--agenda') && !diaDeColeta(agora)) {
  console.log('Fora da janela de matrícula e não é segunda: nada a coletar hoje.');
  process.exit(0);
}
const disponiveis = await semestresDisponiveis();
const semestres = semestreForcado ? [semestreForcado] : semestresParaColetar(agora, disponiveis);
if (semestreForcado && !disponiveis.includes(semestreForcado)) {
  console.error(`✖ o CAGR não oferece o semestre ${semestreForcado}`);
  process.exit(1);
}
const campi = CAMPI.filter((c) => !escolhidos.length || escolhidos.includes(c.chave));
if (!campi.length) {
  console.error(`✖ campus desconhecido: ${escolhidos.join(', ')}`);
  process.exit(1);
}
console.log(`Semestres: ${semestres.join(', ')} · campi: ${campi.map((c) => c.chave).join(', ')}`);

let falhas = 0;
for (const semestre of semestres) {
  for (const campus of campi) {
    const rotulo = `[${semestre} ${campus.chave}]`;
    const arquivo = `data/${semestre}/${campus.chave}.json`;
    try {
      const anterior: Catalogo | null = existsSync(arquivo) ? await Bun.file(arquivo).json() : null;
      const coleta = await coletarTurmas(semestre, campus.cagr);
      const { turmas, duplicadas } = semDuplicatas(coleta.turmas);
      turmas.sort(
        (a, b) => a.subjectCode.localeCompare(b.subjectCode) || a.classGroup.localeCompare(b.classGroup)
      );
      const m = mudancas(turmas, anterior);
      console.log(
        `${rotulo} ${turmas.length} turmas (${coleta.paginas} páginas, ${coleta.canceladas} canceladas, ` +
          `${coleta.invalidas.length} ilegíveis, ${duplicadas.length} repetidas) · ` +
          `novas ${m.novas}, alteradas ${m.alteradas}, removidas ${m.removidas}`
      );
      if (coleta.invalidas.length) console.log(`${rotulo} ilegíveis: ${coleta.invalidas.slice(0, 10).join('; ')}`);

      const erros = validar(coleta, turmas, campus.minimo, anterior);
      if (erros.length) {
        console.error(`✖ ${rotulo} validação falhou; nada gravado:\n- ${erros.join('\n- ')}`);
        falhas++;
        continue;
      }
      const catalogo: Catalogo = {
        versao: 1,
        semester: semestre,
        campus: campus.chave,
        fonte: FONTE_PUBLICA,
        coletadoEm: agora.toISOString(),
        turmas,
      };
      if (DRY) continue;
      // Envia antes de gravar: snapshot no disco = catálogo que chegou ao Convex.
      if (!SKIP_DB) {
        const envio = await enviarParaConvex(catalogo, anterior?.turmas ?? null);
        if (envio === 'sem-config') {
          // Rodar sem --skip-db e sem destino é erro de configuração (ex.: env do VPS ilegível).
          console.error(`✖ ${rotulo} CONVEX_SITE_URL/INGEST_API_KEY ausentes; não enviado`);
          falhas++;
          continue;
        }
      }
      // Sem mudança, o arquivo fica como está (não vira commit só por causa do `coletadoEm`).
      if (anterior && !m.novas && !m.alteradas && !m.removidas) continue;
      await mkdir(`data/${semestre}`, { recursive: true });
      // Uma turma por linha: o diff do git mostra exatamente o que mudou.
      await Bun.write(
        arquivo,
        `{"versao":1,"semester":${semestre},"campus":${JSON.stringify(campus.chave)},` +
          `"fonte":${JSON.stringify(FONTE_PUBLICA)},"coletadoEm":${JSON.stringify(catalogo.coletadoEm)},"turmas":[\n` +
          turmas.map((t) => JSON.stringify(t)).join(',\n') +
          '\n]}\n'
      );
    } catch (e) {
      console.error(`✖ ${rotulo} ${(e as Error).message}`);
      falhas++;
    }
  }
}

if (falhas) {
  console.error(`✖ ${falhas} coleta(s) falharam`);
  process.exit(1);
}
