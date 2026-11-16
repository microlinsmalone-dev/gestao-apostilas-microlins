import { describe, it, expect } from 'vitest';
import path from 'path';
import fs from 'fs';
import {
  isWindowsOrWordSubject,
  classifyBolsistaStudent,
  isEligibleContract,
} from '../../lib/domain/filters';
import { parseSpreadsheetBuffer, parseSpreadsheetRows } from '../../lib/importers';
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
    });

    it('deve classificar como prefeitura se todas as matérias forem Windows e Word', () => {
      expect(
        classifyBolsistaStudent(['161869_Windows 11', '161870_Word 2021'], 'Alex Sousa')
      ).toBe('prefeitura');

      expect(
        classifyBolsistaStudent(['Microsoft Windows 10', 'Microsoft Word 2016'])
      ).toBe('prefeitura');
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

    it('deve suprimir os bolsistas da prefeitura e preservar os bolsistas regulares', () => {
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

      // Total de itens elegíveis: 34 (alunos reais com exclusão dos educadores e bolsistas prefeitura)
      expect(parsedWithPrefeituraExcluded.eligibleItems.length).toBe(34);
      expect(parsedWithPrefeituraExcluded.filteredOutBolsistasPrefeituraCount).toBeGreaterThan(0);

      // Garante que alunos da Prefeitura como Henrique Qualito e Monica Fraguas NÃO entraram
      const studentNames = parsedWithPrefeituraExcluded.eligibleItems.map((i) => i.studentName.toLowerCase());
      expect(studentNames).not.toContain('henrique qualito de oliveira');
      expect(studentNames).not.toContain('monica aparecida fraguas');
      expect(studentNames).not.toContain('lucas henrique telbis severino');

      // Garante que educadores como Malone, Pyetra e Andrey foram devidamente filtrados
      expect(studentNames).not.toContain('malone de souza');
      expect(studentNames).not.toContain('pyetra alves vieira de oliveira');
      expect(studentNames).not.toContain('andrey henrique de arruda rosaboni');
      expect(studentNames).not.toContain('rosilene aparecida caliman');

      // Garante que bolsistas regulares reais (ex: Naualy) entraram
      expect(studentNames).toContain('naualy rogeri carrasco');

      // Garante que a lista prefeituraItems foi populada com os alunos do convênio municipal na faixa de aulas
      expect(parsedWithPrefeituraExcluded.prefeituraItems).toBeDefined();
      expect(parsedWithPrefeituraExcluded.prefeituraItems!.length).toBeGreaterThan(0);
      const prefeituraNames = parsedWithPrefeituraExcluded.prefeituraItems!.map((i) => i.studentName.toLowerCase());
      expect(prefeituraNames).toContain('adrian da silva souza');
      // Garante que nenhum educador entrou na aba prefeitura
      expect(prefeituraNames).not.toContain('malone de souza');
      expect(prefeituraNames).not.toContain('pyetra alves vieira de oliveira');
      expect(prefeituraNames).not.toContain('andrey henrique de arruda rosaboni');
    });

    it('deve incluir apenas bolsistas da prefeitura que ainda NÃO receberam apostila física nem código prévio', () => {
      if (!fs.existsSync(fixturePath)) return;

      const buffer = fs.readFileSync(fixturePath);
      const parsedAllLessons = parseSpreadsheetBuffer(
        buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
        {
          lessonMin: 1,
          lessonMax: 99,
          allLessons: true,
          ignoredSubjects: ['Digitação', 'Digitacao'],
          excludedContractTypes: ['Bolsista Prefeitura'],
        }
      );

      expect(parsedAllLessons.prefeituraItems).toBeDefined();
      const prefeituraNames = parsedAllLessons.prefeituraItems!.map((i) => i.studentName.toLowerCase());

      // Alunos que AINDA NÃO receberam apostila física nem código devem constar na aba
      expect(prefeituraNames).toContain('adrian da silva souza');
      expect(prefeituraNames).toContain('kalleb farina');
      expect(prefeituraNames).toContain('cristiano ronaldo da silva sousa');

      // Alunos que JÁ TÊM apostila física ('Sim') ou código gerado na planilha NÃO devem constar
      expect(prefeituraNames).not.toContain('henrique qualito de oliveira');
      expect(prefeituraNames).not.toContain('jhonys davi  ribeiro de lima');
      expect(prefeituraNames).not.toContain('monica aparecida fraguas');
      expect(prefeituraNames).not.toContain('lucas henrique telbis severino');

      // Educadores continuam 100% excluídos
      expect(prefeituraNames).not.toContain('malone de souza');
      expect(prefeituraNames).not.toContain('pyetra alves vieira de oliveira');
      expect(prefeituraNames).not.toContain('andrey henrique de arruda rosaboni');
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
          Matéria: 'Word 2021',
          'Status Matéria': 'Ativo',
          'Status Contrato': 'Cancelado',
          'Tipo Contrato': 'Bolsista',
          'Aula Atual': 4,
          'Entrega Física': 'Não',
        },
        {
          Aluno: 'Aluno Ativo Prefeitura',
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
});
