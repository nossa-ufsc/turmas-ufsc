// Envio para o app: POST {CONVEX_SITE_URL}/ingest/course-catalog com Bearer INGEST_API_KEY
// (no Convex a rota usa INGEST_CATALOG_KEY; ver nossa-ufsc/convex/http.ts).
// CONVEX_SITE_URL aceita vários deployments separados por vírgula (dev e prod).
//
// Um semestre × campus vai em lotes de LOTE turmas (`upsert`) e termina com um `finalize` que
// leva a lista completa de chaves: o servidor apaga só as turmas que não estão nela. Se um lote
// falhar, o finalize não é enviado e nada é apagado.

import { chaveTurma } from './validate';
import type { Catalogo } from './types';

const LOTE = 400;

export function convexSiteUrls(): string[] {
  return (process.env.CONVEX_SITE_URL ?? '')
    .split(',')
    .map((url) => url.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

const TENTATIVAS = 3;

/** POST com retry em rede/5xx (upsert e finalize são idempotentes). 4xx falha na hora. */
async function postar(base: string, chave: string, corpo: unknown) {
  let ultimo: Error = new Error('sem tentativas');
  for (let tentativa = 1; tentativa <= TENTATIVAS; tentativa++) {
    try {
      const res = await fetch(`${base}/ingest/course-catalog`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${chave}` },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(120_000),
      });
      const texto = await res.text();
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

export async function enviarParaConvex(catalogo: Catalogo): Promise<'enviado' | 'sem-config'> {
  const bases = convexSiteUrls();
  const chave = process.env.INGEST_API_KEY;
  if (!bases.length || !chave) return 'sem-config';
  const { semester, campus, turmas } = catalogo;

  const erros: string[] = [];
  for (const base of bases) {
    try {
      const soma = { inserted: 0, updated: 0, unchanged: 0 };
      for (let i = 0; i < turmas.length; i += LOTE) {
        const r = await postar(base, chave, {
          action: 'upsert',
          semester,
          campus,
          offerings: turmas.slice(i, i + LOTE),
        });
        soma.inserted += r.inserted ?? 0;
        soma.updated += r.updated ?? 0;
        soma.unchanged += r.unchanged ?? 0;
      }
      const fim = await postar(base, chave, {
        action: 'finalize',
        semester,
        campus,
        keys: turmas.map(chaveTurma),
      });
      console.log(
        `  → ${new URL(base).host}: ${soma.inserted} novas, ${soma.updated} alteradas, ${soma.unchanged} iguais, ${fim.deleted ?? 0} removidas`
      );
    } catch (e) {
      erros.push(`${base}: ${(e as Error).message}`);
    }
  }
  if (erros.length) throw new Error(`Convex /ingest/course-catalog -> ${erros.join(' | ')}`);
  return 'enviado';
}
