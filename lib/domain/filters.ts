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

  // WordPress é módulo de desenvolvimento web / design, não o editor de texto Word da Microsoft
  if (clean.includes('wordpress')) {
    return false;
  }

  const isWin = /\bwindows\b/.test(clean) || /\bwin\s*(10|11|\d+)?\b/.test(clean);
  const isWrd = /\bword\b/.test(clean) || /\bword\s*(20\d\d|\d+|m[oó]dulo)?\b/.test(clean);

  return isWin || isWrd;
}

/**
 * Extrai os responsáveis legais/financeiros de uma linha de planilha ou registro,
 * ignorando campos como Responsável Entrega (educador), Responsável Pedagógico, telefone, parentesco, etc.
 */
export function extractGuardianResponsibleFromRow(row: Record<string, unknown>): string {
  if (!row || typeof row !== 'object') return '';

  const excludedTokens = [
    'entrega',
    'pedagogico',
    'telefone',
    'celular',
    'fone',
    'cpf',
    'rg',
    'email',
    'parent',
    'resposta',
  ];

  const uniqueVals: string[] = [];
  const seenNorm = new Set<string>();

  for (const key of Object.keys(row)) {
    const normKey = normalizeText(key);
    if (!normKey) continue;

    const isRespKey =
      normKey.includes('responsavel') ||
      /\bresp\b/.test(normKey) ||
      normKey.includes('resplegal') ||
      normKey.includes('respfinanceiro') ||
      normKey.includes('resp_legal') ||
      normKey.includes('resp_fina') ||
      normKey.includes('respfin') ||
      normKey.includes('sacado') ||
      normKey.includes('contratante') ||
      normKey === 'responsible' ||
      normKey === 'responsiblename';

    if (!isRespKey) continue;
    if (excludedTokens.some((tok) => normKey.includes(tok))) continue;

    const rawVal = row[key];
    const strVal = rawVal !== null && rawVal !== undefined ? String(rawVal).trim() : '';
    if (!strVal || normalizeText(strVal) === 'nan') continue;

    const normVal = normalizeText(strVal);
    if (normVal && !seenNorm.has(normVal)) {
      seenNorm.add(normVal);
      uniqueVals.push(strVal);
    }
  }

  return uniqueVals.join(' | ');
}

export interface ExternalResponsibleSource {
  entries: Array<{
    contractNumber?: string;
    studentNameNormalized: string;
    responsibleName?: string;
  }>;
}

/**
 * Normaliza número de contrato (remove espaços e sufixo ".0" caso venha numérico do Excel)
 */
function normalizeContractNum(contractNumber?: string): string {
  if (!contractNumber) return '';
  return String(contractNumber).trim().replace(/\.0$/, '');
}

/**
 * Constrói um mapa indexado de responsáveis externos (por contrato e por nome normalizado)
 * a partir da Base de Contratos e/ou do Controle Pedagógico complementar.
 */
export function buildExternalResponsibleMap(
  baseContratos?: ExternalResponsibleSource | null,
  controlePedagogico?: ExternalResponsibleSource | null
): Map<string, string> {
  const map = new Map<string, string>();

  const appendValue = (key: string, val: string) => {
    const trimmed = val.trim();
    if (!trimmed) return;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, trimmed);
      return;
    }
    const normExistingParts = existing.split('|').map((p) => normalizeText(p));
    for (const part of trimmed.split('|').map((p) => p.trim()).filter(Boolean)) {
      const normNew = normalizeText(part);
      if (normNew && !normExistingParts.includes(normNew)) {
        normExistingParts.push(normNew);
        map.set(key, `${map.get(key)} | ${part}`);
      }
    }
  };

  const ingestSource = (source?: ExternalResponsibleSource | null) => {
    if (!source || !Array.isArray(source.entries)) return;
    for (const entry of source.entries) {
      const resp = entry.responsibleName?.trim();
      if (!resp) continue;

      const cleanContract = normalizeContractNum(entry.contractNumber);
      if (cleanContract) {
        appendValue(`contract:${cleanContract}`, resp);
      } else if (entry.studentNameNormalized) {
        appendValue(`name_nocontract:${entry.studentNameNormalized}`, resp);
      }
      if (entry.studentNameNormalized) {
        appendValue(`name:${entry.studentNameNormalized}`, resp);
      }
    }
  };

  ingestSource(baseContratos);
  ingestSource(controlePedagogico);

  return map;
}

/**
 * Consulta o responsável legal/financeiro externo priorizando o número do contrato
 * para evitar vazamento entre múltiplos contratos de um mesmo aluno,
 * mas combinando registros externos sem número de contrato (ex: Controle Pedagógico).
 */
export function lookupExternalResponsible(
  map: Map<string, string> | undefined,
  studentNameNormalized: string,
  contractNumber?: string
): string {
  if (!map || map.size === 0) return '';

  const cleanContract = normalizeContractNum(contractNumber);
  if (cleanContract) {
    const byContract = map.get(`contract:${cleanContract}`);
    const byNoContractName = studentNameNormalized
      ? map.get(`name_nocontract:${studentNameNormalized}`)
      : undefined;

    if (byContract || byNoContractName) {
      const parts: string[] = [];
      const seen = new Set<string>();
      for (const raw of [byContract, byNoContractName]) {
        if (!raw) continue;
        for (const p of raw.split('|').map((s) => s.trim()).filter(Boolean)) {
          const norm = normalizeText(p);
          if (norm && !seen.has(norm)) {
            seen.add(norm);
            parts.push(p);
          }
        }
      }
      return parts.join(' | ');
    }
  }

  if (studentNameNormalized) {
    return map.get(`name:${studentNameNormalized}`) || '';
  }

  return '';
}

/**
 * Verifica se o aluno pertence ao convênio da Prefeitura:
 * Regra única: responsável legal ou financeiro contém 'prefeitura'.
 */
export function isPrefeituraStudent(responsibleName?: string): boolean {
  return Boolean(responsibleName && normalizeText(responsibleName).includes('prefeitura'));
}

/**
 * Classifica se um aluno bolsista pertence ao convênio da Prefeitura:
 * - 'prefeitura': APENAS se o responsável financeiro ou legal contiver 'prefeitura'
 * - 'regular': se o responsável NÃO contiver 'prefeitura'
 */
export function classifyBolsistaStudent(
  _studentSubjects: string[],
  responsibleName?: string
): 'prefeitura' | 'regular' {
  return isPrefeituraStudent(responsibleName) ? 'prefeitura' : 'regular';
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
 * Nomes padrão de educadores/funcionários da escola a serem ignorados de pedidos de apostilas
 */
export const DEFAULT_IGNORED_EDUCATORS: string[] = [
  'Cleber Messias Macedo',
  'Malone de Souza',
  'Pyetra Alves Vieira de Oliveira',
  'Andrey Henrique de Arruda Rosaboni',
];

/**
 * Verifica se o aluno é um educador/funcionário cadastrado ou nome a ser ignorado
 */
export function isEducatorIgnored(studentName: string, ignoredEducators?: string[]): boolean {
  if (!studentName) return false;

  const list = ignoredEducators && Array.isArray(ignoredEducators) && ignoredEducators.length > 0
    ? ignoredEducators
    : DEFAULT_IGNORED_EDUCATORS;

  const studentNorm = normalizeText(studentName);
  const studentWords = studentNorm.split(' ').filter(Boolean);

  for (const educator of list) {
    const educNorm = normalizeText(educator);
    if (!educNorm) continue;

    // 1. Correspondência exata completa (ex: aluno "Malone de Souza" === educador "Malone de Souza")
    if (studentNorm === educNorm) {
      return true;
    }

    const educWords = educNorm.split(' ').filter(Boolean);

    // 2. Se o educador/nome cadastrado tiver 2 ou mais palavras (ex: "Malone de Souza", "Cleber Messias Macedo"):
    // - O aluno contém o nome completo oficial do educador (ex: "Prof. Cleber Messias Macedo", "Malone de Souza Teste")
    // - OU o educador começa com o nome do aluno (ex: "Cleber Messias" ou "Malone"), protegendo contra primeiros nomes ultra-comuns
    if (educWords.length >= 2) {
      if (studentNorm.includes(educNorm)) {
        return true;
      }
      if (educNorm.startsWith(studentNorm + ' ')) {
        const ultraCommonFirstNames = ['antonio', 'maria', 'jose', 'joao', 'ana', 'pedro', 'lucas', 'gabriel'];
        if (studentWords.length >= 2 || !ultraCommonFirstNames.includes(studentNorm)) {
          return true;
        }
      }
    } else if (educWords.length === 1) {
      // 3. Se for apenas 1 palavra (ex: "Malone", "Pyetra", "Andrey", "Cleber"):
      // Verifica se o aluno começa exatamente com esse primeiro nome seguido de espaço (ex: "Malone de Souza" começa com "malone ").
      // Nomes ultra-comuns (ex: 'antonio', 'maria') exigem nome completo para evitar falsos positivos como "Miguel Antônio Guerra".
      const ultraCommonFirstNames = ['antonio', 'maria', 'jose', 'joao', 'ana', 'pedro', 'lucas', 'gabriel'];
      if (!ultraCommonFirstNames.includes(educNorm) && studentNorm.startsWith(educNorm + ' ')) {
        return true;
      }
    }
  }

  return false;
}

export const isStudentNameIgnored = isEducatorIgnored;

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

