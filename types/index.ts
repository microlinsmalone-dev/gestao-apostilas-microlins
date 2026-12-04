// ==============================================================================
// GESTÃO DE APOSTILAS - MICROLINS POTIRENDABA
// Types: types/index.ts
// Tipos de Domínio, Importação, Auditoria e Regras de Negócio
// ==============================================================================

import { Database } from './database';

export * from './database';

export type Unit = Database['public']['Tables']['units']['Row'];
export type Profile = Database['public']['Tables']['profiles']['Row'];
export type UnitSettings = Database['public']['Tables']['unit_settings']['Row'];
export type Educator = Database['public']['Tables']['educators']['Row'];
export type Order = Database['public']['Tables']['orders']['Row'];
export type OrderItem = Database['public']['Tables']['order_items']['Row'];
export type ImportFile = Database['public']['Tables']['import_files']['Row'];
export type AuditLog = Database['public']['Tables']['audit_logs']['Row'];

/**
 * Representa um registro extraído de arquivo Excel antes do processamento
 */
export interface RawImportRow {
  studentName?: string;
  subjectName?: string;
  courseName?: string;
  educatorName?: string;
  contractStatus?: string;
  contractType?: string;
  delinquent?: string;
  physicalDelivery?: string;
  currentLesson?: number | string;
  scheduledDay?: string;
  scheduledTime?: string;
  nextSubject?: string;
  phone?: string;
  contractNumber?: string;
  codigoApostila?: string;
  sourceRowNumber: number;
  [key: string]: unknown;
}

/**
 * Item higienizado, enriquecido e validado pelas regras de negócio
 */
export interface ProcessedStudentItem {
  id: string; // Temporário no frontend ou UUID persistido
  studentName: string;
  studentNameNormalized: string;
  subjectName: string;
  subjectNameNormalized: string;
  rawSubjectName: string;
  courseName?: string;
  educatorName?: string;
  contractNumber?: string;
  currentLesson: number;
  scheduledDay?: string;
  scheduledTime?: string;
  classSchedule?: string; // Ex: 'Segunda-Feira (15:30)'
  nextSubject?: string;
  phone?: string;
  duplicateFingerprint: string;
  isInternalDuplicate: boolean;
  isHistoricalDuplicate: boolean;
  historicalMatchOrderTitle?: string;
  codigoApostila?: string;
  isOnlyCode?: boolean;
  isBolsistaPrefeitura?: boolean;
  excludedReason?: string;
  isExcluded: boolean;
  sourceRowNumber: number;
}

/**
 * Parâmetros de filtragem dinâmica
 */
export interface FilterCriteria {
  lessonMin: number;
  lessonMax: number;
  allLessons: boolean;
  searchQuery?: string;
}

/**
 * Resultado da análise de duplicidades
 */
export interface DuplicateAnalysisResult {
  internalDuplicatesCount: number;
  historicalDuplicatesCount: number;
  items: ProcessedStudentItem[];
}

/**
 * Item para digitação/entrada manual de pedidos já feitos (listas impressas)
 */
export interface ManualOrderItem {
  id: string; // identificador único temporário no frontend
  studentName: string;
  subjectName: string;
  educatorName: string;
  deliveryDate: string; // YYYY-MM-DD ou formato ISO
  deliveryStatus: string; // 'Entregue', 'Pendente', etc.
  releaseStatus: string; // 'Liberado', 'Pendente', etc.
  currentLesson?: number;
}

/**
 * Resumo do Dashboard
 */
export interface DashboardSummary {
  totalOrdersArchived: number;
  totalWorkbooksDelivered: number;
  ordersThisMonth: number;
  systemStatus: 'Livre' | 'Em Aberto' | 'Em Edição';
  recentOrders: Order[];
}

/**
 * ==============================================================================
 * TIPOS DA ABA: PREVISÃO DE APOSTILAS & CRONOGRAMA DE COMPRAS
 * ==============================================================================
 */

/**
 * Configuração de duração e status ativo de um Curso / Matéria
 */
export interface CourseDurationConfig {
  id: string;
  name: string;
  totalLessons: number;
  active: boolean;
  isCustom?: boolean;
}

/**
 * Configuração de frequência semanal do Aluno
 */
export interface StudentFrequencyConfig {
  studentName: string;
  lessonsPerWeek: number; // 1 a 4 (padrão 2)
  isSpecial: boolean; // Aluno que faz > 2 aulas/semana
}

/**
 * Item calculado da Previsão de Apostilas
 */
export interface ForecastStudentItem {
  id: string;
  studentName: string;
  subjectName: string;
  courseName?: string;
  educatorName?: string;
  currentLesson: number;
  totalLessons: number;
  remainingLessonsInSubject: number;
  remainingSubjectsCount: number;
  lessonsPerWeek: number;
  isSpecial: boolean;
  triggerLesson: number;
  weeksUntilNextOrder: number;
  estimatedMonthLabel: string;
  estimatedMonthIndex: number; // 1 a 4 ou 0 para imediato
  status: 'imediato' | 'projetado' | 'sem_demanda' | 'pendencia';
  nextSubjectName?: string;
  hasPhysicalDelivery?: boolean;
  stage?: 'atual' | 'proxima';
  availableUpcomingSubjects?: string[];
  isCustomNextSubject?: boolean;
  isHistoricalDuplicate?: boolean;
  historicalMatchOrderTitle?: string;
}

/**
 * Item suprimido da previsão por já constar no histórico de pedidos
 */
export interface ForecastExcludedHistoricalItem {
  studentName: string;
  subjectName: string;
  courseName?: string;
  stage: 'atual' | 'proxima';
  orderTitle?: string;
}

/**
 * Resumo consolidado de demanda semanal dentro do Mês 1 (Curto Prazo)
 */
export interface WeeklyDemandSummary {
  week: 0 | 1 | 2 | 3 | 4; // 0 = Imediato, 1 = 1 sem, 2 = 2 sem, 3 = 3 sem, 4 = 4 sem
  label: string; // "Imediato (Hoje)", "Em 1 semana (~7 dias)", etc.
  shortLabel: string; // "Hoje", "1 sem", "2 sem", "3 sem", "4 sem"
  timeframe: string; // "Aulas já no gatilho", "Próximos 7 dias", "8 a 14 dias (Quinzena)", etc.
  totalWorkbooks: number;
  uniqueStudentsCount: number;
  cumulativeWorkbooks: number; // Total acumulado de apostilas até esta semana
  cumulativeStudentsCount: number; // Total de alunos acumulados até esta semana
  subjectsBreakdown: { subject: string; count: number }[];
}

/**
 * Resultado completo do motor de previsão de compras multi-meses
 */
export interface ForecastResult {
  forecastItems: ForecastStudentItem[];
  monthlySummaries: ForecastMonthlySummary[];
  uniqueStudentsCount: number;
  totalWorkbooksCount: number;
  issues: DataIssueItem[];
  historicalExcludedCount: number;
  historicalExcludedItems: ForecastExcludedHistoricalItem[];
  weeklyBreakdownMonth1: WeeklyDemandSummary[];
  hasPedagogicalControl?: boolean;
  studentsMissingNextSubjectCount?: number;
}

/**
 * Resumo consolidado de apostilas previstas por mês
 */
export interface ForecastMonthlySummary {
  monthIndex: number;
  monthLabel: string;
  totalWorkbooks: number;
  uniqueStudentsCount?: number;
  subjectsBreakdown: { subject: string; count: number }[];
}

/**
 * Registro de Pendência de Dados detectada
 */
export interface DataIssueItem {
  id: string;
  studentName: string;
  subjectName: string;
  issueType: 'missing_lesson' | 'missing_subject' | 'missing_duration' | 'divergence';
  description: string;
  solutionTip?: string;
}

