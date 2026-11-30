import type { CampusChave } from './lib/types';

/**
 * Campus do app → valor do `selectCampus` no Cadastro de Turmas. `minimo` é o piso de turmas
 * para um semestre regular (≈ 60% do menor semestre visto em 2026); abaixo disso a coleta é
 * tratada como quebrada e nada é enviado.
 */
export const CAMPI: { chave: CampusChave; cagr: string; minimo: number }[] = [
  { chave: 'florianopolis', cagr: '1', minimo: 3000 },
  { chave: 'joinville', cagr: '2', minimo: 250 },
  { chave: 'curitibanos', cagr: '3', minimo: 175 },
  { chave: 'ararangua', cagr: '4', minimo: 175 },
  { chave: 'blumenau', cagr: '5', minimo: 175 },
];
