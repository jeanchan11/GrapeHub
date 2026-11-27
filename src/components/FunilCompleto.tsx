import React, { useEffect, useState } from 'react';
import { Loader2, AlertCircle, CheckCircle2, AlertTriangle, XCircle, Target } from 'lucide-react';
import { toast } from '../lib/toast';
import { Cartao, CartaoKpi } from './graficos';

/**
 * Aba "Funil" das Métricas do comercial (enxuto a pedido do Jean, 26/11/2026): cliques → leads
 * qualificados (faturamento acima de R$ 10 mil) → reuniões marcadas → realizadas → contratos, com a
 * taxa de passagem e o custo de cada etapa. Números do `/api/marketing-dashboard` (mesmos da aba
 * Marketing; leads descartados como Teste/Número errado já saem lá).
 *
 * As duas últimas taxas mostram também o que o Planejador comercial usa
 * (`/api/comercial-data`) — é onde o planejado costuma descolar do real.
 */

interface Range { start: string; end: string }

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const int = (v: number) => Math.round(v).toLocaleString('pt-BR');
const pctTxt = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString('pt-BR', { maximumFractionDigits: a / b < 0.1 ? 1 : 0 })}%` : '—');


const FunilCompleto: React.FC<{ range: Range; versao?: number }> = ({ range, versao = 0 }) => {
  const [k, setK] = useState<any>(null);
  const [qualificados, setQualificados] = useState(0);
  const [plano, setPlano] = useState<any>(null);
  const [meta, setMeta] = useState<{ pageview_lp: number | null; clicou_agendar: number | null; impressoes?: number | null; cliques_link?: number | null; gasto?: number | null; motivo?: string | null } | null>(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [metas, setMetas] = useState<{ metas: Record<string, number>; pode_editar: boolean }>({ metas: {}, pode_editar: false });

  useEffect(() => {
    fetch('/api/funil-metas').then(r => (r.ok ? r.json() : null)).then(j => j && setMetas(j)).catch(() => {});
  }, []);
  const salvarMeta = async (chave: string, valor: string) => {
    try {
      const r = await fetch('/api/funil-metas', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chave, valor }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Erro ao salvar a meta');
      setMetas(m => {
        const novas = { ...m.metas };
        if (j.valor == null) delete novas[chave]; else novas[chave] = j.valor;
        return { ...m, metas: novas };
      });
    } catch (e: any) { toast.error(e.message); }
  };

  useEffect(() => {
    let vivo = true;
    setCarregando(true); setErro('');
    Promise.all([
      fetch(`/api/marketing-dashboard?start=${range.start}&end=${range.end}`).then(r => (r.ok ? r.json() : Promise.reject(new Error('Falha ao carregar o funil')))),
      fetch('/api/comercial-data').then(r => (r.ok ? r.json() : null)).catch(() => null),
      // Pageview da LP e clique no agendar vêm do Insights da Meta (conta da Grape)
      fetch(`/api/marketing-funil-meta?start=${range.start}&end=${range.end}`).then(r => r.json()).catch(() => null),
    ])
      .then(([d, p, m]) => { if (vivo) { setK(d?.kpis || null); setQualificados((d?.daily_leads || []).reduce((s: number, x: any) => s + (Number(x.acima_10k) || 0), 0)); setPlano(p); setMeta(m && !m.error ? m : { pageview_lp: null, clicou_agendar: null, motivo: m?.error || 'Não foi possível consultar a Meta.' }); } })
      .catch(e => vivo && setErro(e.message))
      .finally(() => vivo && setCarregando(false));
    return () => { vivo = false; };
  }, [range.start, range.end, versao]);

  if (carregando && !k) return <div className="flex justify-center py-24"><Loader2 size={26} className="animate-spin text-violet-500" /></div>;
  if (erro) return <div className="mx-6 md:mx-8 rounded-xl px-4 py-3 bg-red-500/10 border border-red-500/30 text-red-400 text-sm flex items-center gap-2"><AlertCircle size={16} /> {erro}</div>;
  if (!k) return null;

  // Com a Meta disponível, impressões/cliques/gasto saem dela (mesma atribuição do
  // pageview); sem ela, da tabela `facebook` como na aba Marketing.
  const daMeta = meta?.impressoes != null;
  const gasto = daMeta ? Number(meta!.gasto) || 0 : Number(k.total_spend) || 0;
  const n = (v: any) => Number(v) || 0;
  const cliques = daMeta ? n(meta!.cliques_link) : n(k.total_clicks);
  const leads = n(k.total_leads);
  const marcadas = n(k.reunioes_marcadas), realizadas = n(k.reunioes_realizadas), contratos = n(k.vendas_trafego);
  const custo = (div: number, rotulo: string) => (div > 0 ? rotulo.replace('#', brl(gasto / div)) : '');

  const etapas = [
    { rotulo: daMeta ? 'Cliques no link' : 'Cliques', valor: cliques, detalhe: custo(cliques, 'CPC #') },
    { rotulo: 'Leads qualificados', valor: qualificados, detalhe: custo(qualificados, '# / lead q.') },
    { rotulo: 'Reuniões marcadas', valor: marcadas, detalhe: custo(marcadas, '# / marcada') },
    { rotulo: 'Reuniões realizadas', valor: realizadas, detalhe: custo(realizadas, '# / realizada') },
    { rotulo: 'Contratos', valor: contratos, detalhe: custo(contratos, 'CAC #') },
  ];
  // Meta: a salva aqui; sem ela, a do Planejador comercial (só existe para comparecimento e fechamento)
  const metaDe = (chave: string, doPlano?: number | null) =>
    metas.metas[chave] != null ? { valor: metas.metas[chave], doPlano: false } : doPlano != null && Number.isFinite(doPlano) ? { valor: doPlano, doPlano: true } : null;
  const real = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
  const taxas: Taxa[] = [
    { chave: 'lead_q', valor: pctTxt(qualificados, cliques), real: real(qualificados, cliques), rotulo: 'viraram lead qualificado', meta: metaDe('lead_q') },
    { chave: 'agendou', valor: pctTxt(marcadas, qualificados), real: real(marcadas, qualificados), rotulo: 'marcaram reunião', meta: metaDe('agendou'),
      aviso: marcadas > qualificados ? 'Passa de 100% porque as reuniões contam também leads abaixo de R$ 10 mil.' : undefined },
    { chave: 'compareceu', valor: pctTxt(realizadas, marcadas), real: real(realizadas, marcadas), rotulo: 'compareceram',
      meta: metaDe('compareceu', plano?.noShowRate != null ? 100 - Number(plano.noShowRate) : null) },
    { chave: 'fechou', valor: pctTxt(contratos, realizadas), real: real(contratos, realizadas), rotulo: 'fecharam',
      meta: metaDe('fechou', plano?.meetingToClosingRate != null ? Number(plano.meetingToClosingRate) : null) },
  ];

  return (
    <div className="px-6 md:px-8 pb-10 space-y-4">
      <Cartao
        titulo="Funil"
        legenda="Do clique ao contrato · quanto passa de uma etapa para a outra e quanto custa cada uma"
        acao={<span className="pilula-cartao">{pctTxt(contratos, cliques)} do clique ao contrato · investido <b className="numero font-normal">{brl(gasto)}</b></span>}
      >
        {meta?.motivo && (
          <div className="mb-4 flex items-start gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-600 dark:text-amber-300">
            <AlertCircle size={13} className="shrink-0 mt-0.5" /> <span>{meta.motivo}</span>
          </div>
        )}
        <FunilEtapas etapas={etapas} taxas={taxas} podeEditar={metas.pode_editar} onMeta={salvarMeta} />
        <p className="text-[11px] text-slate-500 mt-5 leading-relaxed">
          Lead qualificado = faturamento acima de R$ 10 mil no formulário ({int(qualificados)} de {int(leads)} leads do período).
          Reuniões contam todas as origens e faixas de faturamento; contratos, só os de origem "campanhas".
          Realizada = tem a reunião registrada na aba Reuniões do lead.
          Cor da taxa: verde = meta atingida · amarelo = 70% da meta ou mais · vermelho = abaixo disso.
        </p>
      </Cartao>

      {/* Leitura rápida */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          { t: 'Do clique ao contrato', v: pctTxt(contratos, cliques), s: `${int(cliques)} cliques → ${int(contratos)} contratos` },
          { t: 'Do lead qualificado ao contrato', v: pctTxt(contratos, qualificados), s: `${int(qualificados)} leads qualificados → ${int(contratos)} contratos` },
          { t: 'Da reunião marcada ao contrato', v: pctTxt(contratos, marcadas), s: `${int(marcadas)} marcadas → ${int(contratos)} contratos` },
          { t: 'Receita dos contratos do tráfego', v: brl(Number(k.receita_trafego) || 0), s: gasto > 0 ? `${((Number(k.receita_trafego) || 0) / gasto).toFixed(1).replace('.', ',')}× o investido no período` : '' },
        ].map(c => (
          <CartaoKpi key={c.t} titulo={c.t} valor={<span className="text-[30px]">{c.v}</span>} apoio={c.s || undefined} />
        ))}
      </div>
    </div>
  );
};

// ── Funil em fluxo (26/11/2026, no molde do "Billing flow" que o Jean mandou) ─────────────────
// Faixas sobrepostas que afinam da esquerda para a direita; divisórias com a taxa de passagem no
// topo; pílula com o número no meio de cada etapa; nome e custo embaixo. A espessura usa escala
// LOG: de 3.799 cliques para 1 contrato, uma escala linear deixaria tudo depois da 1ª etapa como
// um fio. Uma cor só (a de destaque); as três camadas dão profundidade, não significado.
type Etapa = { rotulo: string; valor: number; detalhe: string };
type Taxa = {
  chave: string; valor: string; real: number | null; rotulo: string; aviso?: string;
  meta: { valor: number; doPlano: boolean } | null;
};

// Situação da taxa contra a meta. Verde = atingiu; amarelo = chegou a 70% da meta; vermelho = abaixo.
const SITUACAO = {
  atingida: { rotulo: 'atingida', Icone: CheckCircle2, cor: '#059669', fundo: 'rgba(16,185,129,.12)' },
  perto: { rotulo: 'perto', Icone: AlertTriangle, cor: '#d97706', fundo: 'rgba(245,158,11,.14)' },
  longe: { rotulo: 'longe', Icone: XCircle, cor: '#e11d48', fundo: 'rgba(244,63,94,.12)' },
};
const situacaoDe = (real: number | null, meta: number) =>
  real == null ? null : real >= meta ? SITUACAO.atingida : real >= meta * 0.7 ? SITUACAO.perto : SITUACAO.longe;
const pctMeta = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

function FunilEtapas({ etapas, taxas, podeEditar, onMeta }: {
  etapas: Etapa[]; taxas: Taxa[]; podeEditar: boolean; onMeta: (chave: string, valor: string) => void;
}) {
  const [foco, setFoco] = React.useState<number | null>(null);
  const n = etapas.length;
  const W = 1000, H = 260, MAX = 230, MIN = 16;
  const topo = Math.max(1, ...etapas.map(e => e.valor));
  const esp = (v: number) => MIN + (MAX - MIN) * (Math.log10(Math.max(0, v) + 1) / Math.log10(topo + 1));
  const xc = (i: number) => ((i + 0.5) / n) * W;
  const pontos = [{ x: 0, t: esp(etapas[0].valor) }, ...etapas.map((e, i) => ({ x: xc(i), t: esp(e.valor) })), { x: W, t: esp(etapas[n - 1].valor) }];
  // Curva suave entre os pontos (controles na metade horizontal de cada trecho)
  const faixa = (k: number) => {
    const p = pontos.map(q => ({ x: q.x, y1: H / 2 - (q.t * k) / 2, y2: H / 2 + (q.t * k) / 2 }));
    let d = `M ${p[0].x},${p[0].y1}`;
    for (let i = 1; i < p.length; i++) { const m = (p[i - 1].x + p[i].x) / 2; d += ` C ${m},${p[i - 1].y1} ${m},${p[i].y1} ${p[i].x},${p[i].y1}`; }
    d += ` L ${p[p.length - 1].x},${p[p.length - 1].y2}`;
    for (let i = p.length - 2; i >= 0; i--) { const m = (p[i + 1].x + p[i].x) / 2; d += ` C ${m},${p[i + 1].y2} ${m},${p[i].y2} ${p[i].x},${p[i].y2}`; }
    return d + ' Z';
  };
  const camadas = [{ k: 1, a: 0.13 }, { k: 0.72, a: 0.22 }, { k: 0.46, a: 0.42 }];

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]">
        {/* Taxas de passagem, em cima de cada divisória, com a meta e a cor da situação */}
        <div className="relative z-10 h-[92px]">
          {taxas.map((t, i) => (
            <div key={t.chave} className="absolute top-0 -translate-x-1/2" style={{ left: `${((i + 1) / n) * 100}%` }}>
              <TaxaComMeta t={t} podeEditar={podeEditar} onMeta={v => onMeta(t.chave, v)} />
            </div>
          ))}
        </div>

        <div className="relative h-[260px]" onMouseLeave={() => setFoco(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
            {camadas.map(c => <path key={c.k} d={faixa(c.k)} style={{ fill: `rgb(var(--accent-color) / ${c.a})` }} />)}
          </svg>
          {/* Divisórias */}
          {etapas.slice(1).map((_, i) => (
            <div key={i} className="absolute -top-3 bottom-0 border-l border-dashed border-black/15 dark:border-white/15" style={{ left: `${((i + 1) / n) * 100}%` }} />
          ))}
          {/* Colunas: realce no hover + pílula com o número */}
          {etapas.map((e, i) => (
            <div key={e.rotulo} onMouseEnter={() => setFoco(i)} title={`${e.rotulo}: ${int(e.valor)}${e.detalhe ? ` · ${e.detalhe}` : ''}`}
              className={`absolute inset-y-0 flex items-center justify-center transition-colors ${foco === i ? 'bg-black/[0.025] dark:bg-white/[0.03]' : ''}`}
              style={{ left: `${(i / n) * 100}%`, width: `${100 / n}%` }}>
              <span className="numero rounded-full bg-white px-3.5 py-1.5 text-[15px] leading-none text-slate-900 shadow-[0_2px_10px_rgba(0,0,0,0.12)] dark:bg-[rgb(var(--dark-card))] dark:text-white">
                {int(e.valor)}
              </span>
            </div>
          ))}
        </div>

        {/* Nome e custo de cada etapa */}
        <div className="mt-3 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {etapas.map((e, i) => (
            <div key={e.rotulo} className="px-1 text-center">
              <p className={`text-[12.5px] font-medium ${foco === i ? 'text-dark-text' : 'text-slate-600 dark:text-slate-300'}`}>{e.rotulo}</p>
              <p className="mt-0.5 truncate text-[11px] text-slate-400" title={e.detalhe || undefined}>{e.detalhe || '—'}</p>
            </div>
          ))}
        </div>
        {taxas.some(t => t.aviso) && <p className="mt-3 text-[10.5px] text-slate-400">* passa de 100% porque as reuniões contam também leads abaixo de R$ 10 mil.</p>}
      </div>
    </div>
  );
}

function TaxaComMeta({ t, podeEditar, onMeta }: { t: Taxa; podeEditar: boolean; onMeta: (v: string) => void }) {
  const [editando, setEditando] = React.useState(false);
  const [texto, setTexto] = React.useState('');
  const caixa = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!editando) return;
    const fora = (e: MouseEvent) => { if (caixa.current && !caixa.current.contains(e.target as Node)) setEditando(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [editando]);
  const sit = t.meta ? situacaoDe(t.real, t.meta.valor) : null;
  const abrir = () => { if (!podeEditar) return; setTexto(t.meta ? String(t.meta.valor).replace('.', ',') : ''); setEditando(true); };
  const salvar = (v: string) => { onMeta(v); setEditando(false); };

  return (
    <div ref={caixa} className="relative flex flex-col items-center text-center" data-sem-ampliar="" title={t.aviso}>
      <p className="numero text-[19px] leading-none" style={{ color: sit?.cor || 'rgb(var(--dark-text))' }}>{t.valor}{t.aviso ? '*' : ''}</p>
      <p className="mt-1 whitespace-nowrap text-[10.5px] text-slate-500 dark:text-slate-400">{t.rotulo}</p>
      {t.meta ? (
        <button type="button" onClick={abrir} disabled={!podeEditar}
          title={podeEditar ? 'Mudar a meta' : t.meta.doPlano ? 'Meta do Planejador comercial' : undefined}
          className="mt-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold disabled:cursor-default"
          style={{ background: sit?.fundo || 'rgba(148,163,184,.15)', color: sit?.cor || '#64748b' }}>
          {sit ? <sit.Icone size={11} /> : <Target size={11} />}
          meta {pctMeta(t.meta.valor)}{sit ? ` · ${sit.rotulo}` : ''}{t.meta.doPlano ? ' (plano)' : ''}
        </button>
      ) : podeEditar ? (
        <button type="button" onClick={abrir}
          className="mt-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-black/15 px-2 py-0.5 text-[10.5px] font-medium text-slate-400 hover:border-violet-500/50 hover:text-violet-500 dark:border-white/15">
          <Target size={11} /> definir meta
        </button>
      ) : null}

      {editando && (
        <div onClick={e => e.stopPropagation()} className="absolute top-full z-30 mt-1.5 w-[200px] rounded-xl border border-black/10 bg-white p-2.5 text-left shadow-2xl dark:border-white/10 dark:bg-[rgb(var(--dark-card))]">
          <p className="mb-1.5 text-[11px] font-medium text-slate-500">Meta de “{t.rotulo}”</p>
          <form onSubmit={e => { e.preventDefault(); salvar(texto); }} className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <input autoFocus value={texto} onChange={e => setTexto(e.target.value)} inputMode="decimal" placeholder="ex.: 3"
                onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setEditando(false); } }}
                className="h-8 w-full rounded-lg border border-black/10 bg-transparent pl-2 pr-6 text-[13px] text-dark-text focus:outline-none focus:ring-2 focus:ring-violet-500/40 dark:border-white/10" />
              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[12px] text-slate-400">%</span>
            </div>
            <button type="submit" className="h-8 rounded-lg bg-violet-600 px-2.5 text-[12px] font-semibold text-white hover:bg-violet-700">Ok</button>
          </form>
          <div className="mt-1.5 flex justify-between text-[11px]">
            <button type="button" onClick={() => setEditando(false)} className="text-slate-400 hover:text-dark-text">Cancelar</button>
            {t.meta && !t.meta.doPlano && <button type="button" onClick={() => salvar('')} className="text-slate-400 hover:text-rose-500">Tirar meta</button>}
          </div>
        </div>
      )}
    </div>
  );
}

export default FunilCompleto;
