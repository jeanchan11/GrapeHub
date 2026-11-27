// Roadmap IA (19/11/2026) — as IAs de fechamento em construção dentro do CRM da Grape.
// Quadro por etapa (Ideia → Desenvolvimento → Testes → No ar, + Pausada), arrastar muda a etapa.
// Clicar abre o popup com Visão geral, Testes (registro de cada teste e resultado) e Histórico.
// Servidor: src/routes/roadmap-ia.ts.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core';
import {
  Lightbulb, Code2, FlaskConical, Rocket, PauseCircle, Plus, Calendar, CheckCircle2, XCircle, CircleDot,
  Trash2, Link2, MessageSquare, ArrowRight, UserRound, Sparkles, Flag,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import SplitHeadline from '../components/SplitHeadline';
import { Modal } from '../components/ui/Modal';
import { Abas } from '../components/ui/Abas';
import { EstadoVazio } from '../components/ui/EstadoVazio';
import { CarregandoBloco } from '../components/LoadingSpinner';
import { CartaoKpi } from '../components/graficos';
import { designSystem } from '../design-system';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/confirm';
import { hojeLocal } from '../lib/dataBanco';
import { auth } from '../firebase';

// ── Tipos e configuração ───────────────────────────────────────────────────────

type Etapa = 'ideia' | 'desenvolvimento' | 'testes' | 'no_ar' | 'pausada';
type Resultado = 'aprovado' | 'parcial' | 'reprovado';

type IA = {
  id: number; page_id: string; nome: string; objetivo: string | null; onde_atua: string | null;
  descricao: string | null; metrica: string | null; proximo_passo: string | null; status: Etapa; progresso: number;
  responsavel: string | null; responsavel_nome: string | null; prazo: string | null;
  testes?: number; aprovados?: number; parciais?: number; reprovados?: number;
  ultimo_dia?: string | null; ultimo_resultado?: Resultado | null;
};
type Teste = {
  id: number; dia: string; cenario: string; resultado: Resultado; nota: number | null; observacao: string | null;
  link: string | null; testado_por: string | null; testado_por_nome: string | null;
};
type Evento = { id: number; tipo: string; texto: string; autor_nome: string | null; criado_em: string };
type Pessoa = { email: string; name: string };

const ETAPAS: { id: Etapa; rotulo: string; Icone: LucideIcon; cor: string; dica: string }[] = [
  { id: 'ideia', rotulo: 'Ideia', Icone: Lightbulb, cor: '#94a3b8', dica: 'Ainda no papel' },
  { id: 'desenvolvimento', rotulo: 'Desenvolvimento', Icone: Code2, cor: '#8b5cf6', dica: 'Sendo construída' },
  { id: 'testes', rotulo: 'Testes', Icone: FlaskConical, cor: '#f59e0b', dica: 'Rodando em teste' },
  { id: 'no_ar', rotulo: 'No ar', Icone: Rocket, cor: '#10b981', dica: 'Em uso no CRM' },
  { id: 'pausada', rotulo: 'Pausada', Icone: PauseCircle, cor: '#64748b', dica: 'Parada por enquanto' },
];
const etapaDe = (id: string) => ETAPAS.find(e => e.id === id) || ETAPAS[0];

const RESULTADOS: { id: Resultado; rotulo: string; Icone: LucideIcon; cor: string }[] = [
  { id: 'aprovado', rotulo: 'Aprovado', Icone: CheckCircle2, cor: '#10b981' },
  { id: 'parcial', rotulo: 'Parcial', Icone: CircleDot, cor: '#f59e0b' },
  { id: 'reprovado', rotulo: 'Reprovado', Icone: XCircle, cor: '#f43f5e' },
];
const resultadoDe = (id: string) => RESULTADOS.find(r => r.id === id) || RESULTADOS[1];

const ddmm = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
const ddmmaa = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : '');
const primeiroNome = (n?: string | null) => (n || '').split(' ')[0];
const iniciais = (n?: string | null) => (n || '?').split(' ').filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
const somarDias = (dias: number) => {
  const d = new Date(); d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function api<T = any>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || `Erro ${r.status}`);
  return j as T;
}

const rotuloCampo = 'block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5';
const campo = designSystem.input.field;

// ── Página ─────────────────────────────────────────────────────────────────────

export default function RoadmapIA({ activePage = 'roadmap-ia', pageLabel }: { activePage?: string; pageLabel?: string }) {
  const [itens, setItens] = useState<IA[] | null>(null);
  const [testes30, setTestes30] = useState<{ total: number; aprovados: number }>({ total: 0, aprovados: 0 });
  const [aberto, setAberto] = useState<number | 'nova' | null>(null);
  const [novaEtapa, setNovaEtapa] = useState<Etapa>('ideia');
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [arrastando, setArrastando] = useState<IA | null>(null);

  const carregar = useCallback(async () => {
    try {
      const j = await api<{ itens: IA[]; testes_30d: { total: number; aprovados: number } }>(`/api/roadmap-ia?page_id=${encodeURIComponent(activePage)}`);
      setItens(j.itens);
      setTestes30(j.testes_30d || { total: 0, aprovados: 0 });
    } catch (e: any) {
      toast.error(e.message);
      setItens(prev => prev || []);
    }
  }, [activePage]);

  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => {
    fetch('/api/users').then(r => (r.ok ? r.json() : [])).then((l: any[]) =>
      setPessoas(l.filter(p => p.email && p.name).map(p => ({ email: String(p.email).toLowerCase(), name: p.name }))
        .sort((a, b) => a.name.localeCompare(b.name)))).catch(() => {});
  }, []);

  const porEtapa = useMemo(() => {
    const m: Record<Etapa, IA[]> = { ideia: [], desenvolvimento: [], testes: [], no_ar: [], pausada: [] };
    for (const i of itens || []) (m[i.status] || m.ideia).push(i);
    return m;
  }, [itens]);

  const sensores = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const aoComecar = (e: DragStartEvent) => setArrastando((itens || []).find(i => i.id === e.active.id) || null);
  const aoSoltar = async (e: DragEndEvent) => {
    setArrastando(null);
    const ia = (itens || []).find(i => i.id === e.active.id);
    const destino = e.over?.id as Etapa | undefined;
    if (!ia || !destino || destino === ia.status) return;
    const antes = itens;
    setItens(l => (l || []).map(i => (i.id === ia.id ? { ...i, status: destino, progresso: destino === 'no_ar' ? 100 : i.progresso } : i)));
    try {
      await api(`/api/roadmap-ia/${ia.id}`, { method: 'PATCH', body: JSON.stringify({ status: destino }) });
      toast.success(`${ia.nome} → ${etapaDe(destino).rotulo}`);
    } catch (err: any) {
      setItens(antes);
      toast.error(err.message);
    }
  };

  const nome = pageLabel || 'Roadmap IA';
  const i = nome.lastIndexOf(' ');
  const taxa = testes30.total ? Math.round((testes30.aprovados / testes30.total) * 100) : null;

  if (!itens) return <div className="p-6 lg:p-8"><CarregandoBloco /></div>;

  return (
    <div className="px-6 lg:px-8 pt-6 pb-10 flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SplitHeadline text={i > 0 ? nome.slice(0, i + 1) : ''} highlight={i > 0 ? nome.slice(i + 1) : nome}
          subtitle="As IAs de fechamento do CRM da Grape: o que está em construção, em teste e no ar." />
        <button className={designSystem.button.principal} onClick={() => { setNovaEtapa('ideia'); setAberto('nova'); }}>
          <Plus size={16} /> Nova IA
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <CartaoKpi titulo="Em desenvolvimento" valor={porEtapa.desenvolvimento.length}
          apoio={porEtapa.ideia.length ? `+ ${porEtapa.ideia.length} na fila de ideias` : 'Sendo construídas agora'} />
        <CartaoKpi titulo="Em teste" valor={porEtapa.testes.length} apoio="Rodando com leads de verdade ou simulados" />
        <CartaoKpi titulo="No ar" valor={porEtapa.no_ar.length}
          apoio={porEtapa.pausada.length ? `${porEtapa.pausada.length} pausada${porEtapa.pausada.length > 1 ? 's' : ''}` : 'Em uso no CRM'} />
        <CartaoKpi titulo="Testes aprovados" pilula="30 dias" valor={taxa == null ? '—' : `${taxa}%`}
          apoio={testes30.total ? `${testes30.aprovados} de ${testes30.total} testes` : 'Nenhum teste nos últimos 30 dias'} />
      </div>

      {itens.length === 0 ? (
        <div className="gf-cartao">
          <EstadoVazio Icone={Sparkles} titulo="Nenhuma IA no roadmap ainda"
            descricao="Cadastre as IAs de fechamento que estão sendo pensadas ou construídas para o CRM e registre cada teste."
            acao={<button className={designSystem.button.principal} onClick={() => setAberto('nova')}><Plus size={16} /> Nova IA</button>} />
        </div>
      ) : (
        <DndContext sensors={sensores} onDragStart={aoComecar} onDragEnd={aoSoltar} onDragCancel={() => setArrastando(null)}>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3 items-start">
            {ETAPAS.map(et => (
              <Coluna key={et.id} etapa={et} itens={porEtapa[et.id]}
                onAbrir={id => setAberto(id)}
                onNova={() => { setNovaEtapa(et.id); setAberto('nova'); }} />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {arrastando ? <CartaoIA ia={arrastando} levantado /> : null}
          </DragOverlay>
        </DndContext>
      )}

      {aberto !== null && (
        <PopupIA
          id={aberto === 'nova' ? null : aberto}
          etapaInicial={novaEtapa}
          pageId={activePage}
          pessoas={pessoas}
          onClose={() => setAberto(null)}
          onMudou={carregar}
          onCriada={id => { carregar(); setAberto(id); }}
        />
      )}
    </div>
  );
}

// ── Quadro ─────────────────────────────────────────────────────────────────────

function Coluna({ etapa, itens, onAbrir, onNova }: {
  etapa: typeof ETAPAS[number]; itens: IA[]; onAbrir: (id: number) => void; onNova: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: etapa.id });
  return (
    <div className="flex flex-col min-w-0">
      <div className="flex items-center justify-between gap-2 px-1 pb-2.5">
        <div className="flex items-center gap-2 min-w-0" title={etapa.dica}>
          <etapa.Icone size={15} style={{ color: etapa.cor }} className="shrink-0" />
          <span className="text-[13px] font-semibold text-dark-text truncate">{etapa.rotulo}</span>
          <span className="numero text-[12px] text-slate-400">{itens.length}</span>
        </div>
        <button onClick={onNova} title={`Nova IA em ${etapa.rotulo}`}
          className="p-1 rounded-md text-slate-400 hover:text-violet-500 hover:bg-violet-500/10 transition-colors">
          <Plus size={15} />
        </button>
      </div>
      <div ref={setNodeRef}
        className={`flex flex-col gap-2 rounded-2xl p-2 min-h-[160px] transition-colors border border-dashed ${
          isOver ? 'border-violet-500/50 bg-violet-500/[0.06]' : 'border-transparent bg-black/[0.025] dark:bg-white/[0.025]'}`}>
        {itens.map(ia => <CartaoArrastavel key={ia.id} ia={ia} onAbrir={() => onAbrir(ia.id)} />)}
        {itens.length === 0 && (
          <p className="py-8 text-center text-[12px] text-slate-400 dark:text-slate-500">Arraste uma IA para cá</p>
        )}
      </div>
    </div>
  );
}

function CartaoArrastavel({ ia, onAbrir }: { ia: IA; onAbrir: () => void }) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: ia.id });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} onClick={onAbrir}
      className={`outline-none ${isDragging ? 'opacity-30' : ''}`}>
      <CartaoIA ia={ia} />
    </div>
  );
}

function CartaoIA({ ia, levantado = false }: { ia: IA; levantado?: boolean }) {
  const et = etapaDe(ia.status);
  const atrasada = !!ia.prazo && ia.prazo < hojeLocal() && ia.status !== 'no_ar' && ia.status !== 'pausada';
  const ult = ia.ultimo_resultado ? resultadoDe(ia.ultimo_resultado) : null;
  return (
    <div className={`rounded-xl border p-3.5 cursor-pointer select-none transition-all bg-white dark:bg-dark-card ${
      levantado ? 'shadow-2xl rotate-[1.5deg] border-violet-500/40 cursor-grabbing'
        : 'border-black/[0.06] dark:border-white/[0.06] hover:border-violet-500/30 hover:shadow-md'}`}>
      <p className="text-[13.5px] font-semibold leading-snug text-dark-text">{ia.nome}</p>
      {ia.objetivo && <p className="mt-1 text-[12px] leading-snug text-slate-500 dark:text-slate-400 line-clamp-2">{ia.objetivo}</p>}
      {ia.onde_atua && (
        <span className="mt-2 inline-block max-w-full truncate rounded-md px-1.5 py-0.5 text-[10.5px] font-medium bg-violet-500/10 text-violet-600 dark:text-violet-300">
          {ia.onde_atua}
        </span>
      )}

      <div className="mt-3 flex items-center gap-2">
        <div className="h-1.5 flex-1 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
          <div className="h-full rounded-full transition-all" style={{ width: `${ia.progresso}%`, background: et.cor }} />
        </div>
        <span className="numero text-[11px] text-slate-500 w-8 text-right">{ia.progresso}%</span>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-1.5 min-w-0">
          {ia.responsavel_nome ? (
            <>
              <span className="w-5 h-5 shrink-0 rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-300 text-[9px] font-bold flex items-center justify-center">
                {iniciais(ia.responsavel_nome)}
              </span>
              <span className="truncate">{primeiroNome(ia.responsavel_nome)}</span>
            </>
          ) : <span className="text-slate-400">Sem responsável</span>}
        </div>
        {ia.prazo && (
          <span className={`flex items-center gap-1 shrink-0 ${atrasada ? 'text-rose-500 font-semibold' : ''}`} title={atrasada ? 'Prazo vencido' : 'Prazo'}>
            <Calendar size={11} /> {ddmm(ia.prazo)}
          </span>
        )}
      </div>

      {!!ia.testes && (
        <div className="mt-2.5 pt-2.5 border-t border-black/[0.05] dark:border-white/[0.05] flex items-center justify-between gap-2 text-[11.5px]">
          <span className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
            <FlaskConical size={11} /> {ia.testes} teste{ia.testes > 1 ? 's' : ''} · <span className="text-emerald-600 dark:text-emerald-400">{ia.aprovados} ok</span>
          </span>
          {ult && (
            <span className="flex items-center gap-1 font-medium" style={{ color: ult.cor }} title={`Último teste em ${ddmm(ia.ultimo_dia)}`}>
              <ult.Icone size={11} /> {ddmm(ia.ultimo_dia)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// ── Popup da IA ────────────────────────────────────────────────────────────────

type Aba = 'geral' | 'testes' | 'historico';
const VAZIA = (etapa: Etapa): Partial<IA> => ({
  nome: '', objetivo: '', onde_atua: '', descricao: '', metrica: '', proximo_passo: '', status: etapa, progresso: 0,
  responsavel: String(auth.currentUser?.email || '').toLowerCase() || null, prazo: null,
});

function PopupIA({ id, etapaInicial, pageId, pessoas, onClose, onMudou, onCriada }: {
  id: number | null; etapaInicial: Etapa; pageId: string; pessoas: Pessoa[];
  onClose: () => void; onMudou: () => void; onCriada: (id: number) => void;
}) {
  const nova = id === null;
  const [ia, setIa] = useState<(IA & { lista_testes: Teste[]; eventos: Evento[] }) | null>(null);
  const [rascunho, setRascunho] = useState<Partial<IA>>(() => VAZIA(etapaInicial));
  const [aba, setAba] = useState<Aba>('geral');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    if (id === null) return;
    try {
      const j = await api(`/api/roadmap-ia/${id}`);
      setIa(j);
      setRascunho(j);
    } catch (e: any) { toast.error(e.message); onClose(); }
  }, [id, onClose]);
  useEffect(() => { carregar(); }, [carregar]);

  const CAMPOS: (keyof IA)[] = ['nome', 'objetivo', 'onde_atua', 'descricao', 'metrica', 'proximo_passo', 'status', 'progresso', 'responsavel', 'prazo'];
  const mudou = nova ? !!String(rascunho.nome || '').trim()
    : !!ia && CAMPOS.some(c => String(rascunho[c] ?? '') !== String((ia as any)[c] ?? ''));
  const set = <K extends keyof IA>(k: K, v: IA[K] | null) => setRascunho(r => ({ ...r, [k]: v }));

  const salvar = async () => {
    if (!String(rascunho.nome || '').trim()) { toast.error('Dê um nome para a IA'); return; }
    setSalvando(true);
    try {
      const corpo: any = {};
      for (const c of CAMPOS) corpo[c] = rascunho[c] ?? null;
      if (nova) {
        const criada = await api<IA>('/api/roadmap-ia', { method: 'POST', body: JSON.stringify({ ...corpo, page_id: pageId }) });
        toast.success('IA criada');
        onCriada(criada.id);
      } else {
        await api(`/api/roadmap-ia/${id}`, { method: 'PATCH', body: JSON.stringify(corpo) });
        toast.success('Salvo');
        await carregar();
        onMudou();
      }
    } catch (e: any) { toast.error(e.message); } finally { setSalvando(false); }
  };

  const apagar = async () => {
    if (!ia) return;
    const ok = await confirmDialog({
      title: 'Apagar IA', danger: true, confirmText: 'Apagar',
      message: `Apagar "${ia.nome}" do roadmap? Os ${ia.lista_testes.length} testes e o histórico vão junto. Não dá para desfazer.`,
    });
    if (!ok) return;
    try {
      await api(`/api/roadmap-ia/${ia.id}`, { method: 'DELETE' });
      toast.success('IA apagada');
      onMudou();
      onClose();
    } catch (e: any) { toast.error(e.message); }
  };

  const fechar = async () => {
    if (mudou && aba === 'geral' && !(await confirmDialog({ title: 'Sair sem salvar?', message: 'As alterações da Visão geral vão se perder.', confirmText: 'Sair' }))) return;
    onClose();
  };

  const et = etapaDe(String(rascunho.status || 'ideia'));
  const carregando = !nova && !ia;

  return (
    <Modal isOpen onClose={fechar} maxWidth="max-w-3xl" fecharAoClicarFora={!mudou}
      title={nova ? 'Nova IA' : (ia?.nome || 'Carregando…')}
      icon={<et.Icone size={20} style={{ color: et.cor }} />}
      headerContent={!nova && ia ? (
        <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: `${et.cor}1f`, color: et.cor }}>{et.rotulo}</span>
      ) : undefined}
      tabs={nova ? undefined : (
        <Abas<Aba> ativa={aba} onChange={setAba} abas={[
          { id: 'geral', rotulo: 'Visão geral' },
          { id: 'testes', rotulo: 'Testes', contador: ia?.lista_testes.length },
          { id: 'historico', rotulo: 'Histórico' },
        ]} />
      )}
      footer={aba === 'geral' ? (
        <div className="flex w-full items-center justify-between gap-3">
          {!nova && ia ? (
            <button onClick={apagar} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-400 hover:text-rose-500 transition-colors">
              <Trash2 size={15} /> Apagar
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button className={designSystem.button.secundario} onClick={fechar}>{nova ? 'Cancelar' : 'Fechar'}</button>
            <button className={designSystem.button.principal} onClick={salvar} disabled={!mudou || salvando}>
              {salvando ? 'Salvando…' : nova ? 'Criar IA' : 'Salvar'}
            </button>
          </div>
        </div>
      ) : undefined}
    >
      {carregando ? <CarregandoBloco /> : aba === 'geral' ? (
        <VisaoGeral r={rascunho} set={set} pessoas={pessoas} nova={nova} />
      ) : aba === 'testes' && ia ? (
        <AbaTestes ia={ia} onMudou={async () => { await carregar(); onMudou(); }} />
      ) : ia ? (
        <AbaHistorico ia={ia} onMudou={async () => { await carregar(); onMudou(); }} />
      ) : null}
    </Modal>
  );
}

function VisaoGeral({ r, set, pessoas, nova }: {
  r: Partial<IA>; set: <K extends keyof IA>(k: K, v: IA[K] | null) => void; pessoas: Pessoa[]; nova: boolean;
}) {
  const responsaveis = useMemo(() => {
    const l = [...pessoas];
    if (r.responsavel && !l.some(p => p.email === r.responsavel)) l.unshift({ email: r.responsavel, name: r.responsavel_nome || r.responsavel });
    return l;
  }, [pessoas, r.responsavel, r.responsavel_nome]);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <label className={rotuloCampo}>Nome da IA</label>
        <input className={campo} value={r.nome || ''} autoFocus={nova} maxLength={200}
          placeholder="Ex.: SDR de WhatsApp, Follow-up de no-show, Closer de proposta"
          onChange={e => set('nome', e.target.value)} />
      </div>

      <div>
        <label className={rotuloCampo}>Etapa</label>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
          {ETAPAS.map(e => {
            const sel = r.status === e.id;
            return (
              <button key={e.id} type="button" onClick={() => set('status', e.id)}
                className={`flex items-center justify-center gap-1.5 h-9 rounded-lg text-[12.5px] font-semibold border transition-colors ${
                  sel ? 'border-transparent' : 'border-black/10 dark:border-white/10 text-slate-500 hover:text-dark-text'}`}
                style={sel ? { background: `${e.cor}22`, color: e.cor } : undefined}>
                <e.Icone size={14} /> {e.rotulo}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="sm:col-span-1">
          <label className={rotuloCampo}>Progresso · <span className="numero normal-case">{r.progresso ?? 0}%</span></label>
          <input type="range" min={0} max={100} step={5} value={r.progresso ?? 0}
            onChange={e => set('progresso', Number(e.target.value))}
            className="w-full h-11 accent-violet-600 cursor-pointer" />
        </div>
        <div>
          <label className={rotuloCampo}>Responsável</label>
          <select className={campo} value={r.responsavel || ''} onChange={e => set('responsavel', e.target.value || null)}>
            <option value="">Sem responsável</option>
            {responsaveis.map(p => <option key={p.email} value={p.email}>{p.name}</option>)}
          </select>
        </div>
        <div>
          <label className={rotuloCampo}>Prazo</label>
          <div className="flex gap-1.5">
            <input type="date" className={campo} value={r.prazo || ''} onChange={e => set('prazo', e.target.value || null)} />
          </div>
          {!r.prazo && (
            <div className="mt-1.5 flex gap-1">
              {[7, 15, 30].map(d => (
                <button key={d} type="button" onClick={() => set('prazo', somarDias(d))}
                  className="rounded-md px-1.5 py-0.5 text-[11px] text-slate-500 hover:text-violet-500 hover:bg-violet-500/10">+{d} dias</button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div>
        <label className={rotuloCampo}>O que ela faz</label>
        <textarea className={`${campo} min-h-[72px] resize-y`} value={r.objetivo || ''}
          placeholder="Ex.: Responde o lead no WhatsApp em até 1 minuto, qualifica pelo nicho e faturamento e marca a reunião no cal.com."
          onChange={e => set('objetivo', e.target.value)} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className={rotuloCampo}>Onde atua no CRM</label>
          <input className={campo} value={r.onde_atua || ''} maxLength={300}
            placeholder="Ex.: Pré-vendas · WhatsApp" onChange={e => set('onde_atua', e.target.value)} />
        </div>
        <div>
          <label className={rotuloCampo}>Próximo passo</label>
          <input className={campo} value={r.proximo_passo || ''}
            placeholder="Ex.: Testar com 20 leads reais da campanha de bancário" onChange={e => set('proximo_passo', e.target.value)} />
        </div>
      </div>

      <div>
        <label className={rotuloCampo}>Como saber se funciona</label>
        <textarea className={`${campo} min-h-[60px] resize-y`} value={r.metrica || ''}
          placeholder="Ex.: 40% dos leads respondidos viram reunião marcada, sem humano; nenhuma resposta errada sobre preço."
          onChange={e => set('metrica', e.target.value)} />
      </div>

      <div>
        <label className={rotuloCampo}>Notas técnicas</label>
        <textarea className={`${campo} min-h-[90px] resize-y`} value={r.descricao || ''}
          placeholder="Prompt, ferramentas, integrações, limitações conhecidas…" onChange={e => set('descricao', e.target.value)} />
      </div>
    </div>
  );
}

function AbaTestes({ ia, onMudou }: { ia: IA & { lista_testes: Teste[] }; onMudou: () => Promise<void> }) {
  const [form, setForm] = useState({ cenario: '', resultado: '' as Resultado | '', nota: '', dia: hojeLocal(), observacao: '', link: '' });
  const [enviando, setEnviando] = useState(false);
  const eu = String(auth.currentUser?.email || '').toLowerCase();
  const t = ia.lista_testes;
  const aprov = t.filter(x => x.resultado === 'aprovado').length;
  const notas = t.map(x => x.nota).filter((x): x is number => x != null);

  const registrar = async () => {
    if (!form.cenario.trim()) { toast.error('Descreva o que foi testado'); return; }
    if (!form.resultado) { toast.error('Escolha o resultado'); return; }
    setEnviando(true);
    try {
      await api(`/api/roadmap-ia/${ia.id}/testes`, { method: 'POST', body: JSON.stringify(form) });
      setForm({ cenario: '', resultado: '', nota: '', dia: hojeLocal(), observacao: '', link: '' });
      toast.success('Teste registrado');
      await onMudou();
    } catch (e: any) { toast.error(e.message); } finally { setEnviando(false); }
  };

  const apagar = async (x: Teste) => {
    if (!(await confirmDialog({ title: 'Apagar teste', danger: true, confirmText: 'Apagar', message: `Apagar o teste "${x.cenario}" de ${ddmm(x.dia)}?` }))) return;
    try { await api(`/api/roadmap-ia/testes/${x.id}`, { method: 'DELETE' }); await onMudou(); } catch (e: any) { toast.error(e.message); }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.06] p-4 flex flex-col gap-3">
        <p className="text-[13px] font-semibold text-dark-text">Registrar teste</p>
        <input className={campo} value={form.cenario} maxLength={500} placeholder="O que foi testado (ex.: lead pergunta preço antes de qualificar)"
          onChange={e => setForm(f => ({ ...f, cenario: e.target.value }))} />
        <div className="flex flex-wrap items-center gap-2">
          {RESULTADOS.map(r => {
            const sel = form.resultado === r.id;
            return (
              <button key={r.id} type="button" onClick={() => setForm(f => ({ ...f, resultado: r.id }))}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-[12.5px] font-semibold border transition-colors ${
                  sel ? 'border-transparent' : 'border-black/10 dark:border-white/10 text-slate-500 hover:text-dark-text'}`}
                style={sel ? { background: `${r.cor}22`, color: r.cor } : undefined}>
                <r.Icone size={14} /> {r.rotulo}
              </button>
            );
          })}
          <div className="flex items-center gap-2 ml-auto">
            <input type="number" min={0} max={10} className={`${campo} !w-24 !py-2`} placeholder="Nota 0–10" value={form.nota}
              onChange={e => setForm(f => ({ ...f, nota: e.target.value }))} />
            <input type="date" className={`${campo} !w-auto !py-2`} value={form.dia} onChange={e => setForm(f => ({ ...f, dia: e.target.value }))} />
          </div>
        </div>
        <textarea className={`${campo} min-h-[64px] resize-y`} value={form.observacao}
          placeholder="O que aconteceu, o que errou, o que mudar" onChange={e => setForm(f => ({ ...f, observacao: e.target.value }))} />
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${campo} flex-1 !py-2`} value={form.link} placeholder="Link da conversa, gravação ou print (opcional)"
            onChange={e => setForm(f => ({ ...f, link: e.target.value }))} />
          <button className={designSystem.button.principal} onClick={registrar} disabled={enviando}>
            <FlaskConical size={15} /> {enviando ? 'Registrando…' : 'Registrar'}
          </button>
        </div>
      </div>

      {t.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-slate-500 dark:text-slate-400">
          <span><b className="numero font-normal text-dark-text">{t.length}</b> testes</span>
          <span><b className="numero font-normal text-emerald-600 dark:text-emerald-400">{Math.round((aprov / t.length) * 100)}%</b> aprovados</span>
          {notas.length > 0 && <span>nota média <b className="numero font-normal text-dark-text">{(notas.reduce((a, b) => a + b, 0) / notas.length).toFixed(1).replace('.', ',')}</b></span>}
        </div>
      )}

      {t.length === 0 ? (
        <EstadoVazio Icone={FlaskConical} titulo="Nenhum teste registrado" descricao="Cada rodada de teste entra aqui com o resultado, para ver a IA amadurecer." />
      ) : (
        <div className="flex flex-col gap-2">
          {t.map(x => {
            const r = resultadoDe(x.resultado);
            return (
              <div key={x.id} className="group rounded-xl border border-black/[0.06] dark:border-white/[0.06] px-4 py-3">
                <div className="flex items-start gap-3">
                  <r.Icone size={17} className="mt-0.5 shrink-0" style={{ color: r.cor }} />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <p className="text-[13.5px] font-medium text-dark-text">{x.cenario}</p>
                      <span className="text-[11.5px] font-semibold" style={{ color: r.cor }}>{r.rotulo}</span>
                      {x.nota != null && <span className="numero text-[11.5px] text-slate-500">nota {x.nota}</span>}
                    </div>
                    {x.observacao && <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{x.observacao}</p>}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 text-[11.5px] text-slate-400">
                      <span>{ddmmaa(x.dia)}</span>
                      {x.testado_por_nome && <span className="flex items-center gap-1"><UserRound size={11} /> {x.testado_por_nome}</span>}
                      {x.link && (
                        <a href={x.link} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-violet-500 hover:underline">
                          <Link2 size={11} /> abrir
                        </a>
                      )}
                    </div>
                  </div>
                  {x.testado_por === eu && (
                    <button onClick={() => apagar(x)} title="Apagar teste"
                      className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-slate-400 hover:text-rose-500 transition-all">
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const ICONE_EVENTO: Record<string, LucideIcon> = {
  criada: Sparkles, status: ArrowRight, progresso: Flag, teste: FlaskConical, nota: MessageSquare,
  responsavel: UserRound, prazo: Calendar,
};

function AbaHistorico({ ia, onMudou }: { ia: IA & { eventos: Evento[] }; onMudou: () => Promise<void> }) {
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const anotar = async () => {
    if (!texto.trim()) return;
    setEnviando(true);
    try {
      await api(`/api/roadmap-ia/${ia.id}/notas`, { method: 'POST', body: JSON.stringify({ texto }) });
      setTexto('');
      await onMudou();
    } catch (e: any) { toast.error(e.message); } finally { setEnviando(false); }
  };
  const quando = (s: string) => new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex gap-2">
        <input className={`${campo} flex-1`} value={texto} maxLength={2000} placeholder="Anotar um avanço, decisão ou problema…"
          onChange={e => setTexto(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') anotar(); }} />
        <button className={designSystem.button.principal} onClick={anotar} disabled={enviando || !texto.trim()}>Anotar</button>
      </div>
      <div className="flex flex-col">
        {ia.eventos.map((ev, idx) => {
          const Ic = ICONE_EVENTO[ev.tipo] || MessageSquare;
          return (
            <div key={ev.id} className="flex gap-3">
              <div className="flex flex-col items-center">
                <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center ${ev.tipo === 'nota' ? 'bg-violet-500/15 text-violet-500' : 'bg-black/[0.05] dark:bg-white/[0.06] text-slate-500'}`}>
                  <Ic size={13} />
                </span>
                {idx < ia.eventos.length - 1 && <span className="w-px flex-1 bg-black/[0.07] dark:bg-white/[0.07] my-1" />}
              </div>
              <div className="pb-4 min-w-0">
                <p className={`text-[13px] leading-snug ${ev.tipo === 'nota' ? 'text-dark-text' : 'text-slate-600 dark:text-slate-300'} whitespace-pre-wrap`}>{ev.texto}</p>
                <p className="mt-0.5 text-[11.5px] text-slate-400">{ev.autor_nome ? `${ev.autor_nome} · ` : ''}{quando(ev.criado_em)}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
