// Envio para o app: POST {CONVEX_SITE_URL}/ingest/course-catalog com Bearer INGEST_API_KEY
// (no Convex a rota usa INGEST_CATALOG_KEY; ver nossa-ufsc/convex/http.ts).
// CONVEX_SITE_URL aceita vários deployments separados por vírgula (dev e prod).
//
// Cada deployment guarda o hash do último envio de cada semestre × campus (`status`). Por
// deployment, o envio é um de três:
//   - pular: o hash do Convex já é o da coleta (o normal; custa a leitura de 1 documento);
//   - diferença: o hash do Convex é o do snapshot anterior do git, então basta mandar as
//     turmas novas/alteradas (`upsert`) e as chaves que saíram (`commit`);
//   - completo: qualquer outro caso (deployment novo ou resetado, envio que parou no meio,
//     formato mudou no servidor, muitas remoções): todas as turmas em lotes (`upsert`) e um
//     `finalize` com a lista completa de chaves, que apaga o resto.
// O `begin` marca o hash como `pending:<syncId>` antes de escrever: um envio interrompido no
// meio sempre leva a um envio completo na próxima vez, e só o dono do `syncId` grava (dois
// envios simultâneos não se misturam). Se um lote falhar, nada é apagado.

import { lerTextoComLimite } from './http';
import { chaveTurma, diferenca, hashTurmas } from './validate';
import type { Catalogo, Turma } from './types';

const LOTE = 400;
/** Acima disso, o envio é completo (o finalize tem a trava contra apagar o catálogo). */
const MAX_REMOVIDAS_DIFERENCA = 50;
export const MAX_RESPONSE_BYTES = 1 * 1024 * 1024;

export function convexSiteUrls(): string[] {
  return (process.env.CONVEX_SITE_URL ?? '')
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean)
    .map((raw) => {
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        throw new Error(`CONVEX_SITE_URL inválida: ${raw}`);
      }
      if (parsed.protocol !== 'https:') {
        throw new Error(`CONVEX_SITE_URL deve usar HTTPS: ${raw}`);
      }
      return raw.replace(/\/+$/, '');
    });
}

const TENTATIVAS = 3;

/** POST com retry em rede/5xx (upsert e finalize são idempotentes). 4xx falha na hora. */
async function postar(base: string, chave: string, corpo: unknown) {
  let ultimo: Error = new Error('sem tentativas');
  for (let tentativa = 1; tentativa <= TENTATIVAS; tentativa++) {
    try {
      const res = await fetch(`${base}/ingest/course-catalog`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${chave}` },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(120_000),
      });
      const texto = await lerTextoComLimite(res, MAX_RESPONSE_BYTES);
      if (res.ok) return JSON.parse(texto) as Record<string, number>;
      ultimo = new Error(`HTTP ${res.status}: ${texto.slice(0, 300)}`);
      if (res.status < 500 && res.status !== 429) throw Object.assign(ultimo, { definitivo: true });
    } catch (e) {
      if ((e as { definitivo?: boolean }).definitivo) throw e;
      ultimo = e as Error;
    }
    if (tentativa < TENTATIVAS) await Bun.sleep(5_000 * tentativa);
  }
  throw ultimo;
}

export type Plano = 'pular' | 'diferenca' | 'completo';

export function planoDeEnvio(
  hashNoConvex: string | null,
  hashAtual: string,
  hashAnterior: string | null,
  removidas: number
): Plano {
  if (hashNoConvex === hashAtual) return 'pular';
  if (hashAnterior && hashNoConvex === hashAnterior && removidas <= MAX_REMOVIDAS_DIFERENCA) {
    return 'diferenca';
  }
  return 'completo';
}

async function enviarEmLotes(
  base: string,
  chave: string,
  catalogo: Catalogo,
  turmas: Turma[],
  syncId: string
) {
  const soma = { inserted: 0, updated: 0, unchanged: 0 };
  for (let i = 0; i < turmas.length; i += LOTE) {
    const r = await postar(base, chave, {
      action: 'upsert',
      semester: catalogo.semester,
      campus: catalogo.campus,
      offerings: turmas.slice(i, i + LOTE),
      syncId,
    });
    soma.inserted += r.inserted ?? 0;
    soma.updated += r.updated ?? 0;
    soma.unchanged += r.unchanged ?? 0;
  }
  return soma;
}

async function enviarCompleto(base: string, chave: string, catalogo: Catalogo, hash: string) {
  const { semester, campus, turmas } = catalogo;
  const syncId = crypto.randomUUID();
  await postar(base, chave, { action: 'begin', semester, campus, syncId });
  const soma = await enviarEmLotes(base, chave, catalogo, turmas, syncId);
  const fim = await postar(base, chave, {
    action: 'finalize',
    semester,
    campus,
    keys: turmas.map(chaveTurma),
    hash,
    syncId,
  });
  return `completo: ${soma.inserted} novas, ${soma.updated} alteradas, ${soma.unchanged} iguais, ${fim.deleted ?? 0} removidas`;
}

/** `null` se o servidor não estava no estado do snapshot anterior (aí o envio é completo). */
async function enviarDiferenca(
  base: string,
  chave: string,
  catalogo: Catalogo,
  anterior: { turmas: Turma[]; hash: string },
  hash: string
) {
  const { semester, campus, turmas } = catalogo;
  const syncId = crypto.randomUUID();
  const inicio = await postar(base, chave, {
    action: 'begin',
    semester,
    campus,
    syncId,
    baseHash: anterior.hash,
  });
  if (!inicio.ok) return null;
  const d = diferenca(turmas, anterior.turmas);
  const soma = await enviarEmLotes(base, chave, catalogo, [...d.novas, ...d.alteradas], syncId);
  const fim = await postar(base, chave, {
    action: 'commit',
    semester,
    campus,
    hash,
    count: turmas.length,
    removedKeys: d.removidas,
    syncId,
  });
  if (!fim.ok) throw new Error('commit recusado: o estado mudou durante o envio');
  return `diferença: ${soma.inserted} novas, ${soma.updated} alteradas, ${fim.deleted ?? 0} removidas`;
}

/**
 * Envia um semestre × campus para cada deployment. `anterior` são as turmas do snapshot do
 * git antes desta coleta (ou null se o semestre × campus é novo).
 */
export async function enviarParaConvex(
  catalogo: Catalogo,
  anterior: Turma[] | null
): Promise<'enviado' | 'sem-config'> {
  const bases = convexSiteUrls();
  const chave = process.env.INGEST_API_KEY;
  if (!bases.length || !chave) return 'sem-config';
  const { semester, campus, turmas } = catalogo;
  const hash = hashTurmas(turmas);
  const hashAnterior = anterior ? hashTurmas(anterior) : null;
  const removidas = anterior ? diferenca(turmas, anterior).removidas.length : 0;

  const erros: string[] = [];
  for (const base of bases) {
    try {
      const status = await postar(base, chave, { action: 'status', semester, campus });
      const noConvex = (status.state as unknown as { hash: string } | null)?.hash ?? null;
      const plano = planoDeEnvio(noConvex, hash, hashAnterior, removidas);
      let resumo: string;
      if (plano === 'pular') resumo = 'em dia, nada enviado';
      else if (plano === 'diferenca' && anterior && hashAnterior) {
        resumo =
          (await enviarDiferenca(base, chave, catalogo, { turmas: anterior, hash: hashAnterior }, hash)) ??
          (await enviarCompleto(base, chave, catalogo, hash));
      } else resumo = await enviarCompleto(base, chave, catalogo, hash);
      console.log(`  → ${new URL(base).host}: ${resumo}`);
    } catch (e) {
      erros.push(`${base}: ${(e as Error).message}`);
    }
  }
  if (erros.length) throw new Error(`Convex /ingest/course-catalog -> ${erros.join(' | ')}`);
  return 'enviado';
}
