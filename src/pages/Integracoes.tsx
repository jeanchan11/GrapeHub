// Integrações (27/11/2026) — no molde da página do GrapeCRM. Por enquanto um conector: o Claude.
// Gera a chave (de um projeto ou do sistema), mostra o endereço para colar no Claude
// (Configurações › Conectores › Adicionar conector personalizado), lista as chaves e o registro.
// Servidor: src/routes/claude-conector.ts.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, Copy, Check, Eye, KeyRound, Plus, Trash2, FolderKanban, Database, Search } from 'lucide-react';
import SplitHeadline from '../components/SplitHeadline';
import { Modal } from '../components/ui/Modal';
import { EstadoVazio } from '../components/ui/EstadoVazio';
import { CarregandoBloco } from '../components/LoadingSpinner';
import { designSystem } from '../design-system';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/confirm';

type ChaveLinha = {
  id: string; nome: string; final: string; escopo: 'projeto' | 'sistema'; project_id: string | null; projeto: string | null;
  criado_por: string; criado_por_nome: string | null; criado_em: string; usado_em: string | null; revogada_em: string | null; pode_anotar?: boolean;
};
type Registro = { id: number; ferramenta: string; argumentos: any; erro: string | null; criado_em: string; chave: string; escopo?: string; projeto?: string | null; alterou?: boolean; desfeito_em?: string | null };
type Projeto = { id: string; partner: string; pagina: string };
type Dados = { chaves: ChaveLinha[]; registro: Registro[]; projetos: Projeto[]; pode_sistema: boolean };

async function api<T = any>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || `Erro ${r.status}`);
  return j as T;
}
const quando = (s?: string | null) => (s ? new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const ROTULO_FERRAMENTA: Record<string, string> = {
  ver_projeto: 'Ficha do projeto', historico_projeto: 'Histórico do projeto', resultados_anuncios: 'Resultados dos anúncios',
  evolucao_resultado: 'Evolução do resultado', nps_e_risco: 'NPS e risco de churn', ver_tabelas: 'Viu as tabelas', consultar_banco: 'Consultou o banco',
  registrar_reuniao: 'Registrou reunião', comentar: 'Comentou', anotar_otimizacao: 'Anotou otimização', mudar_produto: 'Mudou produto',
  mudar_resultado_projeto: 'Mudou resultado do projeto',
};
// Resumo do que uma escrita fez, para a linha do registro
const resumoEscrita = (r: Registro) => {
  const a = r.argumentos || {};
  if (r.ferramenta === 'registrar_reuniao') return `${a.titulo || ''} · ${a.data || ''}`;
  if (r.ferramenta === 'comentar') return String(a.texto || '').slice(0, 120);
  if (r.ferramenta === 'anotar_otimizacao') return `${a.produto || ''}: ${String(a.texto || '').slice(0, 100)}`;
  if (r.ferramenta === 'mudar_produto') return `${a.produto || ''} → ${['resultado', 'status', 'verba', 'veiculacao', 'pagamento'].filter(c => a[c] != null).map(c => `${c} ${a[c]}`).join(', ')}`;
  if (r.ferramenta === 'mudar_resultado_projeto') return `→ ${a.resultado || ''}`;
  return '';
};

// Linha do registro com o Desfazer para o que o Claude escreveu
function LinhaRegistro({ r, mostrarOrigem, podeDesfazer, onMudou }: { r: Registro; mostrarOrigem: boolean; podeDesfazer: boolean; onMudou: () => void }) {
  const [indo, setIndo] = useState(false);
  const desfazer = async () => {
    if (!await confirmDialog({ title: 'Desfazer', danger: true, confirmText: 'Desfazer', message: `Desfazer "${ROTULO_FERRAMENTA[r.ferramenta] || r.ferramenta}" (${quando(r.criado_em)})? O que o Claude criou some e o que ele mudou volta ao valor de antes.` })) return;
    setIndo(true);
    try { await api(`/api/integracoes/claude/registro/${r.id}/desfazer`, { method: 'POST' }); toast.success('Desfeito'); onMudou(); }
    catch (e: any) { toast.error(e.message); } finally { setIndo(false); }
  };
  const resumo = r.alterou ? resumoEscrita(r) : '';
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 text-[12.5px]">
      <span className="w-[118px] shrink-0 text-slate-400">{quando(r.criado_em)}</span>
      <span className={`font-medium ${r.alterou ? 'text-violet-600 dark:text-violet-300' : 'text-dark-text'} ${r.desfeito_em ? 'line-through opacity-60' : ''}`}>{ROTULO_FERRAMENTA[r.ferramenta] || r.ferramenta}</span>
      <span className="text-slate-500">{mostrarOrigem ? `${r.escopo === 'sistema' ? 'sistema' : r.projeto} · ` : ''}{r.chave}</span>
      {r.alterou && !r.erro && (r.desfeito_em
        ? <span className="ml-auto text-[11.5px] text-slate-400">desfeito {quando(r.desfeito_em)}</span>
        : podeDesfazer && <button onClick={desfazer} disabled={indo} className="ml-auto text-[12px] font-medium text-slate-400 hover:text-rose-500 disabled:opacity-50">{indo ? 'Desfazendo…' : 'Desfazer'}</button>)}
      {resumo && <span className="basis-full truncate text-[11.5px] text-slate-500">{resumo}</span>}
      {r.ferramenta === 'consultar_banco' && r.argumentos?.sql && <code className="basis-full truncate text-[11.5px] text-slate-400">{String(r.argumentos.sql)}</code>}
      {r.erro && <span className="basis-full text-[11.5px] text-rose-500 truncate">{r.erro}</span>}
    </div>
  );
}

// Escolha do tipo da chave de projeto
function TipoChave({ anota, onChange }: { anota: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="inline-flex rounded-xl bg-black/[0.04] dark:bg-white/[0.05] p-1" title={anota ? 'Consulta e também registra reunião, comenta, anota otimização e muda produto/resultado' : 'Só consulta'}>
      {[false, true].map(v => (
        <button key={String(v)} type="button" onClick={() => onChange(v)}
          className={`h-8 px-3 rounded-lg text-[12.5px] font-semibold transition-colors ${anota === v ? 'bg-white dark:bg-white/10 text-dark-text shadow-sm' : 'text-slate-500 hover:text-dark-text'}`}>
          {v ? 'Consulta e anota' : 'Só consulta'}
        </button>
      ))}
    </div>
  );
}

// Logo do Claude (o asterisco laranja), desenhado à mão
export const LogoClaude = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    {Array.from({ length: 8 }).map((_, i) => (
      <rect key={i} x="11" y="2" width="2" height="9" rx="1" fill="#d97757" transform={`rotate(${i * 45} 12 12)`} />
    ))}
  </svg>
);

export default function Integracoes({ pageLabel }: { pageLabel?: string }) {
  const [aberta, setAberta] = useState<'claude' | null>(null);
  const nome = pageLabel || 'Integrações';
  return (
    <div className="px-6 lg:px-8 pt-6 pb-10 flex flex-col gap-6">
      {aberta === 'claude' ? <ClaudeDetalhe onVoltar={() => setAberta(null)} /> : (
        <>
          <SplitHeadline text="" highlight={nome} subtitle="Conecte o GrapeHub a ferramentas externas" />
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            <button onClick={() => setAberta('claude')}
              className="gf-cartao group flex items-start gap-4 p-5 text-left transition-shadow hover:shadow-lg">
              <span className="w-11 h-11 shrink-0 rounded-xl border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-center bg-white dark:bg-white/[0.04]"><LogoClaude /></span>
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-1.5 text-[15px] font-semibold text-dark-text">Claude <ChevronRight size={15} className="text-slate-400 transition-transform group-hover:translate-x-0.5" /></span>
                <span className="mt-1 block text-[13px] leading-snug text-slate-500 dark:text-slate-400">
                  Liga o Claude a um projeto (ou ao sistema) só para consulta: dados do cliente, reuniões, anúncios e resultados, sem alterar nada.
                </span>
              </span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ClaudeDetalhe({ onVoltar }: { onVoltar: () => void }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [escopo, setEscopo] = useState<'projeto' | 'sistema'>('projeto');
  const [projeto, setProjeto] = useState<Projeto | null>(null);
  const [nomeChave, setNomeChave] = useState('');
  const [gerando, setGerando] = useState(false);
  const [nova, setNova] = useState<{ chave: string; nome: string; escopo: string } | null>(null);
  const [escolhendo, setEscolhendo] = useState(false);
  const [anota, setAnota] = useState(false);

  const carregar = useCallback(async () => {
    try { setDados(await api<Dados>('/api/integracoes/claude')); } catch (e: any) { toast.error(e.message); setDados({ chaves: [], registro: [], projetos: [], pode_sistema: false }); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const ativas = useMemo(() => (dados?.chaves || []).filter(k => !k.revogada_em), [dados]);
  const revogadas = useMemo(() => (dados?.chaves || []).filter(k => k.revogada_em), [dados]);

  const gerar = async () => {
    if (escopo === 'projeto' && !projeto) { toast.error('Escolha o projeto'); return; }
    setGerando(true);
    try {
      const r = await api('/api/integracoes/claude/chaves', { method: 'POST', body: JSON.stringify({ escopo, project_id: projeto?.id, nome: nomeChave, pode_anotar: escopo === 'projeto' && anota }) });
      setNova(r); setNomeChave(''); await carregar();
    } catch (e: any) { toast.error(e.message); } finally { setGerando(false); }
  };
  const revogar = async (k: ChaveLinha) => {
    if (!await confirmDialog({ title: 'Revogar chave', danger: true, confirmText: 'Revogar', message: `O Claude ligado com "${k.nome}" (…${k.final}) para de funcionar na hora. Não dá para desfazer; para voltar, gere outra chave.` })) return;
    try { await api(`/api/integracoes/claude/chaves/${k.id}`, { method: 'DELETE' }); toast.success('Chave revogada'); await carregar(); } catch (e: any) { toast.error(e.message); }
  };

  if (!dados) return <CarregandoBloco />;

  return (
    <>
      <div className="flex items-center gap-3">
        <button onClick={onVoltar} className="p-2 rounded-xl border border-black/10 dark:border-white/10 text-slate-500 hover:text-dark-text" title="Voltar"><ArrowLeft size={16} /></button>
        <span className="w-10 h-10 rounded-xl border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-center bg-white dark:bg-white/[0.04]"><LogoClaude /></span>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-dark-text">Claude</h1>
          <p className="text-[13px] text-slate-500 dark:text-slate-400">Liga o Claude ao GrapeHub só para consulta: um projeto ou o sistema, sem alterar nada.</p>
        </div>
        <span className={`ml-auto shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${ativas.length ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-slate-500/10 text-slate-500'}`}>
          {ativas.length ? `● ${ativas.length} chave${ativas.length > 1 ? 's' : ''} ativa${ativas.length > 1 ? 's' : ''}` : '● Não configurado'}
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_420px] gap-4">
        <div className="gf-cartao p-5">
          <p className="flex items-center gap-2 text-[14px] font-semibold text-dark-text"><LogoClaude size={16} /> O que o Claude faz com o GrapeHub</p>
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl bg-black/[0.025] dark:bg-white/[0.03] p-4">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500"><FolderKanban size={13} /> Chave de projeto</p>
              <ul className="mt-2 space-y-1 text-[13px] text-dark-text">
                <li>Ficha do cliente: status, resultado, verba, produtos</li>
                <li>Reuniões, comentários e otimizações</li>
                <li>Anúncios da Meta: gasto, cliques, leads, CPL</li>
                <li>Evolução do resultado, NPS e risco de churn</li>
              </ul>
              <p className="mt-2 text-[11.5px] text-slate-400">Enxerga só aquele cliente. Com "consulta e anota", também registra reunião, comenta, anota otimização e muda produto/resultado (pedindo confirmação, com Desfazer).</p>
            </div>
            <div className="rounded-xl bg-black/[0.025] dark:bg-white/[0.03] p-4">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500"><Database size={13} /> Chave do sistema</p>
              <ul className="mt-2 space-y-1 text-[13px] text-dark-text">
                <li>Consulta qualquer tabela do GrapeHub</li>
                <li>Financeiro, comercial, operacional, marketing</li>
                <li>Mesmas regras do CEO dos Gerentes de IA</li>
              </ul>
              <p className="mt-2 text-[11.5px] text-slate-400">Senhas e tokens ficam bloqueados. Só o superadmin gera.</p>
            </div>
          </div>
          <p className="mt-3 flex items-center gap-1.5 text-[12px] text-slate-500"><Eye size={13} /> Só a chave de projeto "consulta e anota" escreve — e nunca apaga. Tudo o que o Claude faz aparece no registro abaixo, com Desfazer.</p>
        </div>

        <div className="gf-cartao p-5">
          <p className="text-[14px] font-semibold text-dark-text">Como ligar</p>
          <ol className="mt-3 space-y-3">
            {['Gere uma chave aqui embaixo e copie o endereço.',
              'No Claude, abra Configurações › Conectores › Adicionar conector personalizado.',
              'Dê um nome (ex.: "GrapeHub · Elida Pontes"), cole o endereço e salve.',
              'Numa conversa, ative o conector no menu de ferramentas e peça, por exemplo: "como foi o último mês desse cliente?".',
            ].map((t, i) => (
              <li key={i} className="flex gap-3 text-[13px] text-dark-text">
                <span className="w-6 h-6 shrink-0 rounded-full bg-violet-600 text-white text-[12px] font-semibold flex items-center justify-center">{i + 1}</span>
                <span className="pt-0.5">{t}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {/* Gerar */}
      <div className="gf-cartao p-5">
        <p className="text-[14px] font-semibold text-dark-text">Gerar chave</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-black/[0.04] dark:bg-white/[0.05] p-1">
            {(['projeto', 'sistema'] as const).filter(e => e === 'projeto' || dados.pode_sistema).map(e => (
              <button key={e} onClick={() => setEscopo(e)}
                className={`h-8 px-3 rounded-lg text-[12.5px] font-semibold transition-colors ${escopo === e ? 'bg-white dark:bg-white/10 text-dark-text shadow-sm' : 'text-slate-500 hover:text-dark-text'}`}>
                {e === 'projeto' ? 'De um projeto' : 'Do sistema'}
              </button>
            ))}
          </div>
          {escopo === 'projeto' && <TipoChave anota={anota} onChange={setAnota} />}
          {escopo === 'projeto' && (
            <button onClick={() => setEscolhendo(true)}
              className="h-10 min-w-[240px] max-w-full rounded-xl border border-black/10 dark:border-white/10 px-3 text-left text-[13px] flex items-center gap-2 hover:border-violet-500/40">
              <FolderKanban size={15} className="text-slate-400 shrink-0" />
              <span className={`truncate ${projeto ? 'text-dark-text' : 'text-slate-400'}`}>{projeto ? projeto.partner : 'Escolher o projeto…'}</span>
            </button>
          )}
          <input value={nomeChave} onChange={e => setNomeChave(e.target.value)} maxLength={60}
            placeholder={escopo === 'projeto' ? 'Nome (ex.: Claude do Vitor)' : 'Nome (ex.: Claude do Jean)'}
            className="h-10 flex-1 min-w-[200px] rounded-xl border border-black/10 dark:border-white/10 bg-transparent px-3 text-[13px] text-dark-text focus:outline-none focus:ring-2 focus:ring-violet-500/40" />
          <button className={designSystem.button.principal} onClick={gerar} disabled={gerando}><Plus size={16} /> {gerando ? 'Gerando…' : 'Gerar'}</button>
        </div>
        <p className="mt-2 text-[12px] text-slate-500">
          {escopo === 'sistema' ? 'Consulta: o Claude vê o sistema inteiro (sem senhas e tokens) e não altera nada.'
            : anota ? 'Consulta e anota: o Claude vê só esse cliente e pode registrar reunião, comentar, anotar otimização e mudar produto/resultado — sempre pedindo confirmação, como "Claude (via você)", com Desfazer.'
            : 'Consulta: o Claude vê só esse cliente e não altera nada.'}
        </p>
      </div>

      {/* Chaves */}
      <div className="gf-cartao p-5">
        <p className="text-[14px] font-semibold text-dark-text">Chaves ativas</p>
        {ativas.length === 0 ? <p className="mt-3 text-[13px] text-slate-500">Nenhuma chave ainda.</p> : (
          <div className="mt-2 divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {ativas.map(k => (
              <div key={k.id} className="flex flex-wrap items-center gap-3 py-3">
                <KeyRound size={16} className="text-violet-500 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-[13.5px] font-medium text-dark-text truncate">{k.nome} <span className="text-slate-400 font-normal">· …{k.final}</span>
                    {k.pode_anotar && <span className="ml-2 rounded-full bg-violet-500/10 px-2 py-0.5 text-[10.5px] font-semibold text-violet-600 dark:text-violet-300">consulta e anota</span>}</p>
                  <p className="text-[12px] text-slate-500 truncate">
                    {k.escopo === 'sistema' ? 'Sistema inteiro' : `Projeto: ${k.projeto || '—'}`} · gerada por {k.criado_por_nome || k.criado_por} em {quando(k.criado_em)} · {k.usado_em ? `último uso ${quando(k.usado_em)}` : 'ainda não usada'}
                  </p>
                </div>
                <button onClick={() => revogar(k)} className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-400 hover:text-rose-500"><Trash2 size={14} /> Revogar</button>
              </div>
            ))}
          </div>
        )}
        {revogadas.length > 0 && <p className="mt-2 text-[12px] text-slate-400">{revogadas.length} chave{revogadas.length > 1 ? 's' : ''} revogada{revogadas.length > 1 ? 's' : ''}.</p>}
      </div>

      {/* Registro */}
      <div className="gf-cartao p-5">
        <p className="text-[14px] font-semibold text-dark-text">O que o Claude fez <span className="font-normal text-slate-400">· últimas 100 consultas</span></p>
        {dados.registro.length === 0 ? <p className="mt-3 text-[13px] text-slate-500">Nada ainda.</p> : (
          <div className="mt-2 divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {dados.registro.map(r => <LinhaRegistro key={r.id} r={r} mostrarOrigem podeDesfazer onMudou={carregar} />)}
          </div>
        )}
      </div>

      {escolhendo && <EscolherProjeto projetos={dados.projetos} onClose={() => setEscolhendo(false)} onEscolher={p => { setProjeto(p); setEscolhendo(false); }} />}
      {nova && <ChaveGerada nova={nova} onClose={() => setNova(null)} />}
    </>
  );
}

function EscolherProjeto({ projetos, onClose, onEscolher }: { projetos: Projeto[]; onClose: () => void; onEscolher: (p: Projeto) => void }) {
  const [busca, setBusca] = useState('');
  const sem = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const lista = projetos.filter(p => !busca || sem(p.partner).includes(sem(busca)));
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-lg" title="Escolher o projeto">
      <div className="relative mb-2">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input autoFocus value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar cliente…"
          className="w-full h-10 pl-9 pr-3 rounded-lg text-sm bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.06] focus:outline-none focus:ring-2 focus:ring-violet-500/40 text-dark-text" />
      </div>
      <div className="max-h-[50vh] overflow-y-auto -mx-1">
        {lista.length === 0 ? <EstadoVazio Icone={Search} titulo="Nenhum projeto com esse nome" /> : lista.map(p => (
          <button key={p.id} onClick={() => onEscolher(p)} className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.04]">
            <FolderKanban size={15} className="text-slate-400 shrink-0" />
            <span className="flex-1 min-w-0 truncate text-[13.5px] text-dark-text">{p.partner}</span>
            {p.pagina && <span className="shrink-0 text-[11.5px] text-slate-400">{p.pagina}</span>}
          </button>
        ))}
      </div>
    </Modal>
  );
}

export function ChaveGerada({ nova, onClose }: { nova: { chave: string; nome: string; escopo: string }; onClose: () => void }) {
  const endereco = `${window.location.origin}/api/claude/mcp/${nova.chave}`;
  const [copiado, setCopiado] = useState(false);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(endereco); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { toast.error('Não deu para copiar — selecione e copie à mão'); }
  };
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-xl" title="Chave gerada" icon={<LogoClaude />} fecharAoClicarFora={false}
      footer={<button className={designSystem.button.principal} onClick={onClose}>Já copiei</button>}>
      <p className="text-[13px] text-slate-500 dark:text-slate-400">
        Este é o endereço do conector <b className="text-dark-text">{nova.nome}</b>. Ele aparece <b className="text-dark-text">só agora</b>: copie e cole no Claude
        (Configurações › Conectores › Adicionar conector personalizado). Quem tiver o endereço consulta o GrapeHub — trate como senha.
      </p>
      <div className="mt-4 flex items-center gap-2">
        <code className="flex-1 min-w-0 break-all rounded-xl bg-black/[0.04] dark:bg-white/[0.05] px-3 py-2.5 text-[12px] text-dark-text select-all">{endereco}</code>
        <button onClick={copiar} className={designSystem.button.secundario}>{copiado ? <><Check size={15} /> Copiado</> : <><Copy size={15} /> Copiar</>}</button>
      </div>
      {window.location.hostname === 'localhost' && (
        <p className="mt-3 text-[12px] text-amber-600 dark:text-amber-400">Você está no sistema local: o claude.ai não alcança “localhost”. Gere a chave em hub.grapemidia.com.br para usar no Claude.</p>
      )}
    </Modal>
  );
}

// ── Aba "Integrações" do popup do projeto (27/11/2026) ─────────────────────────────
// O mesmo conector, já preso ao projeto aberto: gera a chave, lista as ativas e o que o Claude consultou.
export function ClaudeDoProjeto({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [dados, setDados] = useState<{ chaves: ChaveLinha[]; registro: Registro[]; pode_gerar: boolean } | null>(null);
  const [nomeChave, setNomeChave] = useState('');
  const [gerando, setGerando] = useState(false);
  const [nova, setNova] = useState<{ chave: string; nome: string; escopo: string } | null>(null);
  const [anota, setAnota] = useState(false);

  const carregar = useCallback(async () => {
    try { setDados(await api(`/api/integracoes/claude/projeto/${encodeURIComponent(projectId)}`)); }
    catch (e: any) { toast.error(e.message); setDados({ chaves: [], registro: [], pode_gerar: false }); }
  }, [projectId]);
  useEffect(() => { carregar(); }, [carregar]);

  const gerar = async () => {
    setGerando(true);
    try {
      const r = await api('/api/integracoes/claude/chaves', { method: 'POST', body: JSON.stringify({ escopo: 'projeto', project_id: projectId, nome: nomeChave || `Claude · ${projectName}`, pode_anotar: anota }) });
      setNova(r); setNomeChave(''); await carregar();
    } catch (e: any) { toast.error(e.message); } finally { setGerando(false); }
  };
  const revogar = async (k: ChaveLinha) => {
    if (!await confirmDialog({ title: 'Revogar chave', danger: true, confirmText: 'Revogar', message: `O Claude ligado com "${k.nome}" (…${k.final}) para de funcionar na hora.` })) return;
    try { await api(`/api/integracoes/claude/chaves/${k.id}`, { method: 'DELETE' }); toast.success('Chave revogada'); await carregar(); } catch (e: any) { toast.error(e.message); }
  };

  if (!dados) return <CarregandoBloco />;
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.07] p-5">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 shrink-0 rounded-xl border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-center bg-white dark:bg-white/[0.04]"><LogoClaude /></span>
          <div className="flex-1 min-w-0">
            <p className="text-[15px] font-semibold text-dark-text">Claude</p>
            <p className="text-[13px] text-slate-500 dark:text-slate-400">
              Liga o Claude a este projeto só para consulta: ficha do cliente, reuniões, comentários, otimizações, anúncios da Meta, evolução do resultado, NPS e risco de churn. Ele não vê outros clientes e não altera nada.
            </p>
          </div>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${dados.chaves.length ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-slate-500/10 text-slate-500'}`}>
            {dados.chaves.length ? '● Conectado' : '● Não configurado'}
          </span>
        </div>

        {dados.pode_gerar ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <TipoChave anota={anota} onChange={setAnota} />
            <input value={nomeChave} onChange={e => setNomeChave(e.target.value)} maxLength={60} placeholder="Nome da chave (ex.: Claude do Vitor)"
              className="h-10 flex-1 min-w-[200px] rounded-xl border border-black/10 dark:border-white/10 bg-transparent px-3 text-[13px] text-dark-text focus:outline-none focus:ring-2 focus:ring-violet-500/40" />
            <button className={designSystem.button.principal} onClick={gerar} disabled={gerando}><Plus size={16} /> {gerando ? 'Gerando…' : 'Gerar chave'}</button>
          </div>
        ) : <p className="mt-4 text-[12.5px] text-slate-500">Quem gera a chave: heads, diretores e admin.</p>}
        <p className="mt-2 text-[12px] text-slate-500">
          {anota ? 'Consulta e anota: além de consultar, registra reunião, comenta, anota otimização e muda produto/resultado — sempre pedindo confirmação, aparece como "Claude (via você)" e tem Desfazer aqui embaixo. '
            : 'Só consulta: não altera nada. '}
          Depois de gerar: no Claude, Configurações › Conectores › Adicionar conector personalizado, e cole o endereço.
        </p>

        {dados.chaves.length > 0 && (
          <div className="mt-4 divide-y divide-black/[0.05] dark:divide-white/[0.06] border-t border-black/[0.05] dark:border-white/[0.06]">
            {dados.chaves.map(k => (
              <div key={k.id} className="flex flex-wrap items-center gap-3 py-3">
                <KeyRound size={16} className="text-violet-500 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-[13.5px] font-medium text-dark-text truncate">{k.nome} <span className="text-slate-400 font-normal">· …{k.final}</span>
                    {k.pode_anotar && <span className="ml-2 rounded-full bg-violet-500/10 px-2 py-0.5 text-[10.5px] font-semibold text-violet-600 dark:text-violet-300">consulta e anota</span>}</p>
                  <p className="text-[12px] text-slate-500 truncate">gerada por {k.criado_por_nome || k.criado_por} em {quando(k.criado_em)} · {k.usado_em ? `último uso ${quando(k.usado_em)}` : 'ainda não usada'}</p>
                </div>
                {dados.pode_gerar && <button onClick={() => revogar(k)} className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-400 hover:text-rose-500"><Trash2 size={14} /> Revogar</button>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.07] p-5">
        <p className="text-[13px] font-semibold text-dark-text">O que o Claude fez <span className="font-normal text-slate-400">· últimas 30</span></p>
        {dados.registro.length === 0 ? <p className="mt-2 text-[12.5px] text-slate-500">Nada ainda.</p> : (
          <div className="mt-2 divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {dados.registro.map(r => <LinhaRegistro key={r.id} r={r} mostrarOrigem={false} podeDesfazer={dados.pode_gerar} onMudou={carregar} />)}
          </div>
        )}
      </div>

      {nova && <ChaveGerada nova={nova} onClose={() => setNova(null)} />}
    </div>
  );
}
