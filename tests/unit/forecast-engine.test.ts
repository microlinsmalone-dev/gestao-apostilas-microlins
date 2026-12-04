import { describe, it, expect } from 'vitest';
import {
  isValidForecastSubject,
  resolveCourseTotalLessons,
  computeStudentsForecast,
  getDefaultCourseDurations,
  ALLOWED_SPECIAL_SUBJECTS,
  resolveNextSequentialSubject,
} from '../../lib/domain/forecast-engine';
import { buildPedagogicalScheduleAnalysis } from '../../lib/importers';

describe('Motor de Previsão de Apostilas & Cronograma de Compras', () => {
  it('deve validar matérias com código numérico e higienizar prefixo', () => {
    const res1 = isValidForecastSubject('161870_Word 2021');
    expect(res1.valid).toBe(true);
    expect(res1.cleanName).toBe('Word 2021');

    const res2 = isValidForecastSubject('161869_Windows 11');
    expect(res2.valid).toBe(true);
    expect(res2.cleanName).toBe('Windows 11');
  });

  it('deve rejeitar cursos descontinuados sem prefixo e ignorar digitação/inglês', () => {
    const resYoutuber = isValidForecastSubject('Youtuber');
    expect(resYoutuber.valid).toBe(false);

    const resDigitacao = isValidForecastSubject('161880_Digitação');
    expect(resDigitacao.valid).toBe(false);

    const resIngles = isValidForecastSubject('161890_Inglês');
    expect(resIngles.valid).toBe(false);
  });

  it('deve permitir matérias comportamentais mesmo sem código numérico', () => {
    ALLOWED_SPECIAL_SUBJECTS.forEach((subj) => {
      const res = isValidForecastSubject(subj);
      expect(res.valid).toBe(true);
    });
  });

  it('deve aplicar as durações de cursos das exceções conhecidas da Microlins', () => {
    const catalog = getDefaultCourseDurations();

    expect(resolveCourseTotalLessons('Robótica - Módulo I', catalog).totalLessons).toBe(24);
    expect(resolveCourseTotalLessons('Robótica - Módulo II', catalog).totalLessons).toBe(24);
    expect(resolveCourseTotalLessons('Desenvolvimento de Games', catalog).totalLessons).toBe(24);
    expect(resolveCourseTotalLessons('Desenvolvimento de Games 3D - Módulo I', catalog).totalLessons).toBe(24);
    expect(resolveCourseTotalLessons('Desenvolvimento de Games 3D - Módulo II', catalog).totalLessons).toBe(16);
    expect(resolveCourseTotalLessons('Lógica de Programação', catalog).totalLessons).toBe(12);
    expect(resolveCourseTotalLessons('Google Adwords', catalog).totalLessons).toBe(8);
    expect(resolveCourseTotalLessons('Redes - Cabeamento e Infraestrutura', catalog).totalLessons).toBe(13);
    expect(resolveCourseTotalLessons('Redes - Lógica e Estruturação', catalog).totalLessons).toBe(12);
    expect(resolveCourseTotalLessons('Redes - Tecnologias Wireless', catalog).totalLessons).toBe(8);

    // Duração padrão para cursos comuns
    expect(resolveCourseTotalLessons('Word 2021', catalog).totalLessons).toBe(16);
    expect(resolveCourseTotalLessons('Curso Desconhecido X', catalog).totalLessons).toBe(16);
  });

  it('deve calcular a previsão cronológica para alunos no ritmo padrão (2x/semana) e especiais (4x/semana)', () => {
    const catalog = getDefaultCourseDurations();
    const mockStudents = [
      {
        studentName: 'Aluno Imediato',
        rawSubjectName: '161870_Word 2021',
        currentLesson: 5, // >= 4 (gatilho) e sem entrega física
        physicalDelivery: 'Não',
        remainingSubjectsCount: 2,
      },
      {
        studentName: 'Aluno Projetado Padrão',
        rawSubjectName: '161870_Word 2021',
        currentLesson: 1, // aula 1, gatilho 4 -> faltam 3 aulas. Com 2 aulas/sem, semana 2 (Mês 1)
        physicalDelivery: 'Não',
        remainingSubjectsCount: 2,
      },
      {
        studentName: 'Aluno Especial Rápido',
        rawSubjectName: '161870_Robótica - Módulo I',
        currentLesson: 20, // faltam 4 aulas para acabar a matéria de 24 aulas
        physicalDelivery: 'Sim', // já tem dessa, precisará da PRÓXIMA matéria vinda do Controle Pedagógico
        nextSubject: 'Robótica - Módulo II',
        remainingSubjectsCount: 1,
      },
    ];

    const frequencyConfigs = {
      'aluno especial rapido': 4, // 4 aulas por semana!
    };

    const result = computeStudentsForecast({
      rawOrProcessedItems: mockStudents,
      coursesConfig: catalog,
      frequencyConfigs,
      triggerLesson: 4,
      horizonMonths: 4,
      hasPedagogicalControl: true,
    });

    // 3 alunos únicos no período
    expect(result.uniqueStudentsCount).toBe(3);
    // Apenas Aluno Imediato e Aluno Projetado Padrão (Atual) + Aluno Especial Rápido (Próxima via Controle Pedagógico)
    expect(result.forecastItems.length).toBe(3);

    // Aluno imediato no Mês 1
    const imediato = result.forecastItems.find(
      (i) => i.studentName === 'Aluno Imediato' && i.stage === 'atual'
    );
    expect(imediato?.status).toBe('imediato');
    expect(imediato?.estimatedMonthIndex).toBe(1);

    // Aluno projetado padrão
    const projetado = result.forecastItems.find(
      (i) => i.studentName === 'Aluno Projetado Padrão' && i.stage === 'atual'
    );
    expect(projetado?.status).toBe('projetado');
    expect(projetado?.lessonsPerWeek).toBe(2);
    expect(projetado?.isSpecial).toBe(false);

    // Aluno especial rápido
    const especial = result.forecastItems.find(
      (i) => i.studentName === 'Aluno Especial Rápido'
    );
    expect(especial?.lessonsPerWeek).toBe(4);
    expect(especial?.isSpecial).toBe(true);

    // Verifica que o resumo mensal tem 4 meses e distribui demandas
    expect(result.monthlySummaries.length).toBe(4);
    expect(result.monthlySummaries[0].totalWorkbooks).toBeGreaterThan(0);
    expect(result.totalWorkbooksCount).toBeGreaterThan(0);

    // REGRA DE NEGÓCIO: APENAS MATÉRIA ATUAL E PRÓXIMA MATÉRIA
    // 1. Nenhuma matéria com stage 'futura' pode ser gerada
    const hasFutura = result.forecastItems.some((i: any) => i.stage === 'futura');
    expect(hasFutura).toBe(false);

    // 2. Todos os itens gerados devem ser estritamente 'atual' ou 'proxima'
    result.forecastItems.forEach((item) => {
      expect(['atual', 'proxima']).toContain(item.stage);
    });

    // 3. Nenhum aluno deve ter mais de 2 demandas no período
    const studentDemandsMap = new Map<string, number>();
    result.forecastItems.forEach((item) => {
      studentDemandsMap.set(item.studentName, (studentDemandsMap.get(item.studentName) || 0) + 1);
    });
    studentDemandsMap.forEach((count) => {
      expect(count).toBeLessThanOrEqual(2);
    });

    // 4. Aluno Especial Rápido que cursava Robótica - Módulo I deve ter como próxima matéria Robótica - Módulo II
    const especialNext = result.forecastItems.find(
      (i) => i.studentName === 'Aluno Especial Rápido' && i.stage === 'proxima'
    );
    expect(especialNext?.subjectName).toBe('Robótica - Módulo II');
  });

  it('deve resolver a próxima matéria sequencial lógica (Módulo I -> Módulo II)', () => {
    const catalog = getDefaultCourseDurations();

    expect(
      resolveNextSequentialSubject('Assistente Administrativo e Rotinas Administrativas - Módulo I', catalog)
    ).toBe('Assistente Administrativo e Rotinas Administrativas - Módulo II');

    expect(
      resolveNextSequentialSubject('Adobe Photoshop - Creative Cloud - Módulo I', catalog)
    ).toBe('Adobe Photoshop - Creative Cloud - Módulo II');

    expect(
      resolveNextSequentialSubject('Robótica - Módulo I', catalog)
    ).toBe('Robótica - Módulo II');

    // Cursos sem numeração de módulo retornam null
    expect(resolveNextSequentialSubject('Excel 2021', catalog)).toBeNull();
    expect(resolveNextSequentialSubject('Word 2021', catalog)).toBeNull();
  });

  it('deve agrupar contratos com múltiplas matérias, não explodir não iniciadas e não chutar próxima matéria sem Controle Pedagógico', () => {
    const catalog = getDefaultCourseDurations();
    // Simula 1 aluno que possui 6 matérias no contrato do pacote (como ocorre no relatório real)
    const mockStudentMultiRows = [
      {
        studentName: 'Douglas Henrique',
        rawSubjectName: '161860_CorelDraw Graphics Suite - Módulo II',
        currentLesson: 14,
        startDate: '2026-02-01', // Iniciada
        physicalDelivery: 'Sim', // Já entregue
      },
      {
        studentName: 'Douglas Henrique',
        rawSubjectName: '161884_Adobe Illustrator - Creative Cloud',
        currentLesson: 10,
        startDate: '2026-03-01', // Iniciada
        physicalDelivery: 'Não', // Demanda imediata
      },
      {
        studentName: 'Douglas Henrique',
        rawSubjectName: '161873_Internet e Outlook',
        currentLesson: 1,
        startDate: '', // NÃO iniciada (na fila da grade)
        physicalDelivery: 'Não',
      },
      {
        studentName: 'Douglas Henrique',
        rawSubjectName: '161876_Internet, Redes Sociais e Aplicativos',
        currentLesson: 1,
        startDate: '', // NÃO iniciada
        physicalDelivery: 'Não',
      },
      {
        studentName: 'Douglas Henrique',
        rawSubjectName: '161871_Excel 2021',
        currentLesson: 1,
        startDate: '', // NÃO iniciada
        physicalDelivery: 'Não',
      },
      {
        studentName: 'Douglas Henrique',
        rawSubjectName: '161870_Word 2021',
        currentLesson: 1,
        startDate: '', // NÃO iniciada
        physicalDelivery: 'Não',
      },
    ];

    // 1. Sem Controle Pedagógico -> gera SOMENTE a 1ª apostila (Matéria Atual: Illustrator)
    const resultWithoutPed = computeStudentsForecast({
      rawOrProcessedItems: mockStudentMultiRows,
      coursesConfig: catalog,
      frequencyConfigs: {},
      triggerLesson: 4,
      horizonMonths: 4,
    });

    expect(resultWithoutPed.uniqueStudentsCount).toBe(1);
    expect(resultWithoutPed.hasPedagogicalControl).toBe(false);
    expect(resultWithoutPed.forecastItems.length).toBe(1);
    expect(resultWithoutPed.forecastItems[0].stage).toBe('atual');
    expect(resultWithoutPed.forecastItems[0].subjectName).toBe('Adobe Illustrator - Creative Cloud');

    // 2. Com Controle Pedagógico informando a próxima matéria -> gera as 2 apostilas (Atual + Próxima)
    const pedNextMap = new Map<string, string>();
    pedNextMap.set('douglas henrique', 'Internet e Outlook');

    const result = computeStudentsForecast({
      rawOrProcessedItems: mockStudentMultiRows,
      coursesConfig: catalog,
      frequencyConfigs: {},
      triggerLesson: 4,
      horizonMonths: 4,
      studentNextSubjectMap: pedNextMap,
      hasPedagogicalControl: true,
    });

    const m1Items = result.forecastItems.filter((i) => i.estimatedMonthIndex === 1 && i.status === 'imediato');
    expect(m1Items.length).toBe(1);
    expect(m1Items[0].subjectName).toBe('Adobe Illustrator - Creative Cloud');

    const proximaItems = result.forecastItems.filter((i) => i.stage === 'proxima');
    expect(proximaItems.length).toBe(1);
    expect(proximaItems[0].subjectName).toBe('Internet e Outlook');

    // As outras matérias da grade (Excel, Word) NÃO devem gerar demandas simultâneas
    const hasWord = result.forecastItems.some((i) => i.subjectName.includes('Word'));
    expect(hasWord).toBe(false);
  });

  it('deve sincronizar e filtrar matérias ignoradas das configurações (ex: Annual Book 2) sem gerar falso alerta de pendência', () => {
    const catalog = getDefaultCourseDurations();
    const mockStudents = [
      {
        studentName: 'Ana Beatriz Santos Nogueira',
        rawSubjectName: 'Annual Book 2',
        currentLesson: 4,
        physicalDelivery: 'Não',
      },
      {
        studentName: 'NICOLY SIQUEIRA LIMA',
        rawSubjectName: 'Annual Book 2 - Part A',
        currentLesson: 4,
        physicalDelivery: 'Não',
      },
      {
        studentName: 'Aluno Valido',
        rawSubjectName: '161870_Word 2021',
        currentLesson: 4,
        physicalDelivery: 'Não',
      },
    ];

    const ignoredSubjects = [
      'Digitação',
      'Annual Book 2',
      'Annual Book 2 - Parte A',
      'Annual Book 2 - Parte B',
    ];

    const result = computeStudentsForecast({
      rawOrProcessedItems: mockStudents,
      coursesConfig: catalog,
      frequencyConfigs: {},
      triggerLesson: 4,
      horizonMonths: 4,
      ignoredSubjects,
    });

    // Ana Beatriz e Nicoly não devem gerar demanda de apostila
    expect(result.uniqueStudentsCount).toBe(1);
    expect(result.forecastItems.length).toBe(1);
    expect(result.forecastItems[0].studentName).toBe('Aluno Valido');

    // NENHUMA pendência deve ser gerada para Annual Book 2 ou Annual Book 2 - Part A!
    expect(result.issues.length).toBe(0);
  });

  it('deve alterar a frequência semanal de alunos com nomes acentuados como JOÃO LUCAS DELLA COLETTA e suportar ritmo personalizado', () => {
    const catalog = getDefaultCourseDurations();
    const mockStudents = [
      {
        studentName: 'JOÃO LUCAS DELLA COLETTA',
        rawSubjectName: 'Robótica - Módulo II',
        currentLesson: 4,
        physicalDelivery: 'Não',
      },
      {
        studentName: 'Aluno Personalizado 3x',
        rawSubjectName: '161870_Word 2021',
        currentLesson: 2,
        physicalDelivery: 'Não',
      },
    ];

    // Frequências indexadas por texto normalizado
    const frequencyConfigs = {
      'joao lucas della coletta': 4,
      'aluno personalizado 3x': 3,
    };

    const result = computeStudentsForecast({
      rawOrProcessedItems: mockStudents,
      coursesConfig: catalog,
      frequencyConfigs,
      triggerLesson: 4,
      horizonMonths: 4,
    });

    const joao = result.forecastItems.find((i) => i.studentName === 'JOÃO LUCAS DELLA COLETTA');
    expect(joao).toBeDefined();
    expect(joao?.lessonsPerWeek).toBe(4);
    expect(joao?.isSpecial).toBe(true);

    const personalizado = result.forecastItems.find((i) => i.studentName === 'Aluno Personalizado 3x');
    expect(personalizado).toBeDefined();
    expect(personalizado?.lessonsPerWeek).toBe(3);
    expect(personalizado?.isSpecial).toBe(true);
  });

  it('deve separar formações e contratos distintos para alunos com múltiplos contratos como CALEB JOSUÉ MEDRADO MAMANI', () => {
    const catalog = getDefaultCourseDurations();
    const mockCalebMultiContract = [
      // Contrato 1: Informática
      {
        studentName: 'CALEB JOSUÉ MEDRADO MAMANI',
        contractNumber: '501001',
        courseName: '26760_INFORMÁTICA ESSENCIAL [DINÂMICA]',
        rawSubjectName: '161876_Internet, Redes Sociais e Aplicativos',
        currentLesson: 8,
        startDate: '2026-02-01',
        physicalDelivery: 'Sim', // já tem dessa
      },
      {
        studentName: 'CALEB JOSUÉ MEDRADO MAMANI',
        contractNumber: '501001',
        courseName: '26760_INFORMÁTICA ESSENCIAL [DINÂMICA]',
        rawSubjectName: '161871_Excel 2021',
        currentLesson: 1,
        startDate: '', // não iniciada
        physicalDelivery: 'Não',
      },
      // Contrato 2: Games
      {
        studentName: 'CALEB JOSUÉ MEDRADO MAMANI',
        contractNumber: '501002',
        courseName: '26801_DESENVOLVIMENTO DE GAMES [DINÂMICA]',
        rawSubjectName: '161857_Adobe Photoshop - Creative Cloud - Módulo I',
        currentLesson: 10,
        startDate: '2026-02-01',
        physicalDelivery: 'Sim', // já tem dessa
      },
      {
        studentName: 'CALEB JOSUÉ MEDRADO MAMANI',
        contractNumber: '501002',
        courseName: '26801_DESENVOLVIMENTO DE GAMES [DINÂMICA]',
        rawSubjectName: '161858_Adobe Photoshop - Creative Cloud - Módulo II',
        currentLesson: 1,
        startDate: '', // não iniciada
        physicalDelivery: 'Não',
      },
    ];

    const contractNextSubjectMap = new Map<string, string>();
    contractNextSubjectMap.set('501001', 'Excel 2021');
    contractNextSubjectMap.set('501002', 'Adobe Photoshop - Creative Cloud - Módulo II');

    const result = computeStudentsForecast({
      rawOrProcessedItems: mockCalebMultiContract,
      coursesConfig: catalog,
      frequencyConfigs: {},
      triggerLesson: 4,
      horizonMonths: 4,
      contractNextSubjectMap,
      hasPedagogicalControl: true,
    });

    // Caleb conta como 1 único aluno na escola
    expect(result.uniqueStudentsCount).toBe(1);

    // Deve ter previsão para a próxima matéria de Informática E para a próxima matéria de Games
    const proximaInformatica = result.forecastItems.find(
      (i) => i.courseName === 'INFORMÁTICA ESSENCIAL' && i.stage === 'proxima'
    );
    expect(proximaInformatica).toBeDefined();
    expect(proximaInformatica?.subjectName).toBe('Excel 2021');

    const proximaGames = result.forecastItems.find(
      (i) => i.courseName === 'DESENVOLVIMENTO DE GAMES' && i.stage === 'proxima'
    );
    expect(proximaGames).toBeDefined();
    expect(proximaGames?.subjectName).toBe('Adobe Photoshop - Creative Cloud - Módulo II');
  });

  it('deve suprimir demanda imediata quando o par Aluno + Matéria já consta no histórico de pedidos (excludeHistorical: true)', () => {
    const catalog = getDefaultCourseDurations();
    const mockStudent = [
      {
        studentName: 'MARIA SILVA SANTOS',
        courseName: 'INFORMÁTICA ESSENCIAL',
        rawSubjectName: '161870_Word 2021',
        currentLesson: 6, // >= 4 (gatilho), geraria demanda imediata no Mês 1
        physicalDelivery: 'Não',
        remainingSubjectsCount: 3,
      },
    ];

    const historicalMap = new Map<string, string>();
    historicalMap.set('maria silva santos|||word 2021', 'Pedido 2026-10 - Outubro (Educador: Malone)');

    // 1. Com excludeHistorical: true (padrão)
    const resultExcluded = computeStudentsForecast({
      rawOrProcessedItems: mockStudent,
      coursesConfig: catalog,
      frequencyConfigs: {},
      triggerLesson: 4,
      horizonMonths: 4,
      historicalMap,
      excludeHistorical: true,
    });

    // Demanda da matéria atual (Word 2021) foi suprimida
    const wordDemand = resultExcluded.forecastItems.find(
      (i) => i.studentName === 'MARIA SILVA SANTOS' && i.subjectName === 'Word 2021'
    );
    expect(wordDemand).toBeUndefined();
    expect(resultExcluded.historicalExcludedCount).toBe(1);
    expect(resultExcluded.historicalExcludedItems[0].orderTitle).toBe('Pedido 2026-10 - Outubro (Educador: Malone)');

    // 2. Com excludeHistorical: false
    const resultIncluded = computeStudentsForecast({
      rawOrProcessedItems: mockStudent,
      coursesConfig: catalog,
      frequencyConfigs: {},
      triggerLesson: 4,
      horizonMonths: 4,
      historicalMap,
      excludeHistorical: false,
    });

    const wordDemandIncluded = resultIncluded.forecastItems.find(
      (i) => i.studentName === 'MARIA SILVA SANTOS' && i.subjectName === 'Word 2021'
    );
    expect(wordDemandIncluded).toBeDefined();
    expect(wordDemandIncluded?.isHistoricalDuplicate).toBe(true);
    expect(wordDemandIncluded?.historicalMatchOrderTitle).toBe('Pedido 2026-10 - Outubro (Educador: Malone)');
    expect(resultIncluded.historicalExcludedCount).toBe(0);
  });

  it('deve calcular o detalhamento semanal do Mês 1 discriminando demandas em 1, 2 e 3 semanas e acumulado', () => {
    const catalog = getDefaultCourseDurations();
    const mockStudentsWeekly = [
      {
        studentName: 'Aluno Imediato Hoje',
        courseName: 'INFORMÁTICA ESSENCIAL',
        rawSubjectName: '161870_Word 2021',
        currentLesson: 5, // >= 4 (gatilho) -> Semana 0 (Imediato)
        physicalDelivery: 'Não',
        remainingSubjectsCount: 2,
      },
      {
        studentName: 'Aluno Semana 1',
        courseName: 'INFORMÁTICA ESSENCIAL',
        rawSubjectName: '161870_Word 2021',
        currentLesson: 3, // falta 1 aula para gatilho 4. Com 2x/sem -> 1 semana
        physicalDelivery: 'Não',
        remainingSubjectsCount: 2,
      },
      {
        studentName: 'Aluno Semana 2',
        courseName: 'INFORMÁTICA ESSENCIAL',
        rawSubjectName: '161871_Excel 2021',
        currentLesson: 1, // faltam 3 aulas para gatilho 4. Com 2x/sem -> ceil(3/2) = 2 semanas
        physicalDelivery: 'Não',
        remainingSubjectsCount: 2,
      },
      {
        studentName: 'Aluno Semana 3',
        courseName: 'INFORMÁTICA ESSENCIAL',
        rawSubjectName: '161872_PowerPoint 2021',
        currentLesson: 1, // faltam 3 aulas. Com 1x/sem -> ceil(3/1) = 3 semanas
        physicalDelivery: 'Não',
        remainingSubjectsCount: 2,
      },
    ];

    const frequencyConfigs = {
      'aluno semana 3': 1, // 1 aula por semana
    };

    const result = computeStudentsForecast({
      rawOrProcessedItems: mockStudentsWeekly,
      coursesConfig: catalog,
      frequencyConfigs,
      triggerLesson: 4,
      horizonMonths: 4,
    });

    expect(result.weeklyBreakdownMonth1).toBeDefined();
    expect(result.weeklyBreakdownMonth1.length).toBe(5);

    const w0 = result.weeklyBreakdownMonth1.find((w) => w.week === 0);
    const w1 = result.weeklyBreakdownMonth1.find((w) => w.week === 1);
    const w2 = result.weeklyBreakdownMonth1.find((w) => w.week === 2);
    const w3 = result.weeklyBreakdownMonth1.find((w) => w.week === 3);

    expect(w0?.totalWorkbooks).toBe(1);
    expect(w0?.cumulativeWorkbooks).toBe(1);

    expect(w1?.totalWorkbooks).toBe(1);
    expect(w1?.cumulativeWorkbooks).toBe(2); // Imediato + Semana 1 = 2

    expect(w2?.totalWorkbooks).toBe(1);
    expect(w2?.cumulativeWorkbooks).toBe(3); // Imediato + Sem 1 + Sem 2 = 3

    expect(w3?.totalWorkbooks).toBe(1);
    expect(w3?.cumulativeWorkbooks).toBe(4); // Imediato + Sem 1 + Sem 2 + Sem 3 = 4
  });

  describe('Previsão de Próxima Matéria (Ciclo 2) e Sobrescrita Personalizada (ex: Henry Pereira Roca)', () => {
    const catalog = getDefaultCourseDurations();

    // Grade do aluno Henry Pereira Roca com 10 matérias de Capacitação
    const henryRows = [
      {
        studentName: 'HENRY PEREIRA ROCA',
        courseName: '26810_CAPACITAÇÃO [DINÂMICA]',
        rawSubjectName: '161869_Windows 11',
        currentLesson: 12, // Matéria atual em andamento (total 16 aulas)
        startDate: '2026-10-03',
        physicalDelivery: 'Sim',
      },
      {
        studentName: 'HENRY PEREIRA ROCA',
        courseName: '26810_CAPACITAÇÃO [DINÂMICA]',
        rawSubjectName: '161870_Word 2021',
        currentLesson: 1, // Não iniciada na ordem padrão do sistema
        physicalDelivery: 'Não',
      },
      {
        studentName: 'HENRY PEREIRA ROCA',
        courseName: '26810_CAPACITAÇÃO [DINÂMICA]',
        rawSubjectName: '910_Desenvolvimento de Games',
        currentLesson: 1, // Não iniciada
        physicalDelivery: 'Não',
      },
    ];

    it('NÃO deve projetar Word pela ordem da Entrega de Apostila nem chutar Módulo I -> II quando não houver Controle Pedagógico', () => {
      const rowsComModulo1 = [
        ...henryRows,
        {
          studentName: 'ALUNO ROBOTICA SEM CONTROLE',
          courseName: 'ROBÓTICA',
          rawSubjectName: '889_Robótica - Módulo I',
          currentLesson: 20,
          startDate: '2026-10-03',
          physicalDelivery: 'Sim',
        },
      ];

      const res = computeStudentsForecast({
        rawOrProcessedItems: rowsComModulo1,
        coursesConfig: catalog,
        frequencyConfigs: { 'henry pereira roca': 2, 'aluno robotica sem controle': 4 },
      });

      const henryProxima = res.forecastItems.find(
        (i) => i.studentName === 'HENRY PEREIRA ROCA' && i.stage === 'proxima'
      );
      const roboticaProxima = res.forecastItems.find(
        (i) => i.studentName === 'ALUNO ROBOTICA SEM CONTROLE' && i.stage === 'proxima'
      );

      expect(res.hasPedagogicalControl).toBe(false);
      expect(henryProxima).toBeUndefined();
      expect(roboticaProxima).toBeUndefined();
      expect(res.studentsMissingNextSubjectCount).toBeGreaterThanOrEqual(1);
    });

    it('NÃO deve chutar próxima matéria quando o Controle Pedagógico trouxer Próxima Matéria vazia ou "-"', () => {
      const pedAnalysis = buildPedagogicalScheduleAnalysis([
        {
          Aluno: 'HENRY PEREIRA ROCA',
          Contrato: '5130872',
          'Próxima Matéria': '-',
        },
      ]);

      const contractNextSubjectMap = new Map<string, string>();
      const studentNextSubjectMap = new Map<string, string>();
      pedAnalysis.byContract.forEach((entry, cNum) => {
        if (entry.nextSubject) contractNextSubjectMap.set(cNum, entry.nextSubject);
      });
      pedAnalysis.byName.forEach((entry, sName) => {
        if (entry.nextSubject) studentNextSubjectMap.set(sName, entry.nextSubject);
      });

      const res = computeStudentsForecast({
        rawOrProcessedItems: henryRows,
        coursesConfig: catalog,
        frequencyConfigs: { 'henry pereira roca': 2 },
        contractNextSubjectMap,
        studentNextSubjectMap,
        hasPedagogicalControl: true,
      });

      const henryProxima = res.forecastItems.find(
        (i) => i.studentName === 'HENRY PEREIRA ROCA' && i.stage === 'proxima'
      );
      expect(henryProxima).toBeUndefined();
      expect(res.hasPedagogicalControl).toBe(true);
      expect(res.studentsMissingNextSubjectCount).toBe(1);
    });

    it('deve respeitar a seleção personalizada (customNextSubjects) e projetar Desenvolvimento de Games', () => {
      const res = computeStudentsForecast({
        rawOrProcessedItems: henryRows,
        coursesConfig: catalog,
        frequencyConfigs: { 'henry pereira roca': 2 },
        customNextSubjects: {
          'henry pereira roca': 'Desenvolvimento de Games',
        },
      });

      const proxima = res.forecastItems.find(
        (i) => i.studentName === 'HENRY PEREIRA ROCA' && i.stage === 'proxima'
      );
      expect(proxima).toBeDefined();
      expect(proxima?.subjectName).toBe('Desenvolvimento de Games');
      expect(proxima?.isCustomNextSubject).toBe(true);
    });

    it('deve respeitar a próxima matéria vinda do Controle Pedagógico (studentNextSubjectMap)', () => {
      const pedMap = new Map<string, string>();
      pedMap.set('henry pereira roca', 'Desenvolvimento de Games');

      const res = computeStudentsForecast({
        rawOrProcessedItems: henryRows,
        coursesConfig: catalog,
        frequencyConfigs: { 'henry pereira roca': 2 },
        studentNextSubjectMap: pedMap,
      });

      const proxima = res.forecastItems.find(
        (i) => i.studentName === 'HENRY PEREIRA ROCA' && i.stage === 'proxima'
      );
      expect(proxima).toBeDefined();
      expect(proxima?.subjectName).toBe('Desenvolvimento de Games');
    });

    it('deve projetar Desenvolvimento de Games via Controle Pedagógico (buildPedagogicalScheduleAnalysis) mesmo com apostila atual já entregue', () => {
      // Simula exatamente o cenário do print:
      // Henry na Aula 14 de Windows 11 com Entrega Física = Sim (ausente do pedido atual)
      // e planilha complementar do Controle Pedagógico informando Próxima Matéria = 910_Desenvolvimento de Games
      const rawDeliveryRows = [
        {
          Contrato: '5130872',
          Aluno: 'HENRY PEREIRA ROCA',
          Formação: '26810_CAPACITAÇÃO [DINÂMICA]',
          Matéria: '161869_Windows 11',
          'Status Contrato': 'Ativo',
          'Status Matéria': 'Ativo',
          'Data Início Matéria': '2026-10-03',
          'Aula Atual': 14,
          'Entrega Física': 'Sim',
        },
        {
          Contrato: '5130872',
          Aluno: 'HENRY PEREIRA ROCA',
          Formação: '26810_CAPACITAÇÃO [DINÂMICA]',
          Matéria: '161870_Word 2021',
          'Status Contrato': 'Ativo',
          'Status Matéria': 'Ativo',
          'Aula Atual': 1,
          'Entrega Física': 'Não',
        },
        {
          Contrato: '5130872',
          Aluno: 'HENRY PEREIRA ROCA',
          Formação: '26810_CAPACITAÇÃO [DINÂMICA]',
          Matéria: '910_Desenvolvimento de Games',
          'Status Contrato': 'Ativo',
          'Status Matéria': 'Ativo',
          'Aula Atual': 1,
          'Entrega Física': 'Não',
        },
      ];

      const pedAnalysis = buildPedagogicalScheduleAnalysis([
        {
          Aluno: 'HENRY PEREIRA ROCA',
          Contrato: '5130872',
          'Quantidade Agendamento': 2,
          'Próxima Matéria': '910_Desenvolvimento de Games',
        },
      ]);

      const contractNextSubjectMap = new Map<string, string>();
      const studentNextSubjectMap = new Map<string, string>();
      pedAnalysis.byContract.forEach((entry, cNum) => {
        if (entry.nextSubject) contractNextSubjectMap.set(cNum, entry.nextSubject);
      });
      pedAnalysis.byName.forEach((entry, sName) => {
        if (entry.nextSubject) studentNextSubjectMap.set(sName, entry.nextSubject);
      });

      const res = computeStudentsForecast({
        rawOrProcessedItems: rawDeliveryRows,
        coursesConfig: catalog,
        frequencyConfigs: { 'henry pereira roca': 2 },
        contractNextSubjectMap,
        studentNextSubjectMap,
      });

      const atual = res.forecastItems.find(
        (i) => i.studentName === 'HENRY PEREIRA ROCA' && i.stage === 'atual'
      );
      const proxima = res.forecastItems.find(
        (i) => i.studentName === 'HENRY PEREIRA ROCA' && i.stage === 'proxima'
      );

      // Como Windows 11 já teve Entrega Física = Sim, não gera pedido no ciclo atual
      expect(atual).toBeUndefined();
      // E no ciclo 2 (Próxima), projeta Desenvolvimento de Games em vez de Word 2021
      expect(proxima).toBeDefined();
      expect(proxima?.subjectName).toBe('Desenvolvimento de Games');
    });
  });
});
