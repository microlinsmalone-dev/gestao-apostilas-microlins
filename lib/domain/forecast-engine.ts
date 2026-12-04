// ==============================================================================
// GESTÃO DE APOSTILAS - MICROLINS POTIRENDABA
// Motor de Regras: lib/domain/forecast-engine.ts
// Motor de Cálculo de Previsão de Apostilas & Cronograma de Compras Multi-Meses
// ==============================================================================

import {
  CourseDurationConfig,
  ForecastStudentItem,
  ForecastMonthlySummary,
  DataIssueItem,
  ProcessedStudentItem,
  ForecastResult,
  ForecastExcludedHistoricalItem,
  WeeklyDemandSummary,
} from '../../types';
import { cleanSubject, normalizeText } from './sanitizer';
import { createDuplicateFingerprint } from './duplicates';
import {
  CURSOS_OFICIAIS_SISTEMA_FICHAS,
  getCursosOficiaisSistemaFichas,
} from './cursos-oficiais';
import {
  isSubjectIgnored,
  isPrefeituraStudent,
  isEducatorIgnored,
  extractGuardianResponsibleFromRow,
  lookupExternalResponsible,
} from './filters';

/**
 * Matérias ignoradas por padrão (sem apostila física padrão)
 */
export const IGNORED_FORECAST_SUBJECTS = [
  'Digitação',
  'Digitacao',
  'Inglês',
  'Ingles',
  'English',
];

/**
 * Verifica se uma matéria ou curso deve ser ignorado na previsão,
 * combinando a lista padrão com as configurações de unit_settings.
 */
export function isForecastSubjectIgnored(
  rawSubject: string,
  courseName?: string,
  customIgnored: string[] = []
): boolean {
  if (!rawSubject || !rawSubject.trim()) return false;
  const normRaw = normalizeText(rawSubject);
  const normCourse = normalizeText(courseName || '');

  // 1. Matérias estáticas padrão (Digitação / Inglês)
  for (const ign of IGNORED_FORECAST_SUBJECTS) {
    const ignNorm = normalizeText(ign);
    if (normRaw.includes(ignNorm) || normCourse.includes(ignNorm)) return true;
  }

  // 2. Matérias cadastradas pelo usuário em unit_settings (ex: Annual Book 2, etc.)
  if (customIgnored && customIgnored.length > 0) {
    if (isSubjectIgnored(rawSubject, courseName, customIgnored)) {
      return true;
    }

    // Normalização flexível adicional para variantes como "Part A" vs "Parte A"
    const subjFlexible = normRaw.replace(/\bpart\b/g, 'parte');
    const courseFlexible = normCourse.replace(/\bpart\b/g, 'parte');

    for (const item of customIgnored) {
      const itemNorm = normalizeText(item);
      if (!itemNorm) continue;
      const itemFlexible = itemNorm.replace(/\bpart\b/g, 'parte');
      if (
        subjFlexible.includes(itemFlexible) ||
        courseFlexible.includes(itemFlexible) ||
        itemFlexible.includes(subjFlexible)
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Cursos comportamentais válidos
 */
export const ALLOWED_SPECIAL_SUBJECTS = [
  'Inteligência Emocional',
  'Inteligencia Emocional',
  'Marketing Pessoal',
  'Comunicação e Oratória',
  'Comunicacao e Oratoria',
  'Educação Financeira',
  'Educacao Financeira',
  'Inovação e Criatividade',
  'Inovacao e Criatividade',
  'Negociação, Objeções e Influência',
  'Negociacao, Objeções e Influencia',
  'Produtividade e Gestão do Tempo',
  'Produtividade e Gestao do Tempo',
];

/**
 * Duração padrão aplicada para qualquer matéria sem regra específica
 */
export const DEFAULT_LESSONS_PER_COURSE = 16;

/**
 * Retorna as configurações oficiais de cursos extraídas de D:\Malone\CriaFichas\sistema_fichas.db
 */
export function getDefaultCourseDurations(): CourseDurationConfig[] {
  return getCursosOficiaisSistemaFichas();
}

/**
 * Limpa o nome da matéria ou formação removendo prefixo numérico (ex: 161870_) e marcadores de turma
 */
export function sanitizeRawSubject(raw: string): string {
  if (!raw) return '';
  let cleaned = String(raw).trim();
  // Remove prefixos como 161870_ ou 26748_
  cleaned = cleaned.replace(/^\d+_\s*/, '');
  // Remove sufixos como [DINÂMICA] ou - Enter
  cleaned = cleaned.replace(/\s*\[.*?\]\s*/g, '');
  return cleaned.trim();
}

/**
 * Valida e cruza a matéria contra os 101 cursos oficiais do sistema_fichas.db
 */
export function isValidForecastSubject(
  rawSubject: string,
  catalog: CourseDurationConfig[] = CURSOS_OFICIAIS_SISTEMA_FICHAS,
  customIgnored: string[] = []
): {
  valid: boolean;
  cleanName: string;
  isIgnored?: boolean;
  reason?: string;
} {
  if (!rawSubject || !rawSubject.trim()) {
    return { valid: false, cleanName: '', reason: 'Nome da matéria vazio' };
  }

  const raw = rawSubject.trim();

  // Verifica se é matéria excluída/ignorada
  if (isForecastSubjectIgnored(raw, undefined, customIgnored)) {
    return {
      valid: false,
      cleanName: raw,
      isIgnored: true,
      reason: 'Matéria excluída (Configurações / Digitação / Inglês)',
    };
  }

  const cleaned = sanitizeRawSubject(raw);
  const normCleaned = normalizeText(cleaned);

  // 1. Busca exata ou por similaridade no catálogo oficial dos 101 cursos
  const exactMatch = catalog.find((c) => normalizeText(c.name) === normCleaned);
  if (exactMatch) {
    return { valid: true, cleanName: exactMatch.name };
  }

  // 2. Busca por contenção (substring) nos cursos oficiais
  const partialMatch = catalog.find((c) => {
    const cNorm = normalizeText(c.name);
    return normCleaned === cNorm || normCleaned.includes(cNorm) || cNorm.includes(normCleaned);
  });
  if (partialMatch) {
    return { valid: true, cleanName: partialMatch.name };
  }

  // 3. Exceções comportamentais
  for (const allowed of ALLOWED_SPECIAL_SUBJECTS) {
    if (normCleaned.includes(normalizeText(allowed))) {
      return { valid: true, cleanName: allowed };
    }
  }

  // 4. Se tinha prefixo numérico (ex: 161869_Windows 11) mas nome ligeiramente diferente
  const hasPrefix = /^\d+_\s*/.test(raw);
  if (hasPrefix && cleaned.length >= 3) {
    return { valid: true, cleanName: cleaned };
  }

  return {
    valid: false,
    cleanName: cleaned,
    reason: 'Curso descontinuado ou não encontrado no catálogo oficial',
  };
}

/**
 * Busca a duração total de uma matéria baseando-se no catálogo oficial configurado
 */
export function resolveCourseTotalLessons(
  subjectName: string,
  coursesConfig: CourseDurationConfig[] = CURSOS_OFICIAIS_SISTEMA_FICHAS
): { totalLessons: number; active: boolean } {
  const normTarget = normalizeText(subjectName);

  // 1. Busca EXATA primeiro
  const exact = coursesConfig.find((c) => normalizeText(c.name) === normTarget);
  if (exact) {
    return { totalLessons: exact.totalLessons, active: exact.active };
  }

  // 2. Tenta mapear numerais romanos exatos (ex: Robótica 1 -> Robótica - Módulo I)
  const romanVariant = normTarget
    .replace(/\b1\b/g, 'modulo i')
    .replace(/\b2\b/g, 'modulo ii')
    .replace(/\b3\b/g, 'modulo iii')
    .replace(/\b4\b/g, 'modulo iv');

  const exactRoman = coursesConfig.find((c) => normalizeText(c.name) === romanVariant);
  if (exactRoman) {
    return { totalLessons: exactRoman.totalLessons, active: exactRoman.active };
  }

  // 3. Busca por contenção ordenando pelo maior nome para evitar falso positivo com prefixos curtos
  const matches = coursesConfig.filter((c) => {
    const norm = normalizeText(c.name);
    return (
      normTarget.includes(norm) ||
      norm.includes(normTarget) ||
      romanVariant.includes(norm) ||
      norm.includes(romanVariant)
    );
  });

  if (matches.length > 0) {
    matches.sort((a, b) => b.name.length - a.name.length);
    return { totalLessons: matches[0].totalLessons, active: matches[0].active };
  }

  return { totalLessons: DEFAULT_LESSONS_PER_COURSE, active: true };
}

/**
 * Tenta resolver a próxima matéria sequencial lógica no catálogo oficial de cursos.
 * Ex: "Assistente Administrativo - Módulo I" -> "Assistente Administrativo - Módulo II"
 * Ex: "Adobe Photoshop - Creative Cloud - Módulo I" -> "Adobe Photoshop - Creative Cloud - Módulo II"
 * Ex: "Adobe Photoshop - Creative Cloud - Módulo II" -> "Adobe Photoshop - Creative Cloud - Módulo III"
 * Ex: "Programação C# - Módulo I" -> "Programação C# - Módulo II"
 */
export function resolveNextSequentialSubject(
  currentSubject: string,
  catalog: CourseDurationConfig[] = CURSOS_OFICIAIS_SISTEMA_FICHAS
): string | null {
  if (!currentSubject) return null;
  const current = currentSubject.trim();

  // Módulo I -> Módulo II
  if (/m[oó]dulo\s+i\b/i.test(current) && !/m[oó]dulo\s+ii\b/i.test(current) && !/m[oó]dulo\s+iii\b/i.test(current) && !/m[oó]dulo\s+iv\b/i.test(current)) {
    const nextCandidate = current.replace(/m[oó]dulo\s+i\b/i, 'Módulo II');
    const normCand = normalizeText(nextCandidate);
    const found = catalog.find((c) => normalizeText(c.name) === normCand);
    if (found) return found.name;
  }

  // Módulo II -> Módulo III
  if (/m[oó]dulo\s+ii\b/i.test(current) && !/m[oó]dulo\s+iii\b/i.test(current)) {
    const nextCandidate = current.replace(/m[oó]dulo\s+ii\b/i, 'Módulo III');
    const normCand = normalizeText(nextCandidate);
    const found = catalog.find((c) => normalizeText(c.name) === normCand);
    if (found) return found.name;
  }

  // Módulo III -> Módulo IV
  if (/m[oó]dulo\s+iii\b/i.test(current) && !/m[oó]dulo\s+iv\b/i.test(current)) {
    const nextCandidate = current.replace(/m[oó]dulo\s+iii\b/i, 'Módulo IV');
    const normCand = normalizeText(nextCandidate);
    const found = catalog.find((c) => normalizeText(c.name) === normCand);
    if (found) return found.name;
  }

  return null;
}

/**
 * Nomes dos meses futuros com rótulos relativos amigáveis
 */
export function getUpcomingMonthLabels(
  referenceDate: Date = new Date(),
  totalMonths: number = 4
): { index: number; label: string; relativeLabel: string; yearMonth: string }[] {
  const monthsBR = [
    'Janeiro',
    'Fevereiro',
    'Março',
    'Abril',
    'Maio',
    'Junho',
    'Julho',
    'Agosto',
    'Setembro',
    'Outubro',
    'Novembro',
    'Dezembro',
  ];

  const relativeNames = [
    'Mês Atual',
    'Daqui a 1 mês',
    'Daqui a 2 meses',
    'Daqui a 3 meses',
  ];

  const result: { index: number; label: string; relativeLabel: string; yearMonth: string }[] = [];
  const currentMonth = referenceDate.getMonth();
  const currentYear = referenceDate.getFullYear();

  for (let i = 0; i < totalMonths; i++) {
    const targetDate = new Date(currentYear, currentMonth + i, 1);
    const mIdx = targetDate.getMonth();
    const yr = targetDate.getFullYear();
    result.push({
      index: i + 1,
      label: `${monthsBR[mIdx]} / ${yr}`,
      relativeLabel: relativeNames[i] || `Mês ${i + 1}`,
      yearMonth: `${yr}-${String(mIdx + 1).padStart(2, '0')}`,
    });
  }

  return result;
}

/**
 * Motor de Projeção Multi-Meses & Multi-Ciclos
 * Calcula com fidelidade matemática a progressão de todos os alunos ativos da escola
 */
export function computeStudentsForecast(params: {
  rawOrProcessedItems: (ProcessedStudentItem | Record<string, unknown>)[];
  coursesConfig: CourseDurationConfig[];
  frequencyConfigs: Record<string, number>; // aluno -> aulas por semana (1, 2, 4, ou custom)
  triggerLesson?: number; // padrão 4
  horizonMonths?: number; // 1 a 4 meses
  referenceDate?: Date;
  ignoredSubjects?: string[]; // matérias ignoradas das configurações
  ignoredEducators?: string[]; // educadores e nomes a ignorar
  historicalMap?: Map<string, string> | Set<string>; // mapa de pedidos já salvos no histórico
  excludeHistorical?: boolean; // Se true (padrão), elimina itens já pedidos no histórico
  customNextSubjects?: Record<string, string>; // alunoKey / trackKey -> próxima matéria personalizada
  studentNextSubjectMap?: Map<string, string>; // mapeamento de próxima matéria vindo do controle pedagógico
  contractNextSubjectMap?: Map<string, string>; // mapeamento por contrato de próxima matéria vindo do controle pedagógico
  externalResponsibleMap?: Map<string, string>; // mapa de responsáveis externos (Base de Contratos / Controle Pedagógico)
  hasPedagogicalControl?: boolean; // indica se o relatório Controle Pedagógico está conectado
}): ForecastResult {
  const {
    rawOrProcessedItems,
    coursesConfig = CURSOS_OFICIAIS_SISTEMA_FICHAS,
    frequencyConfigs = {},
    triggerLesson = 4,
    horizonMonths = 4,
    referenceDate = new Date(),
    ignoredSubjects = [],
    ignoredEducators,
    historicalMap,
    excludeHistorical = true,
    customNextSubjects = {},
    studentNextSubjectMap,
    contractNextSubjectMap,
    externalResponsibleMap,
    hasPedagogicalControl,
  } = params;

  const monthLabels = getUpcomingMonthLabels(referenceDate, horizonMonths);
  const forecastItems: ForecastStudentItem[] = [];
  const issues: DataIssueItem[] = [];
  const historicalExcludedItems: ForecastExcludedHistoricalItem[] = [];
  let historicalExcludedCount = 0;

  const monthlyCounts: Record<
    number,
    {
      label: string;
      relativeLabel: string;
      count: number;
      students: Set<string>;
      subjects: Record<string, number>;
    }
  > = {};

  monthLabels.forEach((m) => {
    monthlyCounts[m.index] = {
      label: m.label,
      relativeLabel: m.relativeLabel,
      count: 0,
      students: new Set<string>(),
      subjects: {},
    };
  });

  const uniqueStudentsGlobal = new Set<string>();
  const studentsMissingNextSubject = new Set<string>();
  let hasExplicitNextInRows = false;

  // 0. Pré-indexação de matérias e contratos para classificar Bolsista Prefeitura vs Regular
  const studentSubjectsMap = new Map<string, string[]>();
  const contractSubjectsMap = new Map<string, string[]>();
  const studentResponsibleMap = new Map<string, string>();
  const contractResponsibleMap = new Map<string, string>();

  const appendResponsible = (map: Map<string, string>, key: string, val: string) => {
    const trimmed = val.trim();
    if (!key || !trimmed) return;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, trimmed);
      return;
    }
    const normExisting = existing.split('|').map((p) => normalizeText(p));
    for (const part of trimmed.split('|').map((p) => p.trim()).filter(Boolean)) {
      const normPart = normalizeText(part);
      if (normPart && !normExisting.includes(normPart)) {
        normExisting.push(normPart);
        map.set(key, `${map.get(key)} | ${part}`);
      }
    }
  };

  rawOrProcessedItems.forEach((row) => {
    const sName = String(
      (row as any).studentName ||
        (row as any)['Aluno'] ||
        (row as any)['Nome'] ||
        (row as any)['student_name'] ||
        ''
    ).trim();
    const subName = String(
      (row as any).subjectName ||
        (row as any)['Matéria'] ||
        (row as any)['Materia'] ||
        (row as any)['rawSubjectName'] ||
        ''
    ).trim();
    const contractNum = String(
      (row as any).contractNumber ||
        (row as any)['Contrato'] ||
        ''
    )
      .trim()
      .replace(/\.0$/, '');
    const resp = extractGuardianResponsibleFromRow(row as Record<string, unknown>);

    if (sName) {
      const sKey = normalizeText(sName);
      const cKey = contractNum ? `${sKey}:::${normalizeText(contractNum)}` : '';

      if (subName) {
        const sList = studentSubjectsMap.get(sKey) || [];
        sList.push(subName);
        studentSubjectsMap.set(sKey, sList);

        if (cKey) {
          const cList = contractSubjectsMap.get(cKey) || [];
          cList.push(subName);
          contractSubjectsMap.set(cKey, cList);
        }
      }

      if (resp) {
        appendResponsible(studentResponsibleMap, sKey, resp);
        if (cKey) {
          appendResponsible(contractResponsibleMap, cKey, resp);
        }
      }
    }
  });

  // 1. Agrupa os registros por aluno e formação para isolar a grade curricular e suportar múltiplos contratos (ex: CALEB)
  const studentRowsMap = new Map<
    string,
    {
      studentName: string;
      educatorName: string;
      courseName: string;
      rows: any[];
    }
  >();

  rawOrProcessedItems.forEach((row) => {
    const studentName = String(
      (row as any).studentName ||
        (row as any)['Aluno'] ||
        (row as any)['Nome'] ||
        (row as any)['student_name'] ||
        ''
    ).trim();

    if (!studentName) return;

    // Filtro de Educadores e Nomes Ignorados da Previsão
    if (isEducatorIgnored(studentName, ignoredEducators)) {
      return;
    }

    // Filtros de status de contrato e inadimplência
    const statusContrato = String((row as any).contractStatus || (row as any)['Status Contrato'] || 'Ativo').trim();
    if (statusContrato.toLowerCase() === 'cancelado' || statusContrato.toLowerCase() === 'inativo') {
      return;
    }

    const inadimplente = String((row as any).delinquent || (row as any)['Inadimplente'] || 'Não').trim();
    if (inadimplente.toLowerCase() === 'sim') {
      return;
    }

    // Exclui automaticamente da previsão qualquer aluno com "Prefeitura" no responsável legal ou financeiro
    // (independente do Tipo Contrato ser Bolsista, Normal, etc.)
    const sKeyForResp = normalizeText(studentName);
    const contractNumForResp = String((row as any).contractNumber || (row as any)['Contrato'] || '')
      .trim()
      .replace(/\.0$/, '');
    const cKeyForResp = contractNumForResp ? `${sKeyForResp}:::${normalizeText(contractNumForResp)}` : '';
    const localResp =
      (cKeyForResp && contractResponsibleMap.get(cKeyForResp)) || studentResponsibleMap.get(sKeyForResp) || '';
    const extResp = lookupExternalResponsible(externalResponsibleMap, sKeyForResp, contractNumForResp);
    const combinedResp = [localResp, extResp].filter(Boolean).join(' | ');

    if (isPrefeituraStudent(combinedResp)) {
      return;
    }

    // Status da matéria (matérias concluídas ou canceladas não geram demanda de apostila)
    const statusMateria = String(
      (row as any).subjectStatus ||
        (row as any)['Status Matéria'] ||
        (row as any)['Status Materia'] ||
        'Ativo'
    ).trim();
    if (
      statusMateria.toLowerCase() === 'concluído' ||
      statusMateria.toLowerCase() === 'concluido' ||
      statusMateria.toLowerCase() === 'cancelado'
    ) {
      return;
    }

    const educatorName = String((row as any).educatorName || (row as any)['Educador'] || '').trim();
    const courseNameRaw = String(
      (row as any).courseName ||
        (row as any)['Formação'] ||
        (row as any)['Formacao'] ||
        (row as any)['Curso'] ||
        ''
    ).trim();
    const cleanCourse = sanitizeRawSubject(courseNameRaw);

    const studentKey = normalizeText(studentName);
    const contractNumRow = String((row as any).contractNumber || (row as any)['Contrato'] || '')
      .trim()
      .replace(/\.0$/, '');
    // Para alunos com mais de 1 contrato/formação (ex: CALEB com Informática e Games),
    // agrupamos por aluno + contrato + formação para garantir que cada contrato tenha sua grade independente!
    const trackPart = contractNumRow
      ? `${normalizeText(contractNumRow)}:::${normalizeText(cleanCourse)}`
      : normalizeText(cleanCourse);
    const trackKey = trackPart ? `${studentKey}:::${trackPart}` : studentKey;

    const existing = studentRowsMap.get(trackKey);
    if (existing) {
      existing.rows.push(row);
      if (!existing.educatorName && educatorName) existing.educatorName = educatorName;
      if (!existing.courseName && cleanCourse) existing.courseName = cleanCourse;
    } else {
      studentRowsMap.set(trackKey, {
        studentName,
        educatorName,
        courseName: cleanCourse,
        rows: [row],
      });
    }
  });

  // 2. Itera sobre cada aluno e contrato identificando sua matéria em andamento real
  let studentIdx = 0;
  studentRowsMap.forEach(({ studentName, educatorName, courseName, rows }) => {
    studentIdx++;

    // Extrai propriedades das linhas do aluno
    const parsedRows = rows
      .map((r, rIdx) => {
        const rawSubject = String(
          r.rawSubjectName ||
            r.subjectName ||
            r['Matéria'] ||
            r['Materia'] ||
            r['Curso'] ||
            ''
        ).trim();

        const rowCourseRaw = String(
          r.courseName ||
            r['Formação'] ||
            r['Formacao'] ||
            r['Curso'] ||
            ''
        ).trim();
        const rowCourseName = sanitizeRawSubject(rowCourseRaw) || courseName;

        const currentLessonRaw =
          r.currentLesson ??
          r['Aula Atual'] ??
          r['Aula'] ??
          r['Aulas Realizadas'] ??
          1;
        const currentLesson =
          typeof currentLessonRaw === 'number'
            ? currentLessonRaw
            : parseInt(String(currentLessonRaw), 10) || 1;

        const dtInicioRaw = String(
          r.startDate ||
            r['Data Início Matéria'] ||
            r['Data Inicio Materia'] ||
            r['Data Início'] ||
            r['Data Inicio'] ||
            ''
        ).trim();
        const hasDate = Boolean(dtInicioRaw && dtInicioRaw !== 'nan' && dtInicioRaw !== '-');

        const hasPhysicalDelivery =
          r.physicalDelivery === 'Sim' ||
          r['Entrega Física'] === 'Sim' ||
          r.hasPhysicalDelivery === true;

        const nextSubjectRawCandidate = String(
          r.nextSubject ||
            r['Próxima Matéria'] ||
            r['Proxima Materia'] ||
            ''
        ).trim();
        const nextNorm = normalizeText(nextSubjectRawCandidate);
        const isSentinelNext =
          !nextNorm ||
          nextNorm === '-' ||
          nextNorm === '--' ||
          nextNorm === 'nan' ||
          nextNorm === 'n/a' ||
          nextNorm === 'nenhuma' ||
          nextNorm === 'indefinido' ||
          nextNorm === 'nao possui' ||
          nextNorm === 'sem proxima materia';
        const nextSubjectRaw = isSentinelNext ? '' : nextSubjectRawCandidate;
        if (nextSubjectRaw) {
          hasExplicitNextInRows = true;
        }

        const remainingRaw = r.remainingSubjectsCount ?? r['Matérias Restantes'] ?? r['Materias Restantes'];
        const explicitRemaining = typeof remainingRaw === 'number' ? remainingRaw : undefined;

        const contractNumber = String(r.contractNumber || r['Contrato'] || '')
          .trim()
          .replace(/\.0$/, '');

        return {
          originalRow: r,
          rawSubject,
          courseName: rowCourseName,
          contractNumber,
          currentLesson,
          hasDate,
          dtInicioRaw,
          hasPhysicalDelivery,
          nextSubjectRaw,
          explicitRemaining,
          rIdx,
        };
      })
      .filter((r) => {
        if (!r.rawSubject) return false;
        // Filtra matérias ignoradas das configurações e padrões sem gerar demanda
        if (isForecastSubjectIgnored(r.rawSubject, r.courseName, ignoredSubjects)) {
          return false;
        }
        return true;
      });

    if (parsedRows.length === 0) return;

    // Classifica matérias iniciadas (com data de início ou aula > 1) vs não iniciadas na grade
    const startedRows = parsedRows.filter((r) => r.hasDate || r.currentLesson > 1);
    let unstartedRows = parsedRows.filter((r) => !r.hasDate && r.currentLesson <= 1);

    let activeRows: typeof parsedRows = [];

    if (startedRows.length > 0) {
      activeRows = startedRows;
    } else {
      // Aluno novo (todas as matérias em aula 1 sem data ainda):
      // Apenas a 1ª matéria da grade é a matéria em andamento atual
      activeRows = [unstartedRows[0]];
      unstartedRows = unstartedRows.slice(1);
    }

    // Frequência semanal configurada para o aluno (com fallback para chave geral)
    const studentKey = normalizeText(studentName);
    const courseKey = courseName ? normalizeText(courseName) : '';
    const configuredFreq =
      (courseKey && frequencyConfigs[`${studentKey}:::${courseKey}`]) ||
      frequencyConfigs[studentKey];

    // Permite qualquer valor positivo configurado (1, 2, 4 ou número livre no personalizado)
    const lessonsPerWeek = configuredFreq && configuredFreq >= 1 ? configuredFreq : 2;
    const isSpecial = lessonsPerWeek > 2;

    const remainingCount = unstartedRows.length > 0 ? unstartedRows.length : (activeRows[0]?.explicitRemaining ?? 0);

    // Helper interno para agendar uma demanda
    const scheduleDemand = (
      subjName: string,
      targetMonthIndex: number,
      weeksWait: number,
      demandStatus: 'imediato' | 'projetado',
      stage: 'atual' | 'proxima',
      subjCurrentLesson: number,
      subjTotalLessons: number,
      hasDelivery: boolean,
      isCustomNext = false,
      reliableNextName = ''
    ) => {
      if (targetMonthIndex < 1 || targetMonthIndex > horizonMonths) return;

      // Verificação contra Histórico de Pedidos Gravados no Sistema
      const fp = createDuplicateFingerprint(studentName, subjName);
      const isHistoricalDuplicate = Boolean(
        historicalMap &&
          (historicalMap instanceof Map ? historicalMap.has(fp) : (historicalMap as Set<string>).has(fp))
      );
      const historicalMatchTitle =
        isHistoricalDuplicate && historicalMap instanceof Map ? historicalMap.get(fp) : undefined;

      if (isHistoricalDuplicate && excludeHistorical) {
        historicalExcludedCount++;
        historicalExcludedItems.push({
          studentName,
          subjectName: subjName,
          courseName,
          stage,
          orderTitle: historicalMatchTitle,
        });
        return; // Não agenda a demanda se o filtro de exclusão estiver ativo
      }

      const mSlot = monthlyCounts[targetMonthIndex];
      if (!mSlot) return;

      mSlot.count++;
      mSlot.students.add(studentName);
      mSlot.subjects[subjName] = (mSlot.subjects[subjName] || 0) + 1;
      uniqueStudentsGlobal.add(studentName);

      const courseKeyPart = normalizeText(courseName || 'c').replace(/\s+/g, '_').slice(0, 8);
      forecastItems.push({
        id: `fc_${studentIdx}_${normalizeText(studentName).replace(/\s+/g, '_')}_${courseKeyPart}_m${targetMonthIndex}_${stage}_${normalizeText(subjName).slice(0, 10)}`,
        studentName,
        subjectName: subjName,
        courseName,
        educatorName,
        currentLesson: subjCurrentLesson,
        totalLessons: subjTotalLessons,
        remainingLessonsInSubject: Math.max(0, subjTotalLessons - subjCurrentLesson),
        remainingSubjectsCount: remainingCount,
        lessonsPerWeek,
        isSpecial,
        triggerLesson,
        weeksUntilNextOrder: weeksWait,
        estimatedMonthLabel: `${mSlot.label} (${mSlot.relativeLabel})`,
        estimatedMonthIndex: targetMonthIndex,
        status: demandStatus,
        nextSubjectName: reliableNextName,
        hasPhysicalDelivery: hasDelivery,
        stage,
        availableUpcomingSubjects: unstartedRows.map((u) => sanitizeRawSubject(u.rawSubject)),
        isCustomNextSubject: isCustomNext,
        isHistoricalDuplicate,
        historicalMatchOrderTitle: historicalMatchTitle,
      });
    };

    // Garante que cada contrato/formação não agende duplicidade da mesma Próxima Matéria
    const scheduledProximaForTrack = new Set<string>();

    // Para cada matéria em andamento real do aluno:
    activeRows.forEach((actRow) => {
      // Se for matéria ignorada nas configurações, ignora silenciosamente sem adicionar a pendências
      if (isForecastSubjectIgnored(actRow.rawSubject, actRow.courseName, ignoredSubjects)) {
        return;
      }

      const subjectValidation = isValidForecastSubject(actRow.rawSubject, coursesConfig, ignoredSubjects);
      if (subjectValidation.isIgnored) {
        return;
      }

      if (!subjectValidation.valid) {
        issues.push({
          id: `issue_${studentIdx}_${actRow.rIdx}`,
          studentName,
          subjectName: actRow.rawSubject,
          issueType: 'missing_subject',
          description: subjectValidation.reason || 'Matéria não reconhecida no catálogo oficial',
          solutionTip: 'Verifique no Cadastro de Cursos se a matéria está ativa ou adicione-a em Matérias Ignoradas nas Configurações.',
        });
        return;
      }

      const cleanSubj = subjectValidation.cleanName;
      const courseInfo = resolveCourseTotalLessons(cleanSubj, coursesConfig);
      if (!courseInfo.active) return;

      const totalLessons = courseInfo.totalLessons;
      const remainingLessonsInSubject = Math.max(0, totalLessons - actRow.currentLesson);

      // Resolve a Próxima Matéria confiável (sem chute pela ordem de cadastro da Entrega de Apostila)
      const pedNext =
        (actRow.contractNumber && contractNextSubjectMap?.get(actRow.contractNumber)) ||
        studentNextSubjectMap?.get(studentKey) ||
        '';
      const userCustom =
        (customNextSubjects && courseKey && customNextSubjects[`${studentKey}:::${courseKey}`]) ||
        (customNextSubjects && customNextSubjects[studentKey]) ||
        '';
      const explicitRowNext = actRow.nextSubjectRaw;

      let resolvedNextSubjName = '';
      let isCustomNext = false;

      // 0. Override manual salvo pelo usuário via botão [Alterar]
      if (userCustom) {
        const nextVal = isValidForecastSubject(userCustom, coursesConfig, ignoredSubjects);
        if (!nextVal.isIgnored) {
          resolvedNextSubjName = nextVal.valid ? nextVal.cleanName : sanitizeRawSubject(userCustom);
          isCustomNext = true;
        }
      }

      // 1. Próxima matéria oficial vinda do Controle Pedagógico (contrato ou nome)
      if (!resolvedNextSubjName && pedNext) {
        const nextVal = isValidForecastSubject(pedNext, coursesConfig, ignoredSubjects);
        if (!nextVal.isIgnored) {
          resolvedNextSubjName = nextVal.valid ? nextVal.cleanName : sanitizeRawSubject(pedNext);
        }
      }

      // 2. Próxima matéria explícita na própria linha (quando planilha importada contém Próxima Matéria)
      if (!resolvedNextSubjName && explicitRowNext) {
        const nextVal = isValidForecastSubject(explicitRowNext, coursesConfig, ignoredSubjects);
        if (!nextVal.isIgnored) {
          resolvedNextSubjName = nextVal.valid ? nextVal.cleanName : sanitizeRawSubject(explicitRowNext);
        }
      }

      const validReliableNext =
        resolvedNextSubjName && resolvedNextSubjName !== cleanSubj ? resolvedNextSubjName : '';

      // =========================================================================
      // CICLO 1: APOSTILA DA MATÉRIA ATUAL (Se ainda não entregue fisicamente)
      // =========================================================================
      if (!actRow.hasPhysicalDelivery) {
        if (actRow.currentLesson >= triggerLesson) {
          // Já está na aula do gatilho ou acima e não tem apostila -> Demanda Imediata Mês 1
          scheduleDemand(
            cleanSubj,
            1,
            0,
            'imediato',
            'atual',
            actRow.currentLesson,
            totalLessons,
            actRow.hasPhysicalDelivery,
            false,
            validReliableNext
          );
        } else {
          // Está antes do gatilho (ex: aula 1 a 3) -> atinge gatilho em algumas semanas
          const lessonsToTrigger = triggerLesson - actRow.currentLesson;
          const weeksToTrigger = Math.max(1, Math.ceil(lessonsToTrigger / lessonsPerWeek));
          const monthOfTrigger = Math.min(horizonMonths, Math.max(1, Math.ceil(weeksToTrigger / 4)));
          scheduleDemand(
            cleanSubj,
            monthOfTrigger,
            weeksToTrigger,
            'projetado',
            'atual',
            actRow.currentLesson,
            totalLessons,
            actRow.hasPhysicalDelivery,
            false,
            validReliableNext
          );
        }
      }

      // =========================================================================
      // CICLO 2: APOSTILA DA PRÓXIMA MATÉRIA (Máximo 2 apostilas: Atual + Próxima)
      // Regra estrita: projeta SOMENTE quando houver fonte confiável (Controle
      // Pedagógico, coluna Próxima Matéria ou seleção manual). Remove qualquer chute.
      // =========================================================================
      const hasUpcomingSubjects =
        unstartedRows.length > 0 ||
        Boolean(explicitRowNext) ||
        Boolean(pedNext) ||
        Boolean(userCustom) ||
        remainingCount > 0;

      if (hasUpcomingSubjects) {
        if (!validReliableNext) {
          studentsMissingNextSubject.add(studentKey);
        } else if (!scheduledProximaForTrack.has(normalizeText(validReliableNext))) {
          const weeksToFinishCurrent = Math.max(0, Math.ceil(remainingLessonsInSubject / lessonsPerWeek));
          const weeksToTriggerNext = weeksToFinishCurrent + Math.max(1, Math.ceil(triggerLesson / lessonsPerWeek));
          const monthOfNext = Math.ceil(weeksToTriggerNext / 4);

          if (monthOfNext >= 1 && monthOfNext <= horizonMonths) {
            const nextCourseInfo = resolveCourseTotalLessons(validReliableNext, coursesConfig);
            scheduledProximaForTrack.add(normalizeText(validReliableNext));

            scheduleDemand(
              validReliableNext,
              monthOfNext,
              weeksToTriggerNext,
              'projetado',
              'proxima',
              1,
              nextCourseInfo.totalLessons,
              false,
              isCustomNext,
              validReliableNext
            );
          }
        }
      }
    });
  });

  // Constrói resumos mensais com totais e contagem de alunos únicos por mês
  let grandTotalWorkbooks = 0;
  const monthlySummaries: ForecastMonthlySummary[] = monthLabels.map((m) => {
    const slot = monthlyCounts[m.index];
    grandTotalWorkbooks += slot.count;

    const subjectsBreakdown = Object.entries(slot.subjects)
      .map(([subject, count]) => ({ subject, count }))
      .sort((a, b) => b.count - a.count);

    return {
      monthIndex: m.index,
      monthLabel: `${m.label} (${m.relativeLabel})`,
      totalWorkbooks: slot.count,
      uniqueStudentsCount: slot.students.size,
      subjectsBreakdown,
    };
  });

  // Constrói detalhamento semanal do Mês 1 (Semanas 0, 1, 2, 3 e 4)
  const month1Items = forecastItems.filter((it) => it.estimatedMonthIndex === 1);

  const weeklyDefinitions: {
    week: 0 | 1 | 2 | 3 | 4;
    label: string;
    shortLabel: string;
    timeframe: string;
  }[] = [
    {
      week: 0,
      label: 'Imediato (Hoje)',
      shortLabel: 'Hoje',
      timeframe: 'Aulas já no gatilho',
    },
    {
      week: 1,
      label: 'Em 1 semana (~7 dias)',
      shortLabel: '1 sem',
      timeframe: 'Próximos 7 dias',
    },
    {
      week: 2,
      label: 'Em 2 semanas (~14 dias)',
      shortLabel: '2 sem',
      timeframe: '8 a 14 dias (Quinzena)',
    },
    {
      week: 3,
      label: 'Em 3 semanas (~21 dias)',
      shortLabel: '3 sem',
      timeframe: '15 a 21 dias',
    },
    {
      week: 4,
      label: 'Em 4 semanas (~28 dias)',
      shortLabel: '4 sem',
      timeframe: '22 a 28 dias (Fim do Mês)',
    },
  ];

  let runningCumulativeWorkbooks = 0;
  const runningCumulativeStudents = new Set<string>();

  const weeklyBreakdownMonth1: WeeklyDemandSummary[] = weeklyDefinitions.map((wDef) => {
    // Alunos nesta semana específica
    const weekItems = month1Items.filter((it) => {
      if (wDef.week === 0) return it.weeksUntilNextOrder === 0;
      if (wDef.week === 4) return it.weeksUntilNextOrder >= 4;
      return it.weeksUntilNextOrder === wDef.week;
    });

    const uniqueStudentsInWeek = new Set(weekItems.map((it) => it.studentName.toLowerCase())).size;

    // Matérias mais demandadas nesta semana
    const subjectsMap = new Map<string, number>();
    weekItems.forEach((it) => {
      subjectsMap.set(it.subjectName, (subjectsMap.get(it.subjectName) || 0) + 1);
    });
    const subjectsBreakdown = Array.from(subjectsMap.entries())
      .map(([subject, count]) => ({ subject, count }))
      .sort((a, b) => b.count - a.count);

    // Acumulado
    runningCumulativeWorkbooks += weekItems.length;
    weekItems.forEach((it) => runningCumulativeStudents.add(it.studentName.toLowerCase()));

    return {
      week: wDef.week,
      label: wDef.label,
      shortLabel: wDef.shortLabel,
      timeframe: wDef.timeframe,
      totalWorkbooks: weekItems.length,
      uniqueStudentsCount: uniqueStudentsInWeek,
      cumulativeWorkbooks: runningCumulativeWorkbooks,
      cumulativeStudentsCount: runningCumulativeStudents.size,
      subjectsBreakdown,
    };
  });

  const detectedPedControl =
    Boolean(hasPedagogicalControl) ||
    hasExplicitNextInRows ||
    Boolean(contractNextSubjectMap && contractNextSubjectMap.size > 0) ||
    Boolean(studentNextSubjectMap && studentNextSubjectMap.size > 0);

  return {
    forecastItems,
    monthlySummaries,
    uniqueStudentsCount: uniqueStudentsGlobal.size,
    totalWorkbooksCount: grandTotalWorkbooks,
    issues,
    historicalExcludedCount,
    historicalExcludedItems,
    weeklyBreakdownMonth1,
    hasPedagogicalControl: detectedPedControl,
    studentsMissingNextSubjectCount: studentsMissingNextSubject.size,
  };
}
