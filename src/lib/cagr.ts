// Cliente do Cadastro de Turmas público do CAGR (JSF + RichFaces/A4J, sessão por cookie).
// Fluxo, igual ao do navegador: GET da página (cria a sessão e o ViewState) → POST "Buscar"
// com semestre + campus → POST do paginador (`formBusca:dataScroller1 = N`) para cada página.

import { lerTextoComLimite } from './http';
import { parsePagina, parseSemestres } from './parse';
import type { Turma } from './types';

const BASE = 'https://cagr.sistemas.ufsc.br/modules/comunidade/cadastroTurmas/index.xhtml';
export const FONTE_PUBLICA = BASE;
export const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
export const MAX_PAGINAS = 300;
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const TIMEOUT_MS = 90_000;
const TENTATIVAS = 4;
const PAUSA_MS = 300;

class Sessao {
  private cookies = new Map<string, string>();
  viewState = 'j_id1';

  private guardarCookies(res: Response) {
    for (const linha of res.headers.getSetCookie()) {
      const [par] = linha.split(';');
      const i = par.indexOf('=');
      if (i > 0) this.cookies.set(par.slice(0, i).trim(), par.slice(i + 1).trim());
    }
  }

  async pedir(corpo?: URLSearchParams): Promise<string> {
    let ultimoErro: unknown;
    for (let tentativa = 1; tentativa <= TENTATIVAS; tentativa++) {
      try {
        const res = await fetch(BASE, {
          method: corpo ? 'POST' : 'GET',
          redirect: 'error',
          headers: {
            'User-Agent': UA,
            'Accept-Language': 'pt-BR,pt;q=0.9',
            ...(corpo ? { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' } : {}),
            ...(this.cookies.size
              ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') }
              : {}),
          },
          body: corpo,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.ok) {
          // Só cookie de resposta boa: um 5xx com JSESSIONID novo descasaria do ViewState.
          this.guardarCookies(res);
          const html = await lerTextoComLimite(res, MAX_RESPONSE_BYTES);
          const vs = html.match(/id="javax\.faces\.ViewState"\s+value="([^"]+)"/);
          if (vs) this.viewState = vs[1];
          return html;
        }
        await res.body?.cancel().catch(() => {});
        ultimoErro = new Error(`${corpo ? 'POST' : 'GET'} cadastroTurmas -> HTTP ${res.status}`);
      } catch (e) {
        ultimoErro = e;
      }
      if (tentativa < TENTATIVAS) {
        console.error(`⚠ tentativa ${tentativa}/${TENTATIVAS} falhou (${String(ultimoErro)}); aguardando…`);
        await Bun.sleep(5_000 * tentativa);
      }
    }
    throw ultimoErro instanceof Error ? ultimoErro : new Error(String(ultimoErro));
  }
}

function formulario(semestre: number, campus: string, viewState: string, extra: Record<string, string>) {
  return new URLSearchParams({
    AJAXREQUEST: '_viewRoot',
    formBusca: 'formBusca',
    'formBusca:selectSemestre': String(semestre),
    'formBusca:selectDepartamento': '',
    'formBusca:selectCampus': campus,
    'formBusca:selectCursosGraduacao': '0',
    'formBusca:codigoDisciplina': '',
    'formBusca:filterDisciplina': '',
    'formBusca:filterProfessor': '',
    'formBusca:selectDiaSemana': '0',
    'formBusca:selectHorarioSemana': '',
    autoScroll: '',
    'javax.faces.ViewState': viewState,
    ...extra,
  });
}

/** Semestres que o CAGR oferece no select (inclui especiais, ex.: 20263/20264). */
export async function semestresDisponiveis(): Promise<number[]> {
  return parseSemestres(await new Sessao().pedir());
}

export interface ResultadoColeta {
  total: number;
  turmas: Turma[];
  canceladas: number;
  invalidas: string[];
  paginas: number;
}

export function calcularPaginas(total: number): number {
  if (!Number.isFinite(total) || total < 0) {
    throw new Error(`total de turmas inválido: ${total}`);
  }
  const paginas = Math.ceil(total / 50);
  if (paginas > MAX_PAGINAS) {
    throw new Error(`número de páginas excessivo: ${paginas} (limite ${MAX_PAGINAS})`);
  }
  return paginas;
}

/** Todas as turmas de um semestre × campus (valor do select do CAGR). */
export async function coletarTurmas(semestre: number, campusCagr: string): Promise<ResultadoColeta> {
  const sessao = new Sessao();
  await sessao.pedir();
  const primeira = parsePagina(
    await sessao.pedir(
      formulario(semestre, campusCagr, sessao.viewState, { 'formBusca:j_id119': 'formBusca:j_id119' })
    )
  );
  const total = primeira.total ?? 0;
  const paginas = calcularPaginas(total);
  const turmas = [...primeira.turmas];
  const invalidas = [...primeira.invalidas];
  let canceladas = primeira.canceladas;

  for (let n = 2; n <= paginas; n++) {
    await Bun.sleep(PAUSA_MS);
    const pagina = parsePagina(
      await sessao.pedir(
        formulario(semestre, campusCagr, sessao.viewState, { 'formBusca:dataScroller1': String(n) })
      )
    );
    // Sessão perdida no meio volta para a página 1 sem avisar: melhor falhar do que duplicar.
    if (pagina.pagina !== n) throw new Error(`pedi a página ${n} e veio a ${pagina.pagina}`);
    turmas.push(...pagina.turmas);
    invalidas.push(...pagina.invalidas);
    canceladas += pagina.canceladas;
  }
  return { total, turmas, canceladas, invalidas, paginas };
}
