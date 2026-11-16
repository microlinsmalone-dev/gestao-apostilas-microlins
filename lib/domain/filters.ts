// ==============================================================================
// GESTÃO DE APOSTILAS - MICROLINS POTIRENDABA
// Domain Service: lib/domain/filters.ts
// Regras de negócio de elegibilidade, exclusão de educadores e exclusão de matérias
// ==============================================================================

import { normalizeText } from './sanitizer';

export interface ContractFilterParams {
  statusContrato?: string;
  inadimplente?: string;
  entregaFisica?: string;
  tipoContrato?: string;
  isBolsistaPrefeitura?: boolean;
}

/**
 * Verifica se uma matéria pertence exclusivamente aos módulos básicos de Windows ou Word
 * (ex: 'Windows 11', '161869_Windows 11', 'Word 2021', 'Microsoft Word 2016', etc.)
 */
export function isWindowsOrWordSubject(subjectName: string): boolean {
  if (!subjectName) return false;
  const sNorm = normalizeText(subjectName);
  // Remove prefixos numéricos como '161869_' ou '878_'
  const clean = sNorm.replace(/^\d+[\s_-]*/, '').trim();

  const isWin = clean.includes('windows') || clean.startsWith('win');
  const isWrd = clean.includes('word');

  return isWin || isWrd;
}

/**
 * Classifica se um aluno bolsista pertence ao convênio da Prefeitura:
 * - 'prefeitura': se o responsável contiver 'prefeitura' OU se todos os módulos cursados forem apenas Windows e/ou Word
 * - 'regular': se cursar ao menos uma matéria fora de Windows e Word (ex: Robótica, Games, Marketing, etc.)
 */
export function classifyBolsistaStudent(
  studentSubjects: string[],
  responsibleName?: string
): 'prefeitura' | 'regular' {
  if (responsibleName && normalizeText(responsibleName).includes('prefeitura')) {
    return 'prefeitura';
  }

  if (!studentSubjects || studentSubjects.length === 0) {
    return 'prefeitura';
  }

  const allAreWinWord = studentSubjects.every((subj) => isWindowsOrWordSubject(subj));
  return allAreWinWord ? 'prefeitura' : 'regular';
}

/**
 * Valida se o aluno atende aos critérios operacionais de contrato
 */
export function isEligibleContract(
  params: ContractFilterParams,
  expectedStatus = 'Ativo',
  expectedDelinquent = 'Não',
  expectedDelivery = 'Não',
  excludedContractTypes: string | string[] = 'Bolsista Prefeitura'
): boolean {
  const statusNorm = normalizeText(params.statusContrato);
  const expStatusNorm = normalizeText(expectedStatus);
  const inadNorm = normalizeText(params.inadimplente);
  const entFisNorm = normalizeText(params.entregaFisica);
  const tipoNorm = normalizeText(params.tipoContrato);

  // Status de contrato deve ser Ativo
  if (statusNorm !== expStatusNorm) {
    return false;
  }

  // Não pode ser inadimplente ('Não', 'nao', 'n' ou vazio são válidos)
  const isNotDelinquent = inadNorm === 'nao' || inadNorm === 'n' || inadNorm === '';
  if (!isNotDelinquent && inadNorm !== normalizeText(expectedDelinquent)) {
    return false;
  }

  // Não pode ter tido entrega física prévia ('Não', 'nao', 'n' ou vazio são válidos)
  const isNotDelivered = entFisNorm === 'nao' || entFisNorm === 'n' || entFisNorm === '';
  if (!isNotDelivered && entFisNorm !== normalizeText(expectedDelivery)) {
    return false;
  }

  // Verifica contra a lista de tipos de contrato excluídos
  const isBolsista = tipoNorm.includes('bolsista');
  const excludedList = Array.isArray(excludedContractTypes) ? excludedContractTypes : [excludedContractTypes];

  for (const excl of excludedList) {
    const exclNorm = normalizeText(excl);
    if (!exclNorm) continue;

    // Regra específica para Bolsista Prefeitura:
    // Exclui apenas quem for Bolsista e identificado como convênio prefeitura
    if (exclNorm === 'bolsista prefeitura') {
      if (isBolsista && (params.isBolsistaPrefeitura ?? true)) {
        return false;
      }
      continue;
    }

    // Regra específica para Bolsista Regular:
    // Exclui apenas quem for Bolsista mas com matérias além de Windows e Word
    if (exclNorm === 'bolsista regular') {
      if (isBolsista && params.isBolsistaPrefeitura === false) {
        return false;
      }
      continue;
    }

    // Exclusão genérica por correspondência de texto (ex: 'Bolsista' exclui todos, 'Cancelado' exclui cancelados)
    if (tipoNorm.includes(exclNorm)) {
      return false;
    }
  }

  return true;
}

/**
 * Verifica se o aluno é um educador/funcionário cadastrado a ser ignorado
 */
export function isEducatorIgnored(studentName: string, ignoredEducators?: string[]): boolean {
  if (!studentName || !ignoredEducators || !Array.isArray(ignoredEducators) || ignoredEducators.length === 0) {
    return false;
  }
  const studentNorm = normalizeText(studentName);

  for (const educator of ignoredEducators) {
    const educNorm = normalizeText(educator);
    if (!educNorm) continue;

    // 1. Correspondência exata completa (ex: aluno "Malone de Souza" === educador "Malone de Souza")
    if (studentNorm === educNorm) {
      return true;
    }

    // 2. Se o educador cadastrado tiver 2 ou mais palavras (ex: "Malone de Souza", "Antonio Fagner dos Santos Silva"),
    // permite match composto bidirecional.
    // NUNCA faz match de substring se for apenas um único primeiro nome (ex: "Antonio"),
    // para evitar excluir indevidamente alunos reais com nome composto como "Miguel Antônio Guerra".
    const educWords = educNorm.split(' ').filter(Boolean);
    if (educWords.length >= 2) {
      if (studentNorm.includes(educNorm) || educNorm.includes(studentNorm)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Verifica se a matéria ou o curso corresponde a itens a ignorar (ex: Digitação)
 */
export function isSubjectIgnored(
  subjectName: string,
  courseName?: string,
  ignoredSubjects = ['Digitação', 'Digitacao']
): boolean {
  const subjNorm = normalizeText(subjectName);
  const courseNorm = normalizeText(courseName || '');

  for (const item of ignoredSubjects) {
    const itemNorm = normalizeText(item);
    if (!itemNorm) continue;
    if (subjNorm.includes(itemNorm) || courseNorm.includes(itemNorm)) {
      return true;
    }
  }

  return false;
}

/**
 * Verifica se a aula do aluno se enquadra na faixa selecionada
 */
export function isLessonInRange(lesson: number, min = 4, max = 6, allLessons = false): boolean {
  if (allLessons) return true;
  return lesson >= min && lesson <= max;
}

/**
 * Valida se o status da matéria é elegível para pedido de material didático.
 * Requisito: Pedir material apenas para quem estiver com Status Matéria igual a 'Ativo'.
 * Se o campo não estiver presente ou for vazio (ex: relatórios sem essa coluna), não bloqueia.
 */
export function isSubjectStatusEligible(statusMateria?: string): boolean {
  if (!statusMateria || !statusMateria.trim()) {
    return true;
  }
  return normalizeText(statusMateria) === 'ativo';
}

