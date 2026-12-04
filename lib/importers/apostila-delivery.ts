// ==============================================================================
// GESTÃO DE APOSTILAS - MICROLINS POTIRENDABA
// Importers: lib/importers/apostila-delivery.ts
// Adaptador para o "Relatório de Entrega de Apostila"
// ==============================================================================

import { ImportAdapter, ImportOptions, ImportParseResult } from './types';
import { ProcessedStudentItem } from '../../types';
import { cleanSubject, normalizeText } from '../domain/sanitizer';
import {
  isEligibleContract,
  isEducatorIgnored,
  isSubjectIgnored,
  isLessonInRange,
  isSubjectStatusEligible,
  classifyBolsistaStudent,
  isPrefeituraStudent,
  extractGuardianResponsibleFromRow,
  lookupExternalResponsible,
} from '../domain/filters';
import { createDuplicateFingerprint } from '../domain/duplicates';

export class ApostilaDeliveryImportAdapter implements ImportAdapter {
  canHandle(headers: string[]): boolean {
    const normalized = headers.map(h => normalizeText(h));
    const hasAluno = normalized.includes('aluno');
    const hasStatusContrato = normalized.includes('status contrato');
    const hasMateria = normalized.some(h => h.includes('materia'));
    const hasAulaAtual = normalized.some(h => h.includes('aula atual'));
    return hasAluno && hasStatusContrato && hasMateria && hasAulaAtual;
  }

  parse(rawRows: Record<string, unknown>[], options: ImportOptions): ImportParseResult {
    const eligibleItems: ProcessedStudentItem[] = [];
    const prefeituraItems: ProcessedStudentItem[] = [];
    let filteredEducators = 0;
    let filteredSubjects = 0;
    let filteredContracts = 0;
    let filteredLessons = 0;
    let filteredBolsistasPrefeitura = 0;

    const minLesson = typeof options.lessonMin === 'number' ? options.lessonMin : 2;
    const maxLesson = typeof options.lessonMax === 'number' ? options.lessonMax : 6;
    const allLessons = options.allLessons ?? false;

    // Pré-indexação por aluno e contrato para classificação de Bolsista Prefeitura vs Regular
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

    rawRows.forEach((row) => {
      const getVal = (keyName: string): string => {
        const found = Object.keys(row).find(k => normalizeText(k) === normalizeText(keyName));
        return found ? String(row[found] ?? '').trim() : '';
      };
      const aluno = getVal('Aluno');
      const mat = getVal('Matéria') || getVal('Materia');
      const contrato = getVal('Contrato').replace(/\.0$/, '');
      const resp = extractGuardianResponsibleFromRow(row);

      if (aluno) {
        const sKey = normalizeText(aluno);
        const cKey = contrato ? `${sKey}:::${normalizeText(contrato)}` : '';

        if (mat) {
          const sList = studentSubjectsMap.get(sKey) || [];
          sList.push(mat);
          studentSubjectsMap.set(sKey, sList);

          if (cKey) {
            const cList = contractSubjectsMap.get(cKey) || [];
            cList.push(mat);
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

    rawRows.forEach((row, index) => {
      // Busca flexível de propriedades por chave normalizada
      const getVal = (keyName: string): string => {
        const found = Object.keys(row).find(k => normalizeText(k) === normalizeText(keyName));
        return found ? String(row[found] ?? '').trim() : '';
      };

      const aluno = getVal('Aluno');
      const materiaBruta = getVal('Matéria') || getVal('Materia');
      const statusMateria = getVal('Status Matéria') || getVal('Status Materia') || getVal('Situação Matéria') || getVal('Situacao Materia') || getVal('Status da Matéria') || getVal('Status da Materia');
      const formacao = getVal('Formação') || getVal('Formacao') || getVal('Contrato Curso');
      const statusContrato = getVal('Status Contrato');
      const inadimplente = getVal('Inadimplente');
      const entregaFisica = getVal('Entrega Física') || getVal('Entrega Fisica');
      const tipoContrato = getVal('Tipo Contrato');
      const aulaStr = getVal('Aula Atual');
      const aulaNum = parseFloat(aulaStr) || 0;
      // O educador não deve ser obtido de 'Responsável Entrega' (quem liberou/entregou o material)
      // O educador oficial é atribuído exclusivamente via cruzamento com a Análise Base de Contratos
      const responsavelEntrega = getVal('Responsável Entrega') || getVal('Responsavel Entrega') || '';
      const contrato = getVal('Contrato').replace(/\.0$/, '');
      const rawCodigo = getVal('Código Apostila') || getVal('Codigo Apostila');
      const codigoApostilaNorm = rawCodigo && normalizeText(rawCodigo) !== 'nan' ? rawCodigo.trim() : '';

      if (!aluno || !materiaBruta) return;

      // 1. Filtro de Status da Matéria (Apenas 'Ativo' recebe apostila)
      if (!isSubjectStatusEligible(statusMateria)) {
        filteredSubjects++;
        return;
      }

      // Separação automática de alunos da Prefeitura:
      // Qualquer aluno cujo responsável legal ou financeiro contenha 'prefeitura' (independente de Tipo Contrato)
      const sKey = normalizeText(aluno);
      const cKey = contrato ? `${sKey}:::${normalizeText(contrato)}` : '';
      const relevantSubjects = (cKey && contractSubjectsMap.get(cKey)) || studentSubjectsMap.get(sKey) || [materiaBruta];
      const localResponsible = (cKey && contractResponsibleMap.get(cKey)) || studentResponsibleMap.get(sKey) || '';
      const externalResponsible = lookupExternalResponsible(options.externalResponsibleMap, sKey, contrato);
      const responsible = [localResponsible, externalResponsible].filter(Boolean).join(' | ');

      const isPrefeitura = isPrefeituraStudent(responsible);
      const isBolsistaRegular =
        tipoContrato.toLowerCase().includes('bolsista') &&
        classifyBolsistaStudent(relevantSubjects, responsible) === 'regular';

      // Roteamento incondicional para a aba Prefeitura (nunca entra no pedido normal)
      if (isPrefeitura) {
        filteredContracts++;
        filteredBolsistasPrefeitura++;
        const entFisNorm = normalizeText(entregaFisica);
        const jaTemEntregaFisica = entFisNorm === 'sim' || entFisNorm === 's';
        const jaTemCodigo = Boolean(codigoApostilaNorm && codigoApostilaNorm.length > 0);

        if (
          normalizeText(statusContrato) === 'ativo' &&
          !jaTemEntregaFisica &&
          !jaTemCodigo &&
          isLessonInRange(aulaNum, minLesson, maxLesson, allLessons) &&
          !isEducatorIgnored(aluno, options.ignoredEducators) &&
          !isSubjectIgnored(materiaBruta, formacao, options.ignoredSubjects)
        ) {
          const materiaLimpa = cleanSubject(materiaBruta);
          prefeituraItems.push({
            id: `pref_${index + 1}`,
            studentName: aluno,
            studentNameNormalized: normalizeText(aluno),
            subjectName: materiaLimpa,
            subjectNameNormalized: normalizeText(materiaLimpa),
            rawSubjectName: materiaBruta,
            courseName: formacao || 'Convênio Prefeitura',
            educatorName: '',
            contractNumber: contrato,
            currentLesson: aulaNum,
            codigoApostila: codigoApostilaNorm || undefined,
            isOnlyCode: false,
            isBolsistaPrefeitura: true,
            duplicateFingerprint: createDuplicateFingerprint(aluno, materiaLimpa),
            isInternalDuplicate: false,
            isHistoricalDuplicate: false,
            isExcluded: false,
            sourceRowNumber: index + 2,
          });
        }
        return;
      }

      // 1. Filtro de Contrato (exclusões configuráveis para pedido normal)
      const isContractValid = isEligibleContract(
        {
          statusContrato,
          inadimplente,
          entregaFisica,
          tipoContrato,
          isBolsistaPrefeitura: !isBolsistaRegular && tipoContrato.toLowerCase().includes('bolsista'),
        },
        'Ativo',
        'Não',
        'Não',
        options.excludedContractTypes || []
      );

      if (!isContractValid) {
        filteredContracts++;
        return;
      }

      // 2. Filtro de Aula
      if (!isLessonInRange(aulaNum, minLesson, maxLesson, allLessons)) {
        filteredLessons++;
        return;
      }

      // 3. Filtro de Educador
      if (isEducatorIgnored(aluno, options.ignoredEducators)) {
        filteredEducators++;
        return;
      }

      // 4. Filtro de Matéria Ignorada (ex: Digitação)
      if (isSubjectIgnored(materiaBruta, formacao, options.ignoredSubjects)) {
        filteredSubjects++;
        return;
      }

      // Sanitiza matéria
      const materiaLimpa = cleanSubject(materiaBruta);
      const studentNormalized = normalizeText(aluno);
      const subjectNormalized = normalizeText(materiaLimpa);
      const fingerprint = createDuplicateFingerprint(aluno, materiaLimpa);

      // Classifica se o aluno possui apenas código liberado sem entrega física
      const hasValidCode = codigoApostilaNorm.length > 0;
      const entFisNorm = normalizeText(entregaFisica);
      const isOnlyCode = hasValidCode && (entFisNorm === 'nao' || entFisNorm === 'n' || entFisNorm === '');

      eligibleItems.push({
        id: `temp_${index + 1}`,
        studentName: aluno,
        studentNameNormalized: studentNormalized,
        subjectName: materiaLimpa,
        subjectNameNormalized: subjectNormalized,
        rawSubjectName: materiaBruta,
        courseName: formacao,
        educatorName: '', // Preenchido exclusivamente pela Análise Base de Contratos
        contractNumber: contrato,
        currentLesson: aulaNum,
        codigoApostila: codigoApostilaNorm || undefined,
        isOnlyCode,
        duplicateFingerprint: fingerprint,
        isInternalDuplicate: false,
        isHistoricalDuplicate: false,
        isExcluded: false,
        sourceRowNumber: index + 2, // Considerando cabeçalho na linha 1
      });
    });

    return {
      reportType: 'entrega_apostila',
      totalRows: rawRows.length,
      eligibleItems,
      prefeituraItems,
      filteredOutEducatorsCount: filteredEducators,
      filteredOutSubjectsCount: filteredSubjects,
      filteredOutContractsCount: filteredContracts,
      filteredOutLessonsCount: filteredLessons,
      filteredOutBolsistasPrefeituraCount: filteredBolsistasPrefeitura,
    };
  }
}
