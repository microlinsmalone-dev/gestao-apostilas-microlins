import { describe, it, expect } from 'vitest';
import path from 'path';
import fs from 'fs';
import {
  isWindowsOrWordSubject,
  classifyBolsistaStudent,
  isPrefeituraStudent,
  isEligibleContract,
  buildExternalResponsibleMap,
  lookupExternalResponsible,
  extractGuardianResponsibleFromRow,
} from '../../lib/domain/filters';
import {
  parseSpreadsheetBuffer,
  parseSpreadsheetRows,
  buildContractBaseAnalysis,
  parseBaseContratosBuffer,
  buildPedagogicalScheduleAnalysis,
} from '../../lib/importers';
import { computeStudentsForecast, getDefaultCourseDurations } from '../../lib/domain/forecast-engine';
import { buildOrderWorkbook } from '../../lib/export/excel-order-export';

describe('Diferenciação de Bolsistas: Prefeitura vs Regular', () => {
  describe('isWindowsOrWordSubject', () => {
    it('deve identificar módulos de Windows e Word com ou sem prefixo numérico', () => {
      expect(isWindowsOrWordSubject('161869_Windows 11')).toBe(true);
      expect(isWindowsOrWordSubject('Windows 11')).toBe(true);
      expect(isWindowsOrWordSubject('Microsoft Windows 10')).toBe(true);
      expect(isWindowsOrWordSubject('161870_Word 2021')).toBe(true);
      expect(isWindowsOrWordSubject('Word 2021')).toBe(true);
      expect(isWindowsOrWordSubject('Microsoft Word 2016')).toBe(true);
      expect(isWindowsOrWordSubject('Windows')).toBe(true);
      expect(isWindowsOrWordSubject('Word')).toBe(true);
    });

    it('deve rejeitar matérias que não sejam Windows ou Word', () => {
      expect(isWindowsOrWordSubject('161866_Marketing Digital - Módulo I')).toBe(false);
      expect(isWindowsOrWordSubject('889_Robótica - Módulo I')).toBe(false);
      expect(isWindowsOrWordSubject('910_Desenvolvimento de Games')).toBe(false);
      expect(isWindowsOrWordSubject('161871_Excel 2021')).toBe(false);
      expect(isWindowsOrWordSubject('161872_PowerPoint 2021')).toBe(false);
      expect(isWindowsOrWordSubject('161857_Adobe Photoshop - Creative Cloud - Módulo I')).toBe(false);
      expect(isWindowsOrWordSubject('162100_Canva')).toBe(false);
      expect(isWindowsOrWordSubject('Digitação')).toBe(false);
      // Casos com 'word' como substring mas que NÃO são Microsoft Word
      expect(isWindowsOrWordSubject('Desenvolvimento Web - WordPress')).toBe(false);
      expect(isWindowsOrWordSubject('WordPress')).toBe(false);
    });
  });

  describe('classifyBolsistaStudent', () => {
    it('deve classificar como prefeitura se responsável contiver "Prefeitura"', () => {
      expect(
        classifyBolsistaStudent(['Robótica'], 'Prefeitura Municipal de Potirendaba')
      ).toBe('prefeitura');
      expect(
        classifyBolsistaStudent(['Word 2021'], 'PREFEITURA MUNICIPAL')
      ).toBe('prefeitura');
      expect(
        classifyBolsistaStudent(['161869_Windows 11', '161870_Word 2021'], 'Prefeitura Municipal')
      ).toBe('prefeitura');
    });

    it('NÃO deve classificar como prefeitura se o responsável não contiver "Prefeitura", mesmo cursando apenas Windows e Word (ex: Melissa Hazel)', () => {
      // Melissa Hazel com mãe Rita de Cássia Hayashi
      expect(
        classifyBolsistaStudent(['161869_Windows 11', '161870_Word 2021'], 'Rita de Cássia Hayashi')
      ).toBe('regular');

      // Aluno com responsável Alex Sousa
      expect(
        classifyBolsistaStudent(['161869_Windows 11', '161870_Word 2021'], 'Alex Sousa')
      ).toBe('regular');

      // Aluno sem responsável informado
      expect(
        classifyBolsistaStudent(['Microsoft Windows 10', 'Microsoft Word 2016'])
      ).toBe('regular');
    });

    it('deve classificar como regular se o aluno possuir módulos fora de Windows e Word', () => {
      // Aluno que faz informática e robótica
      expect(
        classifyBolsistaStudent(
          ['161869_Windows 11', '161870_Word 2021', '889_Robótica - Módulo I'],
          'Sandra Lima'
        )
      ).toBe('regular');

      // Aluna que faz Marketing Digital
      expect(
        classifyBolsistaStudent(
          ['161866_Marketing Digital - Módulo I', '161867_Marketing Digital - Módulo II'],
          'Maria Silva'
        )
      ).toBe('regular');

      // Aluno de Games
      expect(
        classifyBolsistaStudent(
          ['910_Desenvolvimento de Games', '842_Lógica de Programação'],
          'Carlos Santos'
        )
      ).toBe('regular');
    });
  });

  describe('isEligibleContract com Bolsista Prefeitura', () => {
    it('deve excluir Bolsista Prefeitura quando "Bolsista Prefeitura" estiver na lista de exclusão', () => {
      expect(
        isEligibleContract(
          {
            statusContrato: 'Ativo',
            inadimplente: 'Não',
            entregaFisica: 'Não',
            tipoContrato: 'Bolsista',
            isBolsistaPrefeitura: true,
          },
          'Ativo',
          'Não',
          'Não',
          ['Bolsista Prefeitura']
        )
      ).toBe(false);
    });

    it('deve MANTER Bolsista Regular quando apenas "Bolsista Prefeitura" estiver na lista de exclusão', () => {
      expect(
        isEligibleContract(
          {
            statusContrato: 'Ativo',
            inadimplente: 'Não',
            entregaFisica: 'Não',
            tipoContrato: 'Bolsista',
            isBolsistaPrefeitura: false,
          },
          'Ativo',
          'Não',
          'Não',
          ['Bolsista Prefeitura']
        )
      ).toBe(true);
    });

    it('deve excluir tanto prefeitura quanto regular se "Bolsista" geral estiver na lista de exclusão', () => {
      expect(
        isEligibleContract(
          {
            statusContrato: 'Ativo',
            inadimplente: 'Não',
            entregaFisica: 'Não',
            tipoContrato: 'Bolsista',
            isBolsistaPrefeitura: false,
          },
          'Ativo',
          'Não',
          'Não',
          ['Bolsista']
        )
      ).toBe(false);
    });
  });

  describe('Integração com arquivo real Modelo Real de Entrega de Apostila.xls', () => {
    const fixturePath = path.resolve(process.cwd(), 'tests/fixtures/Modelo Real de Entrega de Apostila.xls');

    it('deve preservar bolsistas regulares e só classificar como prefeitura quem tem prefeitura no responsável', () => {
      if (!fs.existsSync(fixturePath)) return;

      const buffer = fs.readFileSync(fixturePath);
      const parsedWithPrefeituraExcluded = parseSpreadsheetBuffer(
        buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
        {
          lessonMin: 4,
          lessonMax: 6,
          allLessons: false,
          ignoredSubjects: ['Digitação', 'Digitacao'],
          excludedContractTypes: ['Bolsista Prefeitura'],
        }
      );

      // Total de itens elegíveis: 38 (alunos reais com exclusão dos educadores; bolsistas sem prefeitura no responsável são mantidos)
      expect(parsedWithPrefeituraExcluded.eligibleItems.length).toBe(38);

      // Garante que educadores como Malone, Pyetra e Andrey foram devidamente filtrados
      const studentNames = parsedWithPrefeituraExcluded.eligibleItems.map((i) => i.studentName.toLowerCase());
      expect(studentNames).not.toContain('malone de souza');
      expect(studentNames).not.toContain('pyetra alves vieira de oliveira');
      expect(studentNames).not.toContain('andrey henrique de arruda rosaboni');

      // Garante que bolsistas regulares reais (ex: Naualy) continuam dentro
      expect(studentNames).toContain('naualy rogeri carrasco');
    });

    it('deve incluir na aba prefeitura apenas bolsistas cujo responsável contenha Prefeitura', () => {
      const rows = [
        {
          Aluno: 'Lucas Henrique Telbis Severino',
          Responsável: 'Prefeitura Municipal de Potirendaba',
          Matéria: 'Word 2021',
          'Status Matéria': 'Ativo',
          'Status Contrato': 'Ativo',
          'Tipo Contrato': 'Bolsista',
          'Aula Atual': 4,
          'Entrega Física': 'Não',
          'Código Apostila': '',
        },
        {
          Aluno: 'Melissa Hazel Tapia Hayashi',
          Responsável: 'Rita de Cássia Hayashi',
          Matéria: 'Word 2021',
          'Status Matéria': 'Ativo',
          'Status Contrato': 'Ativo',
          'Tipo Contrato': 'Bolsista',
          'Aula Atual': 4,
          'Entrega Física': 'Não',
          'Código Apostila': '',
        },
        {
          Aluno: 'Adrian da Silva Souza',
          'Responsável Legal': 'Alex Sousa',
          Matéria: 'Windows 11',
          'Status Matéria': 'Ativo',
          'Status Contrato': 'Ativo',
          'Tipo Contrato': 'Bolsista',
          'Aula Atual': 5,
          'Entrega Física': 'Não',
          'Código Apostila': '',
        },
      ];

      const parsed = parseSpreadsheetRows(rows, {
        lessonMin: 1,
        lessonMax: 99,
        allLessons: true,
        excludedContractTypes: ['Bolsista Prefeitura'],
      });

      expect(parsed.prefeituraItems).toBeDefined();
      const prefeituraNames = parsed.prefeituraItems!.map((i) => i.studentName.toLowerCase());

      // Lucas Henrique tem Prefeitura no responsável -> Vai para a aba Prefeitura
      expect(prefeituraNames).toContain('lucas henrique telbis severino');

      // Melissa Hazel tem mãe como responsável -> NÃO vai para a aba Prefeitura, permanece regular!
      expect(prefeituraNames).not.toContain('melissa hazel tapia hayashi');
      expect(parsed.eligibleItems.map((i) => i.studentName.toLowerCase())).toContain('melissa hazel tapia hayashi');

      // Adrian tem pai como responsável -> NÃO vai para a aba Prefeitura, permanece regular!
      expect(prefeituraNames).not.toContain('adrian da silva souza');
      expect(parsed.eligibleItems.map((i) => i.studentName.toLowerCase())).toContain('adrian da silva souza');
    });

    it('deve gerar a aba Prefeitura na exportação do Excel quando houver itens do convênio municipal', () => {
      const order: any = {
        id: 'ord_pref_1',
        title: 'ENTREGA DE MATERIAL - NOVEMBRO 2026',
        competence_month: 11,
        competence_year: 2026,
      };

      const physicalItems: any[] = [
        { studentName: 'João Silva', subjectName: 'Excel 2021', educatorName: 'Cleber', isOnlyCode: false },
      ];
      const onlyCodeItems: any[] = [
        { studentName: 'Douglas Henrique', subjectName: 'Illustrator', educatorName: 'Malone', isOnlyCode: true, codigoApostila: 'COD123' },
      ];
      const prefeituraItems: any[] = [
        { studentName: 'Henrique Qualito', subjectName: 'Word 2021', educatorName: 'Sem Educador', isBolsistaPrefeitura: true },
      ];

      const wb = buildOrderWorkbook(order, physicalItems, onlyCodeItems, prefeituraItems);
      expect(wb.SheetNames).toContain('Apostilas Físicas');
      expect(wb.SheetNames).toContain('Apenas Código');
      expect(wb.SheetNames).toContain('Prefeitura');

      const wsPref = wb.Sheets['Prefeitura'];
      expect(wsPref).toBeDefined();
      expect(wsPref['B5'].v).toBe('Henrique Qualito');
    });

    it('deve gerar as 3 abas corretamente a partir de uma lista única do histórico de pedidos (Supabase order_items)', () => {
      const order: any = {
        id: 'ord_hist_1',
        title: 'ENTREGA DE MATERIAL - HISTORICO',
        competence_month: 11,
        competence_year: 2026,
      };

      const unifiedDbItems: any[] = [
        { student_name: 'João Silva', subject_name: 'Excel 2021', educator_name: 'Cleber', delivery_status: 'Pendente', release_status: 'Pendente' },
        { student_name: 'Douglas Henrique', subject_name: 'Illustrator', educator_name: 'Malone', delivery_status: 'Apenas Código', release_status: 'Código: COD999' },
        { student_name: 'Henrique Qualito', subject_name: 'Word 2021', educator_name: 'Cleber', delivery_status: 'Prefeitura', release_status: 'Convênio Municipal' },
      ];

      // Exportação chamada pelo Histórico com apenas (order, unifiedDbItems)
      const wb = buildOrderWorkbook(order, unifiedDbItems);
      expect(wb.SheetNames).toContain('Apostilas Físicas');
      expect(wb.SheetNames).toContain('Apenas Código');
      expect(wb.SheetNames).toContain('Prefeitura');

      const wsPhys = wb.Sheets['Apostilas Físicas'];
      expect(wsPhys['B5'].v).toBe('João Silva');

      const wsCode = wb.Sheets['Apenas Código'];
      expect(wsCode['B5'].v).toBe('Douglas Henrique');

      const wsPref = wb.Sheets['Prefeitura'];
      expect(wsPref['B5'].v).toBe('Henrique Qualito');
    });

    it('deve gerar aba Prefeitura mesmo quando onlyCodeItems for um array vazio []', () => {
      const order: any = {
        id: 'ord_no_code',
        title: 'PEDIDO SEM APENAS CODIGO',
      };
      const physicalItems: any[] = [
        { studentName: 'João Silva', subjectName: 'Excel 2021' },
      ];
      const onlyCodeItems: any[] = [];
      const prefeituraItems: any[] = [
        { studentName: 'Henrique Qualito', subjectName: 'Word 2021' },
      ];

      const wb = buildOrderWorkbook(order, physicalItems, onlyCodeItems, prefeituraItems);
      expect(wb.SheetNames).toContain('Apostilas Físicas');
      expect(wb.SheetNames).toContain('Apenas Código');
      expect(wb.SheetNames).toContain('Prefeitura');
    });

    it('deve gerar as 3 abas oficiais quando prefeituraItems for passado como array vazio []', () => {
      const order: any = {
        id: 'ord_tri_empty_pref',
        title: 'PEDIDO TRI-ABA SEM PREFEITURA',
      };
      const physicalItems: any[] = [
        { studentName: 'João Silva', subjectName: 'Excel 2021' },
      ];
      const onlyCodeItems: any[] = [
        { studentName: 'Douglas Henrique', subjectName: 'Illustrator' },
      ];
      const prefeituraItems: any[] = [];

      const wb = buildOrderWorkbook(order, physicalItems, onlyCodeItems, prefeituraItems);
      expect(wb.SheetNames).toContain('Apostilas Físicas');
      expect(wb.SheetNames).toContain('Apenas Código');
      expect(wb.SheetNames).toContain('Prefeitura');
    });
  });

  describe('Proteção contra contratos inativos na aba Prefeitura', () => {
    it('não deve incluir alunos de convênio prefeitura com status de contrato Cancelado na aba prefeitura', () => {
      const rows = [
        {
          Aluno: 'Aluno Cancelado Prefeitura',
          Responsável: 'Prefeitura Municipal de Potirendaba',
          Matéria: 'Word 2021',
          'Status Matéria': 'Ativo',
          'Status Contrato': 'Cancelado',
          'Tipo Contrato': 'Bolsista',
          'Aula Atual': 4,
          'Entrega Física': 'Não',
        },
        {
          Aluno: 'Aluno Ativo Prefeitura',
          Responsável: 'Prefeitura Municipal de Potirendaba',
          Matéria: 'Word 2021',
          'Status Matéria': 'Ativo',
          'Status Contrato': 'Ativo',
          'Tipo Contrato': 'Bolsista',
          'Aula Atual': 4,
          'Entrega Física': 'Não',
        },
      ];

      const parsed = parseSpreadsheetRows(rows, {
        lessonMin: 4,
        lessonMax: 6,
        excludedContractTypes: ['Bolsista Prefeitura'],
      });

      expect(parsed.prefeituraItems).toBeDefined();
      const prefNames = parsed.prefeituraItems!.map((it: any) => it.studentName);
      expect(prefNames).toContain('Aluno Ativo Prefeitura');
      expect(prefNames).not.toContain('Aluno Cancelado Prefeitura');
    });
  });

  describe('Integração com Análise Base de Contratos e separação de Responsável Entrega', () => {
    it('não deve confundir Responsável Entrega (educador) com responsável legal/financeiro e deve cruzar Base de Contratos', () => {
      const entregaFixturePath = path.resolve(process.cwd(), 'tests/fixtures/Modelo Real de Entrega de Apostila.xls');
      const baseFixturePath = path.resolve(process.cwd(), 'tests/fixtures/Analise_Base_Contratos.xls');

      // 1. Teste direto do extrator ignorando Responsável Entrega e preservando Resp. Legal / Financeiro
      expect(
        extractGuardianResponsibleFromRow({
          'Responsável Entrega': 'Prefeitura Municipal (Educador Teste)',
          'Telefone Celular Responsável Financeiro': '17999999999',
        })
      ).toBe('');

      expect(
        extractGuardianResponsibleFromRow({
          'Responsável Entrega': 'Malone de Souza',
          'Resp. Legal': 'MARIA APARECIDA',
          'Resp. Fina.': 'Prefeitura Municipal de Potirendaba',
        })
      ).toBe('MARIA APARECIDA | Prefeitura Municipal de Potirendaba');

      // 2. Carrega Base de Contratos real (ou fallback equivalente)
      let baseAnalysis;
      if (fs.existsSync(baseFixturePath)) {
        const baseBuf = fs.readFileSync(baseFixturePath);
        baseAnalysis = parseBaseContratosBuffer(
          baseBuf.buffer.slice(baseBuf.byteOffset, baseBuf.byteOffset + baseBuf.byteLength)
        );
      } else {
        baseAnalysis = buildContractBaseAnalysis([
          {
            Nome: 'Lucas Henrique Telbis Severino',
            Contrato: 5111522,
            Responsável: 'Prefeitura Municipal de Potirendaba',
            Educador: 'Antonio Fagner',
          },
          {
            Nome: 'MELISSA HAZEL TAPIA HAYASHI',
            Contrato: 5131987,
            Responsável: 'RITA DE CÁSSIA HAYASHI',
            Educador: 'PATRICIA SEOLIM BENEDETTI',
          },
        ]);
      }

      const externalMap = buildExternalResponsibleMap(baseAnalysis);
      expect(lookupExternalResponsible(externalMap, 'lucas henrique telbis severino', '5111522').toLowerCase()).toContain('prefeitura');
      expect(lookupExternalResponsible(externalMap, 'melissa hazel tapia hayashi', '5131987').toLowerCase()).not.toContain('prefeitura');

      // 3. Cruzamento com planilha real de Entrega de Apostila (quando disponível)
      if (fs.existsSync(entregaFixturePath)) {
        const entregaBuf = fs.readFileSync(entregaFixturePath);
        const parsedReal = parseSpreadsheetBuffer(
          entregaBuf.buffer.slice(entregaBuf.byteOffset, entregaBuf.byteOffset + entregaBuf.byteLength),
          {
            lessonMin: 1,
            lessonMax: 99,
            allLessons: true,
            ignoredSubjects: ['Digitação', 'Digitacao'],
            excludedContractTypes: ['Bolsista Prefeitura'],
            externalResponsibleMap: externalMap,
          }
        );
        expect(parsedReal.filteredOutBolsistasPrefeituraCount).toBeGreaterThan(0);
      }

      // 4. Planilha sem coluna de Responsável Legal/Financeiro usando apenas externalResponsibleMap
      const deliveryRowsWithoutResp = [
        {
          Contrato: '5111522',
          Aluno: 'Lucas Henrique Telbis Severino',
          'Tipo Contrato': 'Bolsista',
          'Status Contrato': 'Ativo',
          Matéria: '161870_Word 2021',
          'Status Matéria': 'Ativo',
          'Aula Atual': 4,
          'Responsável Entrega': 'Malone de Souza',
          'Entrega Física': 'Não',
          Inadimplente: 'Não',
        },
        {
          Contrato: '5131987',
          Aluno: 'MELISSA HAZEL TAPIA HAYASHI',
          'Tipo Contrato': 'Bolsista',
          'Status Contrato': 'Ativo',
          Matéria: '161869_Windows 11',
          'Status Matéria': 'Ativo',
          'Aula Atual': 4,
          'Responsável Entrega': 'PATRICIA SEOLIM BENEDETTI',
          'Entrega Física': 'Não',
          Inadimplente: 'Não',
        },
      ];

      const parsed = parseSpreadsheetRows(deliveryRowsWithoutResp, {
        lessonMin: 4,
        lessonMax: 6,
        excludedContractTypes: ['Bolsista Prefeitura'],
        externalResponsibleMap: externalMap,
      });

      const prefNames = (parsed.prefeituraItems || []).map((i) => i.studentName.toLowerCase());
      const eligibleNames = parsed.eligibleItems.map((i) => i.studentName.toLowerCase());

      expect(prefNames).toContain('lucas henrique telbis severino');
      expect(prefNames).not.toContain('melissa hazel tapia hayashi');
      expect(eligibleNames).toContain('melissa hazel tapia hayashi');
    });

    it('deve rotear Prefeitura automaticamente sem precisar excluir em Configurações e independente de Tipo Contrato', () => {
      const rows = [
        {
          Contrato: '6001',
          Aluno: 'Aluno Normal Prefeitura Legal',
          'Tipo Contrato': 'Normal', // Não é Bolsista!
          'Status Contrato': 'Ativo',
          'Responsável Legal': 'Prefeitura Municipal de Potirendaba',
          'Responsável Financeiro': 'Maria Silva',
          Matéria: '161869_Windows 11',
          'Status Matéria': 'Ativo',
          'Aula Atual': 4,
          'Entrega Física': 'Não',
          Inadimplente: 'Não',
        },
        {
          Contrato: '6002',
          Aluno: 'Aluno Dinamica Prefeitura Financeiro',
          'Tipo Contrato': 'Dinâmica',
          'Status Contrato': 'Ativo',
          'Responsável Legal': 'João Pereira',
          'Responsável Financeiro': 'PREFEITURA DE CEDRAL',
          Matéria: '161870_Word 2021',
          'Status Matéria': 'Ativo',
          'Aula Atual': 5,
          'Entrega Física': 'Não',
          Inadimplente: 'Não',
        },
        {
          Contrato: '6003',
          Aluno: 'Melissa Hazel Tapia Hayashi',
          'Tipo Contrato': 'Bolsista',
          'Status Contrato': 'Ativo',
          'Responsável Legal': 'Rita de Cássia Hayashi',
          'Responsável Financeiro': 'Rita de Cássia Hayashi',
          Matéria: '161869_Windows 11',
          'Status Matéria': 'Ativo',
          'Aula Atual': 4,
          'Entrega Física': 'Não',
          Inadimplente: 'Não',
        },
      ];

      // excludedContractTypes = [] (vazio, simulando remoção da opção das Configurações!)
      const parsed = parseSpreadsheetRows(rows, {
        lessonMin: 4,
        lessonMax: 6,
        excludedContractTypes: [],
      });

      const prefNames = (parsed.prefeituraItems || []).map((i) => i.studentName);
      const eligibleNames = parsed.eligibleItems.map((i) => i.studentName);

      // Ambos os alunos com Prefeitura no Responsável Legal ou Financeiro vão direto para a aba Prefeitura e NUNCA para o pedido normal
      expect(prefNames).toContain('Aluno Normal Prefeitura Legal');
      expect(prefNames).toContain('Aluno Dinamica Prefeitura Financeiro');
      expect(eligibleNames).not.toContain('Aluno Normal Prefeitura Legal');
      expect(eligibleNames).not.toContain('Aluno Dinamica Prefeitura Financeiro');

      // Melissa Hazel continua normalmente no pedido regular
      expect(prefNames).not.toContain('Melissa Hazel Tapia Hayashi');
      expect(eligibleNames).toContain('Melissa Hazel Tapia Hayashi');
    });

    it('deve combinar Responsável Legal (com contrato) e Responsável Financeiro Prefeitura (sem contrato) e excluir da Previsão mesmo com Tipo Normal', () => {
      expect(isPrefeituraStudent('Prefeitura Municipal')).toBe(true);
      expect(isPrefeituraStudent('Maria da Silva')).toBe(false);

      const baseContratos = buildContractBaseAnalysis([
        {
          Nome: 'Aluno Combinado Prefeitura',
          Contrato: '7001',
          Responsável: 'Mãe Responsável Legal',
          Educador: 'Cleber Messias Macedo',
        },
      ]);

      // Outra planilha complementar (Controle Pedagógico) sem número de contrato mas com Responsável Financeiro = Prefeitura
      const controlePed = buildPedagogicalScheduleAnalysis([
        {
          Aluno: 'Aluno Combinado Prefeitura',
          'Responsável Financeiro': 'Prefeitura Municipal de Potirendaba',
        },
      ]);

      const externalMap = buildExternalResponsibleMap(baseContratos, controlePed);
      const lookedUp = lookupExternalResponsible(externalMap, 'aluno combinado prefeitura', '7001');
      expect(lookedUp.toLowerCase()).toContain('mãe responsável legal'.toLowerCase());
      expect(lookedUp.toLowerCase()).toContain('prefeitura municipal');

      const deliveryRows = [
        {
          Contrato: '7001',
          Aluno: 'Aluno Combinado Prefeitura',
          'Tipo Contrato': 'Normal',
          'Status Contrato': 'Ativo',
          Matéria: '161869_Windows 11',
          'Status Matéria': 'Ativo',
          'Aula Atual': 4,
          'Entrega Física': 'Não',
          Inadimplente: 'Não',
        },
      ];

      // 1. No pedido -> vai para Prefeitura e NÃO entra no pedido normal (mesmo com excludedContractTypes: [])
      const parsed = parseSpreadsheetRows(deliveryRows, {
        lessonMin: 4,
        lessonMax: 6,
        excludedContractTypes: [],
        externalResponsibleMap: externalMap,
      });

      expect((parsed.prefeituraItems || []).map((i) => i.studentName)).toContain('Aluno Combinado Prefeitura');
      expect(parsed.eligibleItems.map((i) => i.studentName)).not.toContain('Aluno Combinado Prefeitura');

      // 2. Na Previsão de Apostilas -> também é omitido mesmo com Tipo Contrato = Normal
      const forecast = computeStudentsForecast({
        rawOrProcessedItems: deliveryRows,
        coursesConfig: getDefaultCourseDurations(),
        frequencyConfigs: {},
        externalResponsibleMap: externalMap,
      });
      expect(forecast.forecastItems.map((i) => i.studentName)).not.toContain('Aluno Combinado Prefeitura');
    });
  });
});
