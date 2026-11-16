'use client';

import React, { useEffect, useState } from 'react';
import { Settings, Save, CheckCircle2, Sliders, Plus, X, Tag, Info, UserX, Check } from 'lucide-react';
import { supabase } from '../../lib/supabase/client';
import { UnitSettings } from '../../types';
import { useDialog } from '../../components/ui/dialog';
import { DEFAULT_IGNORED_EDUCATORS } from '../../lib/domain/filters';
import { normalizeText } from '../../lib/domain/sanitizer';

const PRESET_CONTRACT_OPTIONS = [
  {
    id: 'Bolsista Prefeitura',
    label: 'Bolsista Prefeitura',
    tag: 'Recomendado',
    desc: 'Exclui bolsistas do convênio municipal (apenas Windows e Word ou com Prefeitura no responsável).',
  },
  {
    id: 'Bolsista Regular',
    label: 'Bolsistas Regulares',
    tag: 'Opcional',
    desc: 'Exclui bolsistas de cursos completos da escola (Robótica, Games, Marketing, etc.).',
  },
  {
    id: 'Degustação',
    label: 'Degustação',
    tag: 'Opcional',
    desc: 'Exclui alunos em período experimental ou de degustação.',
  },
  {
    id: 'Dinâmica',
    label: 'Dinâmica',
    tag: 'Opcional',
    desc: 'Exclui contratos da modalidade Dinâmica.',
  },
];

export default function ConfiguracoesPage() {
  const { showAlert, showToast } = useDialog();
  const [settings, setSettings] = useState<UnitSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState(false);

  // Estados locais para adição de novos itens na lista
  const [newSubject, setNewSubject] = useState('');
  const [newContractType, setNewContractType] = useState('');
  const [ignoredEducators, setIgnoredEducators] = useState<string[]>(DEFAULT_IGNORED_EDUCATORS);
  const [newEducatorName, setNewEducatorName] = useState('');

  useEffect(() => {
    async function loadSettings() {
      try {
        setLoading(true);
        const unitId = process.env.NEXT_PUBLIC_DEFAULT_UNIT_ID || 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
        const { data, error } = await supabase
          .from('unit_settings')
          .select('*')
          .eq('unit_id', unitId)
          .single();

        if (error) throw error;
        if (data) {
          // Migra 'Bolsista' legado para 'Bolsista Prefeitura'
          if (Array.isArray(data.excluded_contract_types)) {
            data.excluded_contract_types = data.excluded_contract_types.map((c: string) =>
              c === 'Bolsista' ? 'Bolsista Prefeitura' : c
            );
          }
          setSettings(data);
          if (typeof window !== 'undefined') {
            localStorage.setItem('microlins_unit_settings', JSON.stringify(data));
          }
        }

        // Busca educadores cadastrados
        try {
          const { data: educatorsData } = await supabase
            .from('educators')
            .select('*')
            .eq('active', true)
            .order('name');
          if (educatorsData && educatorsData.length > 0) {
            const dbNames = educatorsData.map((e) => e.name);
            setIgnoredEducators(Array.from(new Set([...DEFAULT_IGNORED_EDUCATORS, ...dbNames])));
          } else {
            setIgnoredEducators(DEFAULT_IGNORED_EDUCATORS);
          }
        } catch (e) {
          console.warn('Erro ao carregar educadores em configuracoes:', e);
          setIgnoredEducators(DEFAULT_IGNORED_EDUCATORS);
        }
      } catch (err) {
        console.warn('Configurações offline ou padrão:', err);
        // Fallback default
        const fallbackSettings: UnitSettings = {
          id: '1',
          unit_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
          default_lesson_from: 2,
          default_lesson_to: 6,
          ignored_subjects: ['Digitação', 'Digitacao'],
          excluded_contract_types: ['Bolsista Prefeitura'],
          default_contract_status: 'Ativo',
          default_delinquency: 'Não',
          default_physical_delivery: 'Não',
          institutional_blue: '#0f3b7d',
          institutional_red: '#d91a2a',
          duplicate_background: '#fce8e6',
          duplicate_text: '#c5221f',
          extra_blank_rows: 15,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        setSettings(fallbackSettings);
      } finally {
        setLoading(false);
      }
    }

    loadSettings();
  }, []);

  const handleAddSubject = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const val = newSubject.trim();
    if (!val || !settings) return;
    if (settings.ignored_subjects.includes(val)) {
      showToast('Esta matéria já está na lista.', 'warning');
      return;
    }
    setSettings({
      ...settings,
      ignored_subjects: [...settings.ignored_subjects, val],
    });
    setNewSubject('');
  };

  const handleRemoveSubject = (itemToRemove: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      ignored_subjects: settings.ignored_subjects.filter((s) => s !== itemToRemove),
    });
  };

  const handleAddContractType = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const val = newContractType.trim();
    if (!val || !settings) return;
    if (settings.excluded_contract_types.includes(val)) {
      showToast('Este contrato já está na lista.', 'warning');
      return;
    }
    setSettings({
      ...settings,
      excluded_contract_types: [...settings.excluded_contract_types, val],
    });
    setNewContractType('');
  };

  const handleRemoveContractType = (itemToRemove: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      excluded_contract_types: settings.excluded_contract_types.filter((c) => c !== itemToRemove),
    });
  };

  const toggleContractOption = (contractId: string) => {
    if (!settings) return;
    const exists = settings.excluded_contract_types.includes(contractId);
    const updated = exists
      ? settings.excluded_contract_types.filter((c) => c !== contractId)
      : [...settings.excluded_contract_types, contractId];
    setSettings({
      ...settings,
      excluded_contract_types: updated,
    });
  };

  const handleAddIgnoredEducator = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const val = newEducatorName.trim();
    if (!val) return;
    if (ignoredEducators.includes(val)) {
      showToast('Este nome já está na lista de exclusão.', 'warning');
      return;
    }
    const updated = [...ignoredEducators, val];
    setIgnoredEducators(updated);
    setNewEducatorName('');
    try {
      const unitId = settings?.unit_id || 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
      const norm = normalizeText(val);
      await supabase.from('educators').insert({
        unit_id: unitId,
        name: val,
        normalized_name: norm,
        active: true,
      });
    } catch (err) {
      console.warn('Erro ao salvar educador no Supabase:', err);
    }
    showToast(`Nome "${val}" adicionado à lista de exclusão.`, 'success');
  };

  const handleRemoveIgnoredEducator = async (nameToRemove: string) => {
    setIgnoredEducators(ignoredEducators.filter((n) => n !== nameToRemove));
    try {
      await supabase.from('educators').delete().eq('name', nameToRemove);
    } catch (err) {
      console.warn('Erro ao remover educador do Supabase:', err);
    }
    showToast(`Nome "${nameToRemove}" removido da lista de exclusão.`, 'info');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;

    try {
      setIsSaving(true);
      const { error } = await supabase
        .from('unit_settings')
        .upsert(
          {
            unit_id: settings.unit_id,
            default_lesson_from: settings.default_lesson_from,
            default_lesson_to: settings.default_lesson_to,
            ignored_subjects: settings.ignored_subjects,
            excluded_contract_types: settings.excluded_contract_types,
            extra_blank_rows: settings.extra_blank_rows,
            institutional_blue: settings.institutional_blue,
            institutional_red: settings.institutional_red,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'unit_id' }
        );

      if (error) throw error;
      if (typeof window !== 'undefined' && settings) {
        localStorage.setItem('microlins_unit_settings', JSON.stringify(settings));
      }
      setSuccessMsg(true);
      showToast('Configurações atualizadas com sucesso!', 'success');
      setTimeout(() => setSuccessMsg(false), 3000);
    } catch (err: any) {
      showAlert(
        `Erro ao salvar configurações no banco de dados:\n${err.message || 'Verifique as permissões de acesso.'}`,
        'error',
        'Falha ao Salvar'
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (loading || !settings) {
    return <div className="p-8 text-xs text-slate-400">Carregando configurações...</div>;
  }

  return (
    <div className="p-8 space-y-6 max-w-4xl mx-auto w-full">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Settings className="w-6 h-6 text-[#0f3b7d]" />
          Parâmetros
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Regras de negócio padronizadas e parâmetros de importação
        </p>
      </div>

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>Configurações atualizadas com sucesso!</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Faixa Padrão de Aulas */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#0f3b7d]" /> Faixa de Aulas Padrão
          </h2>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Aula Inicial (De)</label>
              <input
                type="number"
                value={settings.default_lesson_from}
                onChange={(e) => setSettings({ ...settings, default_lesson_from: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f3b7d] focus:outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Aula Final (Até)</label>
              <input
                type="number"
                value={settings.default_lesson_to}
                onChange={(e) => setSettings({ ...settings, default_lesson_to: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f3b7d] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Matérias e Contratos Excluídos - Formato de 2 Colunas e Lista */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Tag className="w-4 h-4 text-[#0f3b7d]" /> Regras de Exclusão de Matérias e Contratos
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Defina as matérias e os tipos contratuais que não devem gerar pedidos de apostilas.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Coluna 1: Lista de Matérias Ignoradas */}
            <div className="space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block">
                    Matérias Ignoradas por Padrão ({settings.ignored_subjects.length})
                  </label>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Alunos com estas matérias não terão apostilas solicitadas (ex: digitação sem material físico).
                  </p>
                </div>

                {/* Lista Vertical com Scroll */}
                <div className="p-2.5 bg-slate-50 border border-slate-200/80 rounded-xl max-h-64 min-h-[140px] overflow-y-auto space-y-1.5">
                  {settings.ignored_subjects.length === 0 ? (
                    <div className="text-xs text-slate-400 italic p-3 text-center">Nenhuma matéria adicionada à lista.</div>
                  ) : (
                    settings.ignored_subjects.map((sub) => (
                      <div
                        key={sub}
                        className="flex items-center justify-between px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 shadow-xs group hover:border-slate-300 transition-colors"
                      >
                        <span className="truncate pr-2">{sub}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveSubject(sub)}
                          className="text-slate-400 hover:text-red-500 rounded p-0.5 transition-colors shrink-0"
                          title={`Remover "${sub}"`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Input para Adicionar Novo Item */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSubject();
                    }
                  }}
                  placeholder="Digitar nome da matéria e pressionar Enter..."
                  className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f3b7d] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleAddSubject()}
                  disabled={!newSubject.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-[#0f3b7d] text-slate-700 hover:text-white rounded-lg text-xs font-semibold transition-all disabled:opacity-40 disabled:hover:bg-slate-100 disabled:hover:text-slate-700 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar</span>
                </button>
              </div>
            </div>

            {/* Coluna 2: Caixas Seletivas de Contratos Excluídos */}
            <div className="space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block">
                    Tipos de Contrato Excluídos ({settings.excluded_contract_types.length})
                  </label>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Marque as caixas seletivas que devem ser ignoradas do pedido de apostilas.
                  </p>
                </div>

                {/* Opções em Caixas Seletivas (Checkboxes Reais) */}
                <div className="p-2.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-1.5 max-h-64 overflow-y-auto">
                  {PRESET_CONTRACT_OPTIONS.map((opt) => {
                    const isChecked = settings.excluded_contract_types.includes(opt.id);
                    return (
                      <div
                        key={opt.id}
                        onClick={() => toggleContractOption(opt.id)}
                        className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border cursor-pointer select-none transition-all ${
                          isChecked
                            ? 'bg-blue-50/70 border-blue-200 text-slate-800 shadow-2xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100/60'
                        }`}
                      >
                        <div
                          className={`w-4 h-4 mt-0.5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                            isChecked
                              ? 'bg-[#0f3b7d] border-[#0f3b7d] text-white'
                              : 'bg-white border-slate-300'
                          }`}
                        >
                          {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-800">{opt.label}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.2 rounded font-semibold ${
                                opt.tag === 'Recomendado'
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : 'bg-slate-200/70 text-slate-600'
                              }`}
                            >
                              {opt.tag}
                            </span>
                          </div>
                          <p className="text-[10.5px] text-slate-500 mt-0.5 leading-tight">{opt.desc}</p>
                        </div>
                      </div>
                    );
                  })}

                  {/* Contratos personalizados cadastrados fora dos presets */}
                  {settings.excluded_contract_types
                    .filter((c) => !PRESET_CONTRACT_OPTIONS.some((p) => p.id === c))
                    .map((customContract) => (
                      <div
                        key={customContract}
                        className="flex items-center justify-between px-3 py-1.5 bg-white border border-blue-200 rounded-lg shadow-2xs"
                      >
                        <div className="flex items-center gap-2">
                          <div className="w-4 h-4 rounded bg-[#0f3b7d] text-white flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </div>
                          <span className="text-xs font-semibold text-slate-800">{customContract}</span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded font-medium bg-slate-100 text-slate-600">
                            Personalizado
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveContractType(customContract)}
                          className="text-slate-400 hover:text-red-500 rounded p-0.5 transition-colors shrink-0"
                          title={`Remover "${customContract}"`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                </div>
              </div>

              {/* Input para Adicionar Novo Tipo de Contrato Personalizado */}
              <div className="space-y-1 pt-1">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newContractType}
                    onChange={(e) => setNewContractType(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddContractType();
                      }
                    }}
                    placeholder="Adicionar outro tipo de contrato..."
                    className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f3b7d] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddContractType()}
                    disabled={!newContractType.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-[#0f3b7d] text-slate-700 hover:text-white rounded-lg text-xs font-semibold transition-all disabled:opacity-40 disabled:hover:bg-slate-100 disabled:hover:text-slate-700 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Adicionar</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 italic flex items-center gap-1 mt-1">
                  <Info className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0 not-italic" />
                  <span>Os contratos marcados com o check azul serão ignorados automaticamente.</span>
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Card 3: Regras de Exclusão por Nomes & Educadores */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <UserX className="w-4 h-4 text-[#0f3b7d]" /> Exclusão por Nomes de Alunos & Educadores
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Alunos com estes nomes nunca terão apostilas solicitadas nem constarão no cronograma de compras (professores, coordenação e contas de teste).
            </p>
          </div>

          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                Nomes Ignorados Atualmente ({ignoredEducators.length})
              </label>

              {/* Grid de Nomes com Remoção Rápida */}
              <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl min-h-[100px] max-h-56 overflow-y-auto">
                {ignoredEducators.length === 0 ? (
                  <div className="text-xs text-slate-400 italic p-3 text-center">
                    Nenhum nome cadastrado para exclusão.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {ignoredEducators.map((name) => (
                      <div
                        key={name}
                        className="flex items-center justify-between px-3 py-2 bg-white border border-slate-200 rounded-lg shadow-2xs group hover:border-slate-300 transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0 pr-1">
                          <UserX className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="text-xs font-medium text-slate-800 truncate" title={name}>
                            {name}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveIgnoredEducator(name)}
                          className="text-slate-400 hover:text-red-500 rounded p-0.5 transition-colors shrink-0"
                          title={`Remover "${name}" da lista de exclusão`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Input para Adicionar Novo Nome à Exclusão */}
            <div className="flex items-center gap-2 max-w-xl">
              <input
                type="text"
                value={newEducatorName}
                onChange={(e) => setNewEducatorName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddIgnoredEducator();
                  }
                }}
                placeholder="Digitar nome completo ou primeiro nome para excluir (ex: Malone de Souza)..."
                className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#0f3b7d] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleAddIgnoredEducator()}
                disabled={!newEducatorName.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-[#0f3b7d] text-slate-700 hover:text-white rounded-lg text-xs font-semibold transition-all disabled:opacity-40 disabled:hover:bg-slate-100 disabled:hover:text-slate-700 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Adicionar Nome</span>
              </button>
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={isSaving}
          className="inline-flex items-center gap-2 bg-[#0f3b7d] hover:bg-[#0a2e68] text-white px-6 py-2.5 rounded-xl font-bold text-xs shadow-md transition-all disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{isSaving ? 'Salvando...' : 'Salvar Parâmetros'}</span>
        </button>
      </form>
    </div>
  );
}
