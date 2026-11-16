import { describe, it, expect } from 'vitest';
import path from 'path';
import fs from 'fs';
import { isEducatorIgnored, DEFAULT_IGNORED_EDUCATORS } from '../../lib/domain/filters';
import { parseSpreadsheetBuffer } from '../../lib/importers';
import { computeStudentsForecast } from '../../lib/domain/forecast-engine';
import { CURSOS_OFICIAIS_SISTEMA_FICHAS } from '../../lib/domain/cursos-oficiais';

describe('Exclusão de Nomes & Educadores', () => {
  const educators = [
    'Cleber Messias Macedo',
    'Malone de Souza',
    'Pyetra Alves Vieira de Oliveira',
    'Andrey Henrique de Arruda Rosaboni',
  ];

  it('deve identificar todos os 4 educadores oficiais pelo nome completo', () => {
    expect(isEducatorIgnored('Cleber Messias Macedo', educators)).toBe(true);
    expect(isEducatorIgnored('Malone de Souza', educators)).toBe(true);
    expect(isEducatorIgnored('Pyetra Alves Vieira de Oliveira', educators)).toBe(true);
    expect(isEducatorIgnored('Andrey Henrique de Arruda Rosaboni', educators)).toBe(true);
  });

  it('deve identificar educadores cadastrados apenas pelo primeiro nome sem colidir com nomes compostos comuns', () => {
    expect(isEducatorIgnored('Cleber Messias Macedo', ['Cleber'])).toBe(true);
    expect(isEducatorIgnored('Malone de Souza', ['Malone'])).toBe(true);
    expect(isEducatorIgnored('Pyetra Alves Vieira de Oliveira', ['Pyetra'])).toBe(true);
    expect(isEducatorIgnored('Andrey Henrique de Arruda Rosaboni', ['Andrey'])).toBe(true);

    // Proteção contra falsos positivos com primeiro nome comum
    expect(isEducatorIgnored('MIGUEL ANTÔNIO GUERRA', ['Antonio'])).toBe(false);
    expect(isEducatorIgnored('ELOIZA ANTÔNIO PIANTA DE OLIVEIRA', ['Antonio'])).toBe(false);
  });

  it('não deve excluir alunos reais cujos nomes ou sobrenomes sejam substrings ou palavras isoladas do educador', () => {
    // Aluna Rosa não deve colidir com Rosaboni
    expect(isEducatorIgnored('Rosa', educators)).toBe(false);
    expect(isEducatorIgnored('Rosa Maria', educators)).toBe(false);

    // Sobrenomes e nomes do meio comuns
    expect(isEducatorIgnored('Henrique', educators)).toBe(false);
    expect(isEducatorIgnored('Souza', educators)).toBe(false);
    expect(isEducatorIgnored('Oliveira', educators)).toBe(false);
    expect(isEducatorIgnored('Messias', educators)).toBe(false);
    expect(isEducatorIgnored('Arruda', educators)).toBe(false);
    expect(isEducatorIgnored('Alves', educators)).toBe(false);
    expect(isEducatorIgnored('Lucas Arruda', educators)).toBe(false);
    expect(isEducatorIgnored('Henrique de Arruda', educators)).toBe(false);

    // Variações de contas de teste com 2+ palavras iniciais do educador devem ser capturadas
    expect(isEducatorIgnored('Cleber Messias', educators)).toBe(true);
    expect(isEducatorIgnored('Pyetra Alves', educators)).toBe(true);
    expect(isEducatorIgnored('Andrey Henrique', educators)).toBe(true);
    expect(isEducatorIgnored('Malone de Souza - Teste', educators)).toBe(true);
  });

  it('deve usar DEFAULT_IGNORED_EDUCATORS quando a lista não for fornecida', () => {
    expect(isEducatorIgnored('Cleber Messias Macedo')).toBe(true);
    expect(isEducatorIgnored('Malone de Souza')).toBe(true);
    expect(isEducatorIgnored('Pyetra Alves Vieira de Oliveira')).toBe(true);
    expect(isEducatorIgnored('Andrey Henrique de Arruda Rosaboni')).toBe(true);
    expect(isEducatorIgnored('Aluno Normal da Escola')).toBe(false);
  });

  it('deve suprimir educadores na importação da planilha real', () => {
    const fixturePath = path.resolve(__dirname, '../fixtures/Modelo Real de Entrega de Apostila.xls');
    if (!fs.existsSync(fixturePath)) return;

    const buffer = fs.readFileSync(fixturePath);
    const parsed = parseSpreadsheetBuffer(
      buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
      {
        lessonMin: 1,
        lessonMax: 99,
        allLessons: true,
        ignoredEducators: DEFAULT_IGNORED_EDUCATORS,
        excludedContractTypes: ['Bolsista Prefeitura'],
      }
    );

    const eligibleNames = parsed.eligibleItems.map((it) => it.studentName.toLowerCase());

    expect(eligibleNames).not.toContain('malone de souza');
    expect(eligibleNames).not.toContain('pyetra alves vieira de oliveira');
    expect(eligibleNames).not.toContain('andrey henrique de arruda rosaboni');
    expect(eligibleNames).not.toContain('cleber messias macedo');
    expect(parsed.filteredOutEducatorsCount).toBeGreaterThan(0);
  });

  it('deve suprimir educadores no motor de previsão de compras', () => {
    const mockItems = [
      {
        studentName: 'Malone de Souza',
        courseName: 'Excel Avançado',
        subjectName: 'Excel Avançado',
        currentLesson: 4,
        totalLessons: 16,
      },
      {
        studentName: 'Lucas Aluno Real',
        courseName: 'Operador de Micro',
        subjectName: 'Windows 11',
        currentLesson: 4,
        totalLessons: 16,
      },
    ];

    const forecast = computeStudentsForecast({
      rawOrProcessedItems: mockItems as any,
      coursesConfig: CURSOS_OFICIAIS_SISTEMA_FICHAS,
      frequencyConfigs: {},
      triggerLesson: 4,
      horizonMonths: 4,
      ignoredEducators: DEFAULT_IGNORED_EDUCATORS,
    });

    const forecastedStudents = forecast.forecastItems.map((it) => it.studentName.toLowerCase());
    expect(forecastedStudents).not.toContain('malone de souza');
    expect(forecastedStudents).toContain('lucas aluno real');
  });
});
