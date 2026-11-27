// Organizar ações (25/11/2026) — popup aberto pela aba Ações e Nichos do Dashboard Operacional.
// Nichos à esquerda (arrastar reordena), ações do nicho à direita (arrastar para um nicho move).
// Renomear e juntar levam os produtos dos clientes junto — o produto se liga à ação pelo nome.
// Servidor: src/routes/catalogo-acoes.ts.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DndContext, DragOverlay, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Folder, FolderPlus, GripVertical, Pencil, Trash2, Search, Merge, AlertTriangle, Copy, Plus, ChevronRight, X, Check,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { EstadoVazio } from './ui/EstadoVazio';
import { CarregandoBloco } from './LoadingSpinner';
import { toast } from '../lib/toast';
import { confirmDialog, promptDialog } from '../lib/confirm';

type Acao = { id: number; name: string; folder_id: number | null; ativos: number; total: number };
type Nicho = { id: number; name: string; order_index: number; acoes: Acao[] };
type Orfao = { nome: string; ativos: number; total: number };
type Dados = { pode_editar: boolean; nichos: Nicho[]; sem_nicho: Acao[]; fora_do_catalogo: Orfao[] };

// Vista da direita: um nicho, as pendências (sem nicho + fora do catálogo) ou as possíveis repetidas
type Vista = { tipo: 'nicho'; id: number } | { tipo: 'pendentes' } | { tipo: 'repetidas' };

async function api<T = any>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j?.error || `Erro ${r.status}`), { dados: j });
  return j as T;
}

// Chave para achar repetidas: sem acento, caixa, pontuação e ordem das palavras
// ("Super Endividamento" = "Superendividamento"; "Professores - Piso Salarial" = "Piso Salarial  Professores")
const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const chavesRepetida = (s: string) => {
  const palavras = semAcento(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  return [palavras.join(''), [...palavras].sort().join('')];
};

const usoTexto = (a: { ativos: number; total: number }) =>
  a.total === 0 ? 'nenhum produto' : `${a.ativos} rodando${a.total > a.ativos ? ` · ${a.total - a.ativos} inativo${a.total - a.ativos > 1 ? 's' : ''}` : ''}`;

export default function OrganizarAcoes({ aberto, onClose, onMudou }: { aberto: boolean; onClose: () => void; onMudou?: () => void }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [vista, setVista] = useState<Vista>({ tipo: 'pendentes' });
  const [busca, setBusca] = useState('');
  const [juntando, setJuntando] = useState<{ de?: Acao; deNome?: string } | null>(null);
  const [arrastando, setArrastando] = useState<Acao | null>(null);
  const [mudou, setMudou] = useState(false);

  const carregar = useCallback(async () => {
    try { setDados(await api<Dados>('/api/catalogo-acoes')); } catch (e: any) { toast.error(e.message); }
  }, []);
  useEffect(() => { if (aberto) carregar(); }, [aberto, carregar]);

  const todas = useMemo(() => dados ? [...dados.nichos.flatMap(n => n.acoes), ...dados.sem_nicho] : [], [dados]);
  const nomeNicho = useCallback((id: number | null) => dados?.nichos.find(n => n.id === id)?.name || 'Sem nicho', [dados]);
  const pendentes = (dados?.sem_nicho.length || 0) + (dados?.fora_do_catalogo.length || 0);

  const repetidas = useMemo(() => {
    // Duas chaves por nome (palavras coladas e palavras em ordem alfabética); bate qualquer uma, é do mesmo grupo
    const grupoDe = new Map<string, Acao[]>();
    const grupos: Acao[][] = [];
    for (const a of todas) {
      const ks = chavesRepetida(a.name);
      const g = ks.map(k => grupoDe.get(k)).find(Boolean);
      if (g) g.push(a); else grupos.push([a]);
      const alvo = g || grupos[grupos.length - 1];
      ks.forEach(k => grupoDe.set(k, alvo));
    }
    return grupos.filter(g => g.length > 1).map(g => g.sort((a, b) => b.total - a.total));
  }, [todas]);

  // Pendências primeiro; sem pendência, o primeiro nicho
  useEffect(() => {
    if (!dados) return;
    if (vista.tipo === 'nicho' && !dados.nichos.some(n => n.id === vista.id)) setVista({ tipo: 'pendentes' });
  }, [dados, vista]);

  const feito = async (msg?: string) => { if (msg) toast.success(msg); setMudou(true); await carregar(); };
  const erro = (e: any) => toast.error(e.message);
  const pode = !!dados?.pode_editar;

  // ── Ações sobre o catálogo ──
  const mover = async (a: Acao, pasta: number | null) => {
    if (a.folder_id === pasta) return;
    setDados(d => d && moverLocal(d, a.id, pasta));
    try { await api(`/api/catalogo-acoes/${a.id}`, { method: 'PATCH', body: JSON.stringify({ folder_id: pasta }) }); await feito(`${a.name} → ${nomeNicho(pasta)}`); }
    catch (e) { erro(e); carregar(); }
  };
  const renomear = async (a: Acao) => {
    const nome = await promptDialog({ title: 'Renomear ação', message: a.total ? `Os ${a.total} produtos que usam "${a.name}" passam a usar o nome novo.` : 'Nenhum produto usa essa ação ainda.', defaultValue: a.name, confirmText: 'Renomear' });
    if (!nome || nome.trim() === a.name) return;
    try {
      const r = await api(`/api/catalogo-acoes/${a.id}`, { method: 'PATCH', body: JSON.stringify({ name: nome.trim() }) });
      await feito(r.produtos_afetados ? `Renomeada · ${r.produtos_afetados} produto(s) atualizados` : 'Renomeada');
    } catch (e: any) {
      if (e.dados?.juntar_com) {
        const alvo = todas.find(x => x.id === e.dados.juntar_com);
        if (alvo && await confirmDialog({ title: 'Essa ação já existe', message: `Já existe "${alvo.name}". Quer juntar "${a.name}" nela?`, confirmText: 'Juntar' })) {
          await juntar({ de: a }, alvo);
        }
      } else erro(e);
    }
  };
  const juntar = async (origem: { de?: Acao; deNome?: string }, destino: Acao) => {
    const nomeOrigem = origem.de?.name || origem.deNome!;
    try {
      const r = await api('/api/catalogo-acoes/juntar', { method: 'POST', body: JSON.stringify({ de: origem.de?.id ?? null, de_nome: origem.deNome ?? null, para: destino.id }) });
      setJuntando(null);
      await feito(`"${nomeOrigem}" virou "${destino.name}" · ${r.produtos_afetados} produto(s)`);
    } catch (e) { erro(e); }
  };
  const apagar = async (a: Acao) => {
    if (!await confirmDialog({ title: 'Apagar ação', danger: true, confirmText: 'Apagar', message: `Tirar "${a.name}" do catálogo? Nenhum produto usa essa ação.` })) return;
    try { await api(`/api/catalogo-acoes/${a.id}`, { method: 'DELETE' }); await feito('Ação apagada'); } catch (e) { erro(e); }
  };
  const novaAcao = async (pasta: number | null, nomeInicial = '') => {
    const nome = nomeInicial || await promptDialog({ title: 'Nova ação', message: `Entra em ${nomeNicho(pasta)}.`, placeholder: 'Ex.: Auxílio Doença', confirmText: 'Criar' });
    if (!nome?.trim()) return;
    try { await api('/api/catalogo-acoes', { method: 'POST', body: JSON.stringify({ name: nome.trim(), folder_id: pasta }) }); await feito(nomeInicial ? `"${nome}" entrou em ${nomeNicho(pasta)}` : 'Ação criada'); }
    catch (e) { erro(e); }
  };
  const novoNicho = async () => {
    const nome = await promptDialog({ title: 'Novo nicho', message: 'Nome do nicho (ex.: Previdenciário).', confirmText: 'Criar' });
    if (!nome?.trim()) return;
    try { const n = await api('/api/catalogo-acoes/nichos', { method: 'POST', body: JSON.stringify({ name: nome.trim() }) }); await feito('Nicho criado'); setVista({ tipo: 'nicho', id: n.id }); }
    catch (e) { erro(e); }
  };
  const renomearNicho = async (n: Nicho) => {
    const nome = await promptDialog({ title: 'Renomear nicho', message: 'O nome muda no dashboard e na escolha de ação dos produtos.', defaultValue: n.name, confirmText: 'Renomear' });
    if (!nome?.trim() || nome.trim() === n.name) return;
    try { await api(`/api/catalogo-acoes/nichos/${n.id}`, { method: 'PATCH', body: JSON.stringify({ name: nome.trim() }) }); await feito('Nicho renomeado'); }
    catch (e) { erro(e); }
  };
  const apagarNicho = async (n: Nicho) => {
    if (!await confirmDialog({ title: 'Apagar nicho', danger: true, confirmText: 'Apagar', message: n.acoes.length ? `As ${n.acoes.length} ações de "${n.name}" ficam sem nicho (nada é apagado delas nem dos produtos).` : `Apagar o nicho "${n.name}"?` })) return;
    try { await api(`/api/catalogo-acoes/nichos/${n.id}`, { method: 'DELETE' }); await feito('Nicho apagado'); setVista({ tipo: 'pendentes' }); }
    catch (e) { erro(e); }
  };

  // ── Arrastar ──
  const sensores = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const aoComecar = (e: DragStartEvent) => {
    const id = String(e.active.id);
    if (id.startsWith('a-')) setArrastando(todas.find(a => a.id === Number(id.slice(2))) || null);
  };
  const aoSoltar = async (e: DragEndEvent) => {
    setArrastando(null);
    const de = String(e.active.id), para = e.over ? String(e.over.id) : '';
    if (!dados || !para) return;
    if (de.startsWith('a-')) {
      const a = todas.find(x => x.id === Number(de.slice(2)));
      if (!a) return;
      if (para === 'sem-nicho') return mover(a, null);
      if (para.startsWith('n-')) return mover(a, Number(para.slice(2)));
      return;
    }
    if (de.startsWith('n-') && para.startsWith('n-') && de !== para) {
      const ids = dados.nichos.map(n => `n-${n.id}`);
      const nova = arrayMove(dados.nichos, ids.indexOf(de), ids.indexOf(para));
      setDados({ ...dados, nichos: nova });
      try { await api('/api/catalogo-acoes/nichos/ordem', { method: 'POST', body: JSON.stringify({ ids: nova.map(n => n.id) }) }); setMudou(true); }
      catch (err) { erro(err); carregar(); }
    }
  };

  const fechar = () => { if (mudou) onMudou?.(); setMudou(false); onClose(); };

  // Busca: procura em todas as ações, mostra o nicho de cada uma
  const q = semAcento(busca.trim());
  const resultadoBusca = q ? todas.filter(a => semAcento(a.name).includes(q)) : null;

  const nichoAtual = vista.tipo === 'nicho' ? dados?.nichos.find(n => n.id === vista.id) : null;

  return (
    <Modal isOpen={aberto} onClose={fechar} maxWidth="max-w-6xl" semPadding
      title="Organizar ações" icon={<Folder size={20} />}
      headerContent={dados && !pode ? <span className="text-[12px] text-slate-400">só leitura</span> : undefined}>
      {!dados ? <div className="p-6"><CarregandoBloco /></div> : (
        <DndContext sensors={sensores} collisionDetection={pointerWithin} onDragStart={aoComecar} onDragEnd={aoSoltar} onDragCancel={() => setArrastando(null)}>
          <div className="grid grid-cols-1 md:grid-cols-[280px_minmax(0,1fr)] h-[72vh] min-h-[480px]">
            {/* ── Esquerda: nichos ── */}
            <div className="flex flex-col min-h-0 border-r border-black/[0.06] dark:border-white/[0.06]">
              <div className="p-3 space-y-1 border-b border-black/[0.06] dark:border-white/[0.06]">
                <ItemEspecial id="sem-nicho" ativo={vista.tipo === 'pendentes' && !q} onClick={() => { setBusca(''); setVista({ tipo: 'pendentes' }); }}
                  icone={<AlertTriangle size={15} />} rotulo="Sem nicho" n={pendentes} alerta={pendentes > 0} soltavel={pode} />
                <ItemEspecial id="repetidas" ativo={vista.tipo === 'repetidas' && !q} onClick={() => { setBusca(''); setVista({ tipo: 'repetidas' }); }}
                  icone={<Copy size={15} />} rotulo="Possíveis repetidas" n={repetidas.length} alerta={repetidas.length > 0} />
              </div>
              <div className="flex items-center justify-between px-4 pt-3 pb-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Nichos · {dados.nichos.length}</span>
                {pode && (
                  <button onClick={novoNicho} className="flex items-center gap-1 text-[12px] font-medium text-violet-500 hover:text-violet-400">
                    <FolderPlus size={14} /> Novo
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-y-auto px-3 pb-3">
                <SortableContext items={dados.nichos.map(n => `n-${n.id}`)} strategy={verticalListSortingStrategy}>
                  {dados.nichos.map(n => (
                    <LinhaNicho key={n.id} nicho={n} pode={pode} ativo={vista.tipo === 'nicho' && vista.id === n.id && !q}
                      arrastandoAcao={!!arrastando}
                      onClick={() => { setBusca(''); setVista({ tipo: 'nicho', id: n.id }); }}
                      onRenomear={() => renomearNicho(n)} onApagar={() => apagarNicho(n)} />
                  ))}
                </SortableContext>
              </div>
              {pode && <p className="px-4 py-2.5 text-[11px] leading-snug text-slate-400 border-t border-black/[0.06] dark:border-white/[0.06]">Arraste uma ação para cá para mudar o nicho. Arraste os nichos para mudar a ordem.</p>}
            </div>

            {/* ── Direita ── */}
            <div className="flex flex-col min-h-0">
              <div className="flex flex-wrap items-center gap-3 px-5 py-3 border-b border-black/[0.06] dark:border-white/[0.06]">
                <div className="relative flex-1 min-w-[200px]">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar ação em todos os nichos…"
                    className="w-full h-9 pl-9 pr-8 rounded-lg text-sm bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.06] focus:outline-none focus:ring-2 focus:ring-violet-500/40 text-dark-text" />
                  {busca && <button onClick={() => setBusca('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-dark-text"><X size={14} /></button>}
                </div>
                {pode && nichoAtual && !q && (
                  <button onClick={() => novaAcao(nichoAtual.id)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-[13px] font-semibold bg-violet-600 hover:bg-violet-700 text-white">
                    <Plus size={15} /> Nova ação
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-4">
                {resultadoBusca ? (
                  <>
                    <Titulo texto={`Busca: "${busca.trim()}"`} sub={`${resultadoBusca.length} ação(ões)`} />
                    {resultadoBusca.length === 0 ? <EstadoVazio Icone={Search} titulo="Nenhuma ação com esse nome" /> :
                      resultadoBusca.map(a => <LinhaAcao key={a.id} a={a} pode={pode} nichos={dados.nichos} mostrarNicho={nomeNicho(a.folder_id)}
                        onMover={p => mover(a, p)} onRenomear={() => renomear(a)} onJuntar={() => setJuntando({ de: a })} onApagar={() => apagar(a)} />)}
                  </>
                ) : vista.tipo === 'pendentes' ? (
                  <>
                    <Titulo texto="Sem nicho" sub="Aparecem como “Sem nicho definido” no dashboard" />
                    {pendentes === 0 && <EstadoVazio Icone={Check} titulo="Tudo organizado" descricao="Toda ação tem nicho e todo produto usa uma ação do catálogo." />}
                    {dados.sem_nicho.length > 0 && (
                      <Secao titulo="Ações do catálogo sem nicho" ajuda="Escolha o nicho ou arraste para um nicho à esquerda.">
                        {dados.sem_nicho.map(a => <LinhaAcao key={a.id} a={a} pode={pode} nichos={dados.nichos}
                          onMover={p => mover(a, p)} onRenomear={() => renomear(a)} onJuntar={() => setJuntando({ de: a })} onApagar={() => apagar(a)} destacarMover />)}
                      </Secao>
                    )}
                    {dados.fora_do_catalogo.length > 0 && (
                      <Secao titulo="Nomes de produto fora do catálogo" ajuda="Alguém digitou um nome que não é uma ação cadastrada. Junte com a ação certa ou cadastre como ação nova num nicho.">
                        {dados.fora_do_catalogo.map(o => (
                          <LinhaOrfao key={o.nome} o={o} pode={pode} nichos={dados.nichos}
                            onJuntar={() => setJuntando({ deNome: o.nome })} onCadastrar={p => novaAcao(p, o.nome)} />
                        ))}
                      </Secao>
                    )}
                  </>
                ) : vista.tipo === 'repetidas' ? (
                  <>
                    <Titulo texto="Possíveis repetidas" sub="Mesmo nome escrito de jeitos diferentes. Confira e junte na que fica." />
                    {repetidas.length === 0 ? <EstadoVazio Icone={Check} titulo="Nenhuma repetida encontrada" /> : repetidas.map((g, i) => (
                      <div key={i} className="mb-3 rounded-xl border border-black/[0.06] dark:border-white/[0.06] p-3">
                        {g.map((a, j) => (
                          <div key={a.id} className="flex items-center gap-3 py-1.5">
                            <div className="flex-1 min-w-0">
                              <p className="text-[13.5px] font-medium text-dark-text truncate">{a.name}</p>
                              <p className="text-[11.5px] text-slate-400">{nomeNicho(a.folder_id)} · {usoTexto(a)}</p>
                            </div>
                            {pode && g.length > 1 && (
                              <button onClick={async () => {
                                const outras = g.filter(x => x.id !== a.id);
                                const nProd = outras.reduce((s, x) => s + x.total, 0);
                                if (!await confirmDialog({ title: 'Juntar repetidas', confirmText: 'Juntar', message: `Ficar com "${a.name}"? ${outras.map(x => `"${x.name}"`).join(', ')} sai${outras.length > 1 ? 'em' : ''} do catálogo e ${nProd} produto(s) passam a usar "${a.name}".` })) return;
                                for (const x of outras) await juntar({ de: x }, a);
                              }} className={`shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-semibold border transition-colors ${j === 0 ? 'border-violet-500/40 text-violet-600 dark:text-violet-300 hover:bg-violet-500/10' : 'border-black/10 dark:border-white/10 text-slate-500 hover:text-dark-text'}`}>
                                <Check size={13} /> Ficar com esta
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </>
                ) : nichoAtual ? (
                  <>
                    <Titulo texto={nichoAtual.name} sub={`${nichoAtual.acoes.length} ações · ${nichoAtual.acoes.reduce((s, a) => s + a.ativos, 0)} produtos rodando`} />
                    {nichoAtual.acoes.length === 0 ? (
                      <EstadoVazio Icone={Folder} titulo="Nicho vazio" descricao="Crie uma ação aqui ou arraste uma de outro nicho." />
                    ) : [...nichoAtual.acoes].sort((a, b) => b.ativos - a.ativos || a.name.localeCompare(b.name)).map(a => (
                      <LinhaAcao key={a.id} a={a} pode={pode} nichos={dados.nichos}
                        onMover={p => mover(a, p)} onRenomear={() => renomear(a)} onJuntar={() => setJuntando({ de: a })} onApagar={() => apagar(a)} />
                    ))}
                  </>
                ) : null}
              </div>
            </div>
          </div>
          <DragOverlay dropAnimation={null}>
            {arrastando ? (
              <div className="rounded-lg px-3 py-2 bg-white dark:bg-dark-card border border-violet-500/40 shadow-2xl text-[13px] font-medium text-dark-text">{arrastando.name}</div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      {juntando && dados && (
        <EscolherDestino origem={juntando.de?.name || juntando.deNome!} excluirId={juntando.de?.id}
          todas={todas} nomeNicho={nomeNicho} onClose={() => setJuntando(null)} onEscolher={d => juntar(juntando, d)} />
      )}
    </Modal>
  );
}

function moverLocal(d: Dados, id: number, pasta: number | null): Dados {
  const todas = [...d.nichos.flatMap(n => n.acoes), ...d.sem_nicho];
  const a = todas.find(x => x.id === id);
  if (!a) return d;
  const nova = { ...a, folder_id: pasta };
  return {
    ...d,
    nichos: d.nichos.map(n => ({ ...n, acoes: [...n.acoes.filter(x => x.id !== id), ...(n.id === pasta ? [nova] : [])] })),
    sem_nicho: [...d.sem_nicho.filter(x => x.id !== id), ...(pasta == null ? [nova] : [])],
  };
}

// ── Peças ──

function Titulo({ texto, sub }: { texto: string; sub?: string }) {
  return (
    <div className="mb-4">
      <h3 className="text-[17px] font-semibold tracking-tight text-dark-text">{texto}</h3>
      {sub && <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">{sub}</p>}
    </div>
  );
}

function Secao({ titulo, ajuda, children }: { titulo: string; ajuda: string; children: React.ReactNode }) {
  return (
    <div className="mb-6">
      <p className="text-[12px] font-semibold uppercase tracking-wider text-slate-500">{titulo}</p>
      <p className="text-[12px] text-slate-400 mb-2">{ajuda}</p>
      {children}
    </div>
  );
}

function ItemEspecial({ id, ativo, onClick, icone, rotulo, n, alerta, soltavel }: {
  id: string; ativo: boolean; onClick: () => void; icone: React.ReactNode; rotulo: string; n: number; alerta?: boolean; soltavel?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !soltavel });
  return (
    <button ref={setNodeRef} onClick={onClick}
      className={`w-full flex items-center gap-2.5 h-9 px-3 rounded-lg text-[13px] font-medium transition-colors ${
        isOver ? 'bg-violet-500/15 ring-2 ring-violet-500/40' : ativo ? 'bg-violet-500/10 text-violet-600 dark:text-violet-300' : 'text-slate-600 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.04]'}`}>
      <span className={alerta && !ativo ? 'text-amber-500' : ''}>{icone}</span>
      <span className="flex-1 text-left truncate">{rotulo}</span>
      <span className={`numero text-[12px] ${alerta ? 'text-amber-500 font-semibold' : 'text-slate-400'}`}>{n}</span>
    </button>
  );
}

function LinhaNicho({ nicho, pode, ativo, arrastandoAcao, onClick, onRenomear, onApagar }: {
  nicho: Nicho; pode: boolean; ativo: boolean; arrastandoAcao: boolean; onClick: () => void; onRenomear: () => void; onApagar: () => void;
}) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging, isOver } = useSortable({ id: `n-${nicho.id}`, disabled: !pode });
  const rodando = nicho.acoes.reduce((s, a) => s + a.ativos, 0);
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`group flex items-center gap-1.5 h-10 pl-1 pr-2 rounded-lg mb-0.5 cursor-pointer transition-colors ${isDragging ? 'opacity-40' : ''} ${
        isOver && arrastandoAcao ? 'bg-violet-500/15 ring-2 ring-violet-500/40' : ativo ? 'bg-violet-500/10' : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.04]'}`}
      onClick={onClick}>
      {pode ? (
        <span {...attributes} {...listeners} onClick={e => e.stopPropagation()} className="p-1 text-slate-300 dark:text-slate-600 hover:text-slate-500 cursor-grab"><GripVertical size={14} /></span>
      ) : <span className="w-2" />}
      <Folder size={15} className={ativo ? 'text-violet-500' : 'text-slate-400'} />
      <span className={`flex-1 min-w-0 truncate text-[13px] ${ativo ? 'font-semibold text-violet-600 dark:text-violet-300' : 'text-dark-text'}`}>{nicho.name}</span>
      {pode && (
        <span className="hidden group-hover:flex items-center">
          <button onClick={e => { e.stopPropagation(); onRenomear(); }} title="Renomear" className="p-1 text-slate-400 hover:text-violet-500"><Pencil size={13} /></button>
          <button onClick={e => { e.stopPropagation(); onApagar(); }} title="Apagar nicho" className="p-1 text-slate-400 hover:text-rose-500"><Trash2 size={13} /></button>
        </span>
      )}
      <span className="numero text-[11.5px] text-slate-400 group-hover:hidden" title={`${nicho.acoes.length} ações · ${rodando} produtos rodando`}>{nicho.acoes.length}</span>
    </div>
  );
}

function SeletorNicho({ valor, nichos, onEscolher, rotulo = 'Mover para…', destacar }: {
  valor: number | null; nichos: Nicho[]; onEscolher: (id: number | null) => void; rotulo?: string; destacar?: boolean;
}) {
  return (
    <select value="" onChange={e => { if (e.target.value !== '') onEscolher(e.target.value === 'null' ? null : Number(e.target.value)); }}
      onClick={e => e.stopPropagation()}
      className={`h-8 max-w-[150px] rounded-lg px-2 text-[12px] font-medium border cursor-pointer focus:outline-none ${
        destacar ? 'border-violet-500/40 text-violet-600 dark:text-violet-300 bg-violet-500/[0.06]' : 'border-black/10 dark:border-white/10 text-slate-500 bg-transparent'}`}>
      <option value="">{rotulo}</option>
      {nichos.filter(n => n.id !== valor).map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
      {valor != null && <option value="null">Sem nicho</option>}
    </select>
  );
}

function LinhaAcao({ a, pode, nichos, mostrarNicho, onMover, onRenomear, onJuntar, onApagar, destacarMover }: {
  a: Acao; pode: boolean; nichos: Nicho[]; mostrarNicho?: string; destacarMover?: boolean;
  onMover: (p: number | null) => void; onRenomear: () => void; onJuntar: () => void; onApagar: () => void;
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: `a-${a.id}`, disabled: !pode });
  return (
    <div ref={setNodeRef} className={`group flex items-center gap-2 py-2 pl-1 pr-1 rounded-lg border-b border-black/[0.04] dark:border-white/[0.04] hover:bg-black/[0.02] dark:hover:bg-white/[0.02] ${isDragging ? 'opacity-40' : ''}`}>
      {pode ? <span {...attributes} {...listeners} className="p-1 text-slate-300 dark:text-slate-600 hover:text-slate-500 cursor-grab" title="Arraste para um nicho"><GripVertical size={14} /></span> : <span className="w-2" />}
      <div className="flex-1 min-w-0">
        <p className="text-[13.5px] font-medium text-dark-text truncate">{a.name}</p>
        <p className="text-[11.5px] text-slate-400">
          {mostrarNicho && <><span className="text-violet-500">{mostrarNicho}</span> · </>}
          <span className={a.ativos ? 'text-slate-500 dark:text-slate-400' : ''}>{usoTexto(a)}</span>
        </p>
      </div>
      {pode && (
        <div className="flex items-center gap-1 shrink-0">
          <SeletorNicho valor={a.folder_id} nichos={nichos} onEscolher={onMover} rotulo={a.folder_id == null ? 'Escolher nicho…' : 'Mover para…'} destacar={destacarMover} />
          <button onClick={onRenomear} title="Renomear" className="p-1.5 rounded-md text-slate-400 hover:text-violet-500 hover:bg-violet-500/10"><Pencil size={14} /></button>
          <button onClick={onJuntar} title="Juntar com outra ação" className="p-1.5 rounded-md text-slate-400 hover:text-violet-500 hover:bg-violet-500/10"><Merge size={14} /></button>
          <button onClick={onApagar} disabled={a.total > 0} title={a.total > 0 ? 'Tem produto usando — junte com outra' : 'Apagar'}
            className="p-1.5 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 disabled:hover:text-slate-400 disabled:hover:bg-transparent"><Trash2 size={14} /></button>
        </div>
      )}
    </div>
  );
}

function LinhaOrfao({ o, pode, nichos, onJuntar, onCadastrar }: {
  o: Orfao; pode: boolean; nichos: Nicho[]; onJuntar: () => void; onCadastrar: (p: number | null) => void;
}) {
  return (
    <div className="flex items-center gap-2 py-2 pl-3 pr-1 border-b border-black/[0.04] dark:border-white/[0.04]">
      <div className="flex-1 min-w-0">
        <p className="text-[13.5px] font-medium text-dark-text truncate">{o.nome}</p>
        <p className="text-[11.5px] text-slate-400">{usoTexto(o)}</p>
      </div>
      {pode && (
        <div className="flex items-center gap-1 shrink-0">
          <button onClick={onJuntar} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-semibold border border-violet-500/40 text-violet-600 dark:text-violet-300 bg-violet-500/[0.06] hover:bg-violet-500/10">
            <Merge size={13} /> Juntar com…
          </button>
          <SeletorNicho valor={null} nichos={nichos} onEscolher={onCadastrar} rotulo="Cadastrar em…" />
        </div>
      )}
    </div>
  );
}

function EscolherDestino({ origem, excluirId, todas, nomeNicho, onClose, onEscolher }: {
  origem: string; excluirId?: number; todas: Acao[]; nomeNicho: (id: number | null) => string; onClose: () => void; onEscolher: (a: Acao) => void;
}) {
  const [busca, setBusca] = useState('');
  const [sel, setSel] = useState<Acao | null>(null);
  const q = semAcento(busca.trim());
  const lista = todas.filter(a => a.id !== excluirId && (!q || semAcento(a.name).includes(q)))
    .sort((a, b) => b.ativos - a.ativos || a.name.localeCompare(b.name)).slice(0, 60);
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-lg" title="Juntar com…" icon={<Merge size={20} />}
      footer={(
        <div className="flex w-full items-center justify-between gap-3">
          <p className="text-[12px] text-slate-500 min-w-0 truncate">{sel ? <>“{origem}” <ChevronRight size={12} className="inline" /> “{sel.name}”</> : 'Escolha a ação que fica'}</p>
          <button disabled={!sel} onClick={() => sel && onEscolher(sel)}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold disabled:opacity-50">
            <Merge size={15} /> Juntar
          </button>
        </div>
      )}>
      <p className="text-[13px] text-slate-500 dark:text-slate-400 mb-3">
        Os produtos que usam <b className="text-dark-text">“{origem}”</b> passam a usar a ação escolhida{excluirId ? ', e essa ação sai do catálogo' : ''}.
      </p>
      <div className="relative mb-2">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input autoFocus value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar ação…"
          className="w-full h-10 pl-9 pr-3 rounded-lg text-sm bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.06] focus:outline-none focus:ring-2 focus:ring-violet-500/40 text-dark-text" />
      </div>
      <div className="max-h-[42vh] overflow-y-auto -mx-1">
        {lista.map(a => (
          <button key={a.id} onClick={() => setSel(a)}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors ${sel?.id === a.id ? 'bg-violet-500/10' : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.03]'}`}>
            <div className="flex-1 min-w-0">
              <p className={`text-[13.5px] truncate ${sel?.id === a.id ? 'font-semibold text-violet-600 dark:text-violet-300' : 'text-dark-text'}`}>{a.name}</p>
              <p className="text-[11.5px] text-slate-400">{nomeNicho(a.folder_id)} · {usoTexto(a)}</p>
            </div>
            {sel?.id === a.id && <Check size={16} className="text-violet-500 shrink-0" />}
          </button>
        ))}
        {lista.length === 0 && <p className="py-6 text-center text-[13px] text-slate-400">Nenhuma ação com esse nome</p>}
      </div>
    </Modal>
  );
}
