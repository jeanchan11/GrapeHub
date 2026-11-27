// Conector do Claude (27/11/2026) — página Integrações › Claude (`src/pages/Integracoes.tsx`).
// Mesmo desenho do GrapeCRM (backend/internal/handlers/claude_conector.go): o Claude (claude.ai, Desktop
// ou Code) entra como "conector personalizado" (MCP) usando uma chave gerada aqui.
//
//   • Chave de PROJETO: enxerga um cliente só — dados do projeto, produtos, histórico (reuniões,
//     comentários, otimizações), anúncios da Meta, evolução do resultado, NPS e risco de churn.
//     Gera: superadmin, admin, diretor-* e gerente-* (heads).
//   • Chave do SISTEMA: consulta o banco com as regras do CEO dos Gerentes de IA (ver_tabelas +
//     consultar_banco, só leitura, sem senhas/tokens). Gera: só superadmin; deixa de valer se quem
//     gerou deixar de ser superadmin.
//   Nenhuma das duas altera nada. No banco fica só o hash da chave; ela aparece uma vez, na criação.
//   Cada chamada vai para `claude_registro`. Revogar corta na hora.
//
// Protocolo: MCP por HTTP (JSON-RPC 2.0), resposta JSON simples (sem SSE).
// Endereço: POST /api/claude/mcp/<chave> (o claude.ai aceita só a URL) ou POST /api/claude/mcp com
// "Authorization: Bearer <chave>". A rota está em PUBLIC_ROUTES do server.ts: quem autentica é a chave.
import type { Express } from 'express';
import type { Pool } from 'pg';
import crypto from 'crypto';
import { _ferramentasGerentes } from './gerentes';

const hash = (chave: string) => crypto.createHash('sha256').update(chave.trim()).digest('hex');
const dataOk = (s: any) => typeof s === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s);
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const menosDias = (iso: string, d: number) => new Date(Date.parse(iso + 'T12:00:00Z') - d * 86400000).toISOString().slice(0, 10);
const limitar = (v: any, min: number, max: number, padrao: number) => {
  const x = Number(v); return Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : padrao;
};
const dinheiro = (v: any) => parseFloat(String(v ?? '').replace(/[^0-9,]/g, '').replace(',', '.')) || 0;

type Chave = { id: string; escopo: 'projeto' | 'sistema'; projeto: string | null; criadoPor: string; anota: boolean; autor: string };

// ── Ferramentas de PROJETO ──────────────────────────────────────────────────────
type FerrProjeto = { def: { name: string; description: string; inputSchema: any }; run: (pool: Pool, projeto: string, args: any) => Promise<unknown> };

const FERRAMENTAS_PROJETO: FerrProjeto[] = [
  {
    def: {
      name: 'ver_projeto',
      description: 'Ficha do projeto (cliente em gestão de tráfego): status, resultado atual, verba mensal, responsável, squad, desde quando é cliente, os produtos/campanhas (nome, status, verba, resultado, plataforma, gargalo) e as contas de anúncio ligadas. Comece por aqui.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    run: async (pool, projeto) => {
      const p = (await pool.query(
        `SELECT id, partner AS cliente, status, project_result AS resultado, investment AS verba_mensal, responsible AS responsavel,
                squad, "group" AS grupo, to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS cliente_desde
           FROM projects WHERE id = $1`, [projeto])).rows[0];
      if (!p) return { erro: 'Projeto não encontrado' };
      const produtos = (await pool.query(
        `SELECT name AS produto, status, budget AS verba, project_result AS resultado, platform AS plataforma,
                bottleneck AS gargalo, delivery AS veiculacao, ai_service AS ia
           FROM products WHERE project_id = $1 ORDER BY (status = 'Inativo'), name`, [projeto])).rows;
      const contas = (await pool.query(
        `SELECT platform AS plataforma, account_name AS conta, account_id, status,
                to_char(last_synced_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS ultima_sincronizacao
           FROM project_tokens WHERE project_id = $1 AND account_id IS NOT NULL`, [projeto])).rows;
      return { ...p, produtos, contas_de_anuncio: contas };
    },
  },
  {
    def: {
      name: 'historico_projeto',
      description: 'O que aconteceu no projeto: reuniões com o cliente (data, participantes, próximas ações/acordos), comentários do time e otimizações feitas nas campanhas, do mais recente para o mais antigo.',
      inputSchema: { type: 'object', properties: { dias: { type: 'integer', description: 'Janela em dias (padrão 90, máx. 730)' } }, additionalProperties: false },
    },
    run: async (pool, projeto, a) => {
      const dias = limitar(a?.dias, 1, 730, 90);
      const corta = (t: any, n = 3000) => { const s = String(t ?? '').replace(/<[^>]+>/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
      const reunioes = (await pool.query(
        `SELECT to_char(date, 'YYYY-MM-DD') AS dia, title AS titulo, attendees AS participantes, actions AS acoes
           FROM meetings WHERE project_id = $1 AND date >= NOW() - ($2 || ' days')::interval ORDER BY date DESC LIMIT 40`, [projeto, dias])).rows
        .map((r: any) => ({ ...r, acoes: corta(r.acoes) }));
      const comentarios = (await pool.query(
        `SELECT to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS quando, author AS autor, text AS texto, is_internal AS interno
           FROM project_comments WHERE project_id = $1 AND created_at >= NOW() - ($2 || ' days')::interval ORDER BY created_at DESC LIMIT 60`, [projeto, dias])).rows
        .map((r: any) => ({ ...r, texto: corta(r.texto, 1500) }));
      const otimizacoes = (await pool.query(
        `SELECT to_char(o.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS dia, p.name AS produto, o.author AS autor, o.type AS tipo,
                COALESCE(NULLIF(o.optimization, ''), o.message) AS texto
           FROM optimizations o JOIN products p ON p.id::text = o.product_id
          WHERE p.project_id = $1 AND o.created_at >= NOW() - ($2 || ' days')::interval
          ORDER BY o.created_at DESC LIMIT 80`, [projeto, dias])).rows
        .map((r: any) => ({ ...r, texto: corta(r.texto, 1000) }));
      return { janela_dias: dias, reunioes, comentarios, otimizacoes };
    },
  },
  {
    def: {
      name: 'resultados_anuncios',
      description: 'Desempenho das contas de anúncio do cliente na Meta (dados sincronizados): gasto, impressões, cliques, CTR, leads, mensagens e custo por lead, por dia ou por campanha.',
      inputSchema: {
        type: 'object',
        properties: {
          de: { type: 'string', description: 'AAAA-MM-DD (padrão: 30 dias atrás)' },
          ate: { type: 'string', description: 'AAAA-MM-DD (padrão: hoje)' },
          agrupar: { type: 'string', enum: ['dia', 'campanha', 'total'], description: 'padrão: total + por campanha' },
        },
        additionalProperties: false,
      },
    },
    run: async (pool, projeto, a) => {
      const ate = dataOk(a?.ate) ? a.ate : hojeSP();
      const de = dataOk(a?.de) ? a.de : menosDias(ate, 30);
      const contas = (await pool.query(`SELECT DISTINCT regexp_replace(account_id, '^act_', '') AS id FROM project_tokens WHERE project_id = $1 AND account_id IS NOT NULL`, [projeto])).rows.map((r: any) => r.id);
      if (!contas.length) return { aviso: 'O projeto não tem conta de anúncio ligada (aba Tokens do projeto).' };
      const soma = `SUM(spend)::float AS gasto, SUM(impressions)::int AS impressoes, SUM(clicks)::int AS cliques,
                    SUM(leads)::int AS leads, SUM(COALESCE(messages, 0))::int AS mensagens`;
      const onde = `WHERE regexp_replace(account_id, '^act_', '') = ANY($1) AND date BETWEEN $2 AND $3`;
      const enfeita = (r: any) => ({ ...r, gasto: Math.round(r.gasto * 100) / 100, ctr_pct: r.impressoes ? Math.round((r.cliques / r.impressoes) * 10000) / 100 : null, custo_por_lead: r.leads ? Math.round((r.gasto / r.leads) * 100) / 100 : null });
      const total = (await pool.query(`SELECT ${soma} FROM marketing.meta_insights ${onde}`, [contas, de, ate])).rows.map(enfeita)[0];
      const saida: any = { periodo: { de, ate }, total };
      if (a?.agrupar === 'dia') saida.por_dia = (await pool.query(`SELECT to_char(date, 'YYYY-MM-DD') AS dia, ${soma} FROM marketing.meta_insights ${onde} GROUP BY 1 ORDER BY 1`, [contas, de, ate])).rows.map(enfeita);
      if (a?.agrupar !== 'dia') saida.por_campanha = (await pool.query(`SELECT campaign_name AS campanha, ${soma} FROM marketing.meta_insights ${onde} GROUP BY 1 ORDER BY 2 DESC NULLS LAST LIMIT 40`, [contas, de, ate])).rows.map(enfeita);
      return saida;
    },
  },
  {
    def: {
      name: 'evolucao_resultado',
      description: 'Como o resultado do projeto (BOM, OK, RUIM, TESTANDO, PAUSADA) e a verba mudaram ao longo do tempo, pelas fotos diárias da carteira. Mostra só os dias em que algo mudou.',
      inputSchema: { type: 'object', properties: { dias: { type: 'integer', description: 'Janela em dias (padrão 180)' } }, additionalProperties: false },
    },
    run: async (pool, projeto, a) => {
      const dias = limitar(a?.dias, 7, 730, 180);
      const fotos = (await pool.query(
        `SELECT to_char(snapshot_date, 'YYYY-MM-DD') AS dia, project_result AS resultado, investment AS verba
           FROM project_result_snapshots WHERE project_id = $1 AND snapshot_date >= CURRENT_DATE - $2::int ORDER BY snapshot_date`, [projeto, dias])).rows;
      const mudancas: any[] = [];
      for (const f of fotos) {
        const u = mudancas[mudancas.length - 1];
        if (!u || u.resultado !== f.resultado || dinheiro(u.verba) !== dinheiro(f.verba)) mudancas.push(f);
      }
      return { janela_dias: dias, fotos: fotos.length, mudancas };
    },
  },
  {
    def: {
      name: 'nps_e_risco',
      description: 'Respostas da pesquisa de satisfação do cliente (notas de 1 a 5 por quesito e comentários) e a última avaliação de risco de churn do projeto.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    run: async (pool, projeto) => {
      const nps = (await pool.query(
        `SELECT to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS dia, grape_satisfaction AS satisfacao_grape,
                response_time_score AS tempo_de_resposta, project_result_score AS resultado, paid_traffic_score AS trafego_pago,
                operations_manager_score AS gestor, improvements AS melhorias, other_services AS outros_servicos
           FROM nps_responses WHERE project_id = $1 ORDER BY created_at DESC LIMIT 20`, [projeto])).rows;
      const risco = (await pool.query(
        `SELECT to_char(snapshot_date, 'YYYY-MM-DD') AS dia, checked_count AS sinais_de_risco_marcados
           FROM churn_risk_snapshots WHERE project_id = $1 ORDER BY snapshot_date DESC LIMIT 12`, [projeto])).rows;
      return { nps, risco_de_churn: risco };
    },
  },
];

// ── Ferramentas de ESCRITA (27/11/2026) — só chave de projeto "consulta e anota" ─────────────────
// Escrevem no MESMO formato da tela (aba Reuniões, Comentários, Histórico de otimizações, popup do produto),
// com o autor "Claude (via <quem gerou a chave>)". Cada uma devolve o que criou e o "antes" para o botão
// Desfazer da aba Integrações. Nada apaga, nada mexe em token ou conta de anúncio.
const RESULTADOS = ['RESULTADO BOM', 'RESULTADO OK', 'RESULTADO RUIM', 'TESTANDO', 'CAMPANHA PAUSADA', 'AGUARDANDO CRIATIVOS'];
const STATUS_PRODUTO = ['Rodando', 'Pausado', 'Inativo', 'Falta de saldo'];
const VEICULACOES = ['Full Time', 'Seg a Sex', 'Somente Horário Comercial'];
const PAGAMENTOS = ['Automático', 'Cartão', 'Manual'];
const semAcento = (t: string) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const escolhe = (valor: any, lista: string[], extra: (v: string) => string | null = () => null) => {
  if (valor == null || valor === '') return null;
  const v = semAcento(valor);
  return lista.find(x => semAcento(x) === v) || lista.find(x => semAcento(x).endsWith(' ' + v)) || extra(v);
};
const agoraSP = () => {
  const d = new Date();
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', ...o }).format(d);
  return { data: f({ day: '2-digit', month: '2-digit', year: 'numeric' }), hora: f({ hour: '2-digit', minute: '2-digit' }) };
};
const idCurto = () => Math.random().toString(36).slice(2, 11);
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Texto (com "- " para lista e **negrito**) → o HTML do editor da aba Reuniões
const textoParaHtml = (texto: string) => {
  const linha = (t: string) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const out: string[] = [];
  let lista: string[] = [];
  const fechaLista = () => { if (lista.length) { out.push(`<ul>${lista.map(i => `<li>${linha(i)}</li>`).join('')}</ul>`); lista = []; } };
  for (const bruto of String(texto || '').split(/\r?\n/)) {
    const t = bruto.trim();
    if (/^[-•*]\s+/.test(t)) { lista.push(t.replace(/^[-•*]\s+/, '')); continue; }
    fechaLista();
    if (t) out.push(`<p>${linha(t)}</p>`);
  }
  fechaLista();
  return out.join('');
};
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');

async function acharProduto(pool: Pool, projeto: string, ref: any) {
  const prods = (await pool.query(`SELECT id, name, status, project_result, budget, delivery, payment_method FROM products WHERE project_id = $1`, [projeto])).rows;
  const r = String(ref || '').trim();
  let achados = prods.filter((p: any) => p.id === r);
  if (!achados.length) achados = prods.filter((p: any) => semAcento(p.name) === semAcento(r));
  if (achados.length > 1) achados = achados.filter((p: any) => p.status !== 'Inativo').length === 1 ? achados.filter((p: any) => p.status !== 'Inativo') : achados;
  if (achados.length === 1) return achados[0];
  const lista = prods.map((p: any) => `${p.name} (id ${p.id}, ${p.status})`).join('; ');
  throw new Error(achados.length > 1 ? `Há mais de um produto "${r}". Use o id: ${lista}` : `Produto "${r}" não encontrado. Produtos do projeto: ${lista}`);
}

type Escrita = { resposta: unknown; criou?: any; antes?: any };
type FerrEscrita = { def: { name: string; description: string; inputSchema: any }; run: (pool: Pool, k: Chave, a: any) => Promise<Escrita> };

const FERRAMENTAS_ESCRITA: FerrEscrita[] = [
  {
    def: {
      name: 'registrar_reuniao',
      description: 'Registra uma reunião na aba Reuniões do projeto (data, participantes, próximas ações/acordos). Antes de chamar, mostre à pessoa o texto que vai gravar e espere ela confirmar.',
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['titulo', 'data', 'acoes'],
        properties: {
          titulo: { type: 'string', description: 'Ex.: Alinhamento' },
          data: { type: 'string', description: 'AAAA-MM-DD' },
          participantes: { type: 'string', description: 'Nomes separados por vírgula' },
          acoes: { type: 'string', description: 'Resumo, próximas ações e acordos. Use linhas com "- " para listas e **negrito** para subtítulos.' },
        },
      },
    },
    run: async (pool, k, a) => {
      if (!dataOk(a?.data)) throw new Error('Data no formato AAAA-MM-DD');
      if (!String(a?.titulo || '').trim() || !String(a?.acoes || '').trim()) throw new Error('Título e ações são obrigatórios');
      const id = idCurto();
      const html = textoParaHtml(a.acoes) + `<p><em>Registrado pelo ${esc(k.autor)}.</em></p>`;
      await pool.query(`INSERT INTO meetings (id, project_id, title, date, attendees, actions) VALUES ($1, $2, $3, $4::date + interval '3 hours', $5, $6)`,
        [id, k.projeto, String(a.titulo).trim().slice(0, 200), a.data, String(a.participantes || '').trim().slice(0, 300), html]);
      return { resposta: { ok: true, reuniao_id: id }, criou: { tabela: 'meetings', id } };
    },
  },
  {
    def: {
      name: 'comentar',
      description: 'Escreve um comentário na aba Comentários do projeto. Mostre o texto à pessoa e espere ela confirmar antes de chamar.',
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['texto'],
        properties: { texto: { type: 'string' }, interno: { type: 'boolean', description: 'true = só o time vê (padrão false)' } },
      },
    },
    run: async (pool, k, a) => {
      const texto = String(a?.texto || '').trim();
      if (!texto) throw new Error('Escreva o comentário');
      const r = (await pool.query(`INSERT INTO project_comments (project_id, author, author_photo, text, is_internal, images) VALUES ($1, $2, NULL, $3, $4, '[]') RETURNING id`,
        [k.projeto, k.autor, texto.slice(0, 5000), !!a?.interno])).rows[0];
      return { resposta: { ok: true, comentario_id: r.id }, criou: { tabela: 'project_comments', id: r.id } };
    },
  },
  {
    def: {
      name: 'anotar_otimizacao',
      description: 'Anota uma otimização no Histórico de otimizações de um produto (campanha) do projeto. Mostre o texto e espere a confirmação antes de chamar.',
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['produto', 'texto'],
        properties: { produto: { type: 'string', description: 'Nome ou id do produto (veja ver_projeto)' }, texto: { type: 'string' } },
      },
    },
    run: async (pool, k, a) => {
      const texto = String(a?.texto || '').trim();
      if (!texto) throw new Error('Escreva a otimização');
      const prod = await acharProduto(pool, k.projeto!, a?.produto);
      const { data, hora } = agoraSP();
      const id = idCurto();
      await pool.query(
        `INSERT INTO optimizations (id, product_id, author, author_photo, role, date, time, message, is_internal, images, optimization)
         VALUES ($1, $2, $3, NULL, 'claude', $4, $5, $6, false, '{}', 'Otimização')`,
        [id, prod.id, k.autor, data, hora, texto.slice(0, 5000)]);
      return { resposta: { ok: true, produto: prod.name, otimizacao_id: id }, criou: { tabela: 'optimizations', id } };
    },
  },
  {
    def: {
      name: 'mudar_produto',
      description: `Muda um produto (campanha) do projeto: resultado (${RESULTADOS.join(', ')}), status da campanha (${STATUS_PRODUTO.join(', ')}), verba/investimento mensal em reais, veiculação (${VEICULACOES.join(', ')}) e pagamento (${PAGAMENTOS.join(', ')}). Grava no histórico do produto como a tela faz. Diga à pessoa o que vai mudar (de → para) e espere a confirmação antes de chamar.`,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['produto'],
        properties: {
          produto: { type: 'string', description: 'Nome ou id do produto' },
          resultado: { type: 'string' }, status: { type: 'string' }, verba: { type: 'number', description: 'Reais por mês, ex.: 1800' },
          veiculacao: { type: 'string' }, pagamento: { type: 'string' },
        },
      },
    },
    run: async (pool, k, a) => {
      const prod = await acharProduto(pool, k.projeto!, a?.produto);
      const novo: Record<string, string> = {};
      const rotulo: Record<string, string> = { project_result: 'Resultado do produto', status: 'Status da Campanha', budget: 'Investimento', delivery: 'Veiculação', payment_method: 'Pagamento' };
      if (a?.resultado != null) {
        const v = escolhe(a.resultado, RESULTADOS, x => (['bom', 'ok', 'ruim'].includes(x) ? `RESULTADO ${x.toUpperCase()}` : null));
        if (!v) throw new Error(`Resultado inválido. Use: ${RESULTADOS.join(', ')}`); novo.project_result = v;
      }
      if (a?.status != null) { const v = escolhe(a.status, STATUS_PRODUTO); if (!v) throw new Error(`Status inválido. Use: ${STATUS_PRODUTO.join(', ')}`); novo.status = v; }
      if (a?.veiculacao != null) { const v = escolhe(a.veiculacao, VEICULACOES); if (!v) throw new Error(`Veiculação inválida. Use: ${VEICULACOES.join(', ')}`); novo.delivery = v; }
      if (a?.pagamento != null) { const v = escolhe(a.pagamento, PAGAMENTOS); if (!v) throw new Error(`Pagamento inválido. Use: ${PAGAMENTOS.join(', ')}`); novo.payment_method = v; }
      if (a?.verba != null) { const n = Number(a.verba); if (!Number.isFinite(n) || n < 0 || n > 1e6) throw new Error('Verba inválida'); novo.budget = brl(n); }
      const mudou = Object.keys(novo).filter(c => String(prod[c] ?? '') !== novo[c]);
      if (!mudou.length) return { resposta: { ok: true, nada_mudou: true, produto: prod.name } };

      const antesProj = (await pool.query(`SELECT status FROM projects WHERE id = $1`, [k.projeto])).rows[0];
      const c = await pool.connect();
      const notas: string[] = [];
      try {
        await c.query('BEGIN');
        await c.query(`UPDATE products SET ${mudou.map((f, i) => `${f} = $${i + 2}`).join(', ')} WHERE id = $1`, [prod.id, ...mudou.map(f => novo[f])]);
        const { data, hora } = agoraSP();
        for (const f of mudou) {
          const id = idCurto(); notas.push(id);
          await c.query(
            `INSERT INTO optimizations (id, product_id, author, author_photo, role, date, time, message, is_internal, images, status)
             VALUES ($1, $2, $3, NULL, 'claude', $4, $5, $6, false, '{}', 'Mudança de Status')`,
            [id, prod.id, k.autor, data, hora, `${rotulo[f]} alterado: de "${prod[f] || '-'}" para "${novo[f]}"`]);
        }
        // Mesma regra da tela: algum produto ativo que não está "Rodando" → projeto em Gargalo
        if (mudou.includes('status')) {
          const r = (await c.query(`SELECT bool_or(status IS NOT NULL AND status NOT IN ('Rodando', 'Inativo')) AS travado FROM products WHERE project_id = $1`, [k.projeto])).rows[0];
          await c.query(`UPDATE projects SET status = $2 WHERE id = $1`, [k.projeto, r.travado ? 'Gargalo' : 'Rodando']);
        }
        await c.query('COMMIT');
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
      const antes: any = { produto_id: prod.id, campos: Object.fromEntries(mudou.map(f => [f, prod[f]])), projeto_status: antesProj?.status };
      return {
        resposta: { ok: true, produto: prod.name, mudou: Object.fromEntries(mudou.map(f => [rotulo[f], { de: prod[f] || '-', para: novo[f] }])) },
        antes, criou: { tabela: 'optimizations', ids: notas },
      };
    },
  },
  {
    def: {
      name: 'mudar_resultado_projeto',
      description: `Muda o resultado do PROJETO (o do topo do popup, independente do resultado de cada produto): ${RESULTADOS.join(', ')}. Diga de → para e espere a confirmação antes de chamar.`,
      inputSchema: { type: 'object', additionalProperties: false, required: ['resultado'], properties: { resultado: { type: 'string' } } },
    },
    run: async (pool, k, a) => {
      const v = escolhe(a?.resultado, RESULTADOS, x => (['bom', 'ok', 'ruim'].includes(x) ? `RESULTADO ${x.toUpperCase()}` : null));
      if (!v) throw new Error(`Resultado inválido. Use: ${RESULTADOS.join(', ')}`);
      const antes = (await pool.query(`SELECT project_result FROM projects WHERE id = $1`, [k.projeto])).rows[0];
      if (antes?.project_result === v) return { resposta: { ok: true, nada_mudou: true } };
      await pool.query(`UPDATE projects SET project_result = $2 WHERE id = $1`, [k.projeto, v]);
      return { resposta: { ok: true, de: antes?.project_result || '-', para: v }, antes: { project_result: antes?.project_result ?? null } };
    },
  },
];

const INSTRUCOES_PROJETO = `Você está ligado ao GrapeHub, o sistema interno da Grape Mídia (agência de tráfego pago para escritórios de advocacia), com acesso a UM projeto (cliente).
Comece por ver_projeto. Datas em AAAA-MM-DD, horário de Brasília. Valores em reais.
Esta chave só lê: não altera nada no GrapeHub.`;
const INSTRUCOES_ANOTA = `Esta chave também ANOTA: registrar_reuniao, comentar, anotar_otimizacao, mudar_produto e mudar_resultado_projeto.
Regra: antes de qualquer uma delas, mostre à pessoa exatamente o que vai gravar ou mudar (de → para) e só chame depois que ela confirmar.
Tudo fica no histórico do projeto como "Claude (via …)" e pode ser desfeito na aba Integrações do projeto. Você não apaga nada.`;
const INSTRUCOES_SISTEMA = `Você está ligado ao GrapeHub, o sistema interno da Grape Mídia (agência de tráfego pago para escritórios de advocacia).
Use ver_tabelas para descobrir as tabelas e colunas e consultar_banco para rodar SELECTs (só leitura; senhas e tokens são bloqueados).
Leia o "sobre" de cada tabela antes de calcular: há regras da casa (ex.: competência de cartão por billing_month, leads descartados).
Esta chave só lê: não altera nada no GrapeHub.`;

export async function setupClaudeConectorRoutes(app: Express, pool: Pool) {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS claude_chaves (
      id TEXT PRIMARY KEY, nome TEXT NOT NULL DEFAULT 'Claude', chave_hash TEXT NOT NULL UNIQUE, final TEXT NOT NULL DEFAULT '',
      escopo TEXT NOT NULL DEFAULT 'projeto', project_id TEXT, criado_por TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(), usado_em TIMESTAMPTZ, revogada_em TIMESTAMPTZ, revogada_por TEXT)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS claude_registro (
      id SERIAL PRIMARY KEY, chave_id TEXT NOT NULL, project_id TEXT, ferramenta TEXT NOT NULL,
      argumentos JSONB, erro TEXT, criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await pool.query(`CREATE INDEX IF NOT EXISTS claude_registro_em ON claude_registro (criado_em DESC)`);
    await pool.query(`ALTER TABLE claude_chaves ADD COLUMN IF NOT EXISTS pode_anotar BOOLEAN NOT NULL DEFAULT FALSE`);
    await pool.query(`ALTER TABLE claude_registro ADD COLUMN IF NOT EXISTS antes JSONB, ADD COLUMN IF NOT EXISTS criou JSONB,
      ADD COLUMN IF NOT EXISTS desfeito_em TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS desfeito_por TEXT`);
  } catch (e: any) {
    console.error('[claude-conector] migração:', e?.message || e);
  }

  const papelDe = async (email: string) =>
    String((await pool.query('SELECT role FROM users WHERE LOWER(email) = $1', [email.toLowerCase()])).rows[0]?.role || '');
  const quemE = async (req: any) => {
    const email = String(req.user?.email || '').toLowerCase();
    if (!email || req.user?.clientAuth) return null;
    const papel = await papelDe(email);
    return {
      email, papel,
      geraProjeto: ['superadmin', 'admin'].includes(papel) || papel.startsWith('diretor') || papel.startsWith('gerente'),
      geraSistema: papel === 'superadmin',
    };
  };

  // ── Tela ──
  app.get('/api/integracoes/claude', async (req, res) => {
    const q = await quemE(req);
    if (!q?.geraProjeto) return res.status(403).json({ error: 'Sem acesso às integrações' });
    try {
      const chaves = (await pool.query(
        `SELECT k.id, k.nome, k.final, k.escopo, k.project_id, p.partner AS projeto, k.criado_por, u.name AS criado_por_nome,
                k.criado_em, k.usado_em, k.revogada_em, k.pode_anotar
           FROM claude_chaves k LEFT JOIN projects p ON p.id = k.project_id LEFT JOIN users u ON LOWER(u.email) = k.criado_por
          WHERE k.escopo = 'projeto' OR $1
          ORDER BY k.revogada_em IS NOT NULL, k.criado_em DESC`, [q.geraSistema])).rows;
      const registro = (await pool.query(
        `SELECT r.id, r.ferramenta, r.argumentos, r.erro, r.criado_em, k.nome AS chave, k.escopo, p.partner AS projeto,
                (r.criou IS NOT NULL OR r.antes IS NOT NULL) AS alterou, r.desfeito_em
           FROM claude_registro r JOIN claude_chaves k ON k.id = r.chave_id LEFT JOIN projects p ON p.id = r.project_id
          WHERE k.escopo = 'projeto' OR $1
          ORDER BY r.criado_em DESC LIMIT 100`, [q.geraSistema])).rows;
      const projetos = (await pool.query(
        `SELECT p.id, p.partner, COALESCE(mp.label, '') AS pagina FROM projects p LEFT JOIN menu_pages mp ON mp.id = p.page_id
          ORDER BY p.partner`)).rows;
      res.json({ chaves, registro, projetos, pode_sistema: q.geraSistema });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao carregar' }); }
  });

  // Aba Integrações do popup do projeto: só as chaves e o registro daquele projeto
  app.get('/api/integracoes/claude/projeto/:id', async (req, res) => {
    const q = await quemE(req);
    if (!q) return res.status(401).json({ error: 'Sem usuário' });
    try {
      const chaves = (await pool.query(
        `SELECT k.id, k.nome, k.final, k.escopo, k.project_id, k.criado_por, u.name AS criado_por_nome, k.criado_em, k.usado_em, k.revogada_em, k.pode_anotar
           FROM claude_chaves k LEFT JOIN users u ON LOWER(u.email) = k.criado_por
          WHERE k.escopo = 'projeto' AND k.project_id = $1 AND k.revogada_em IS NULL ORDER BY k.criado_em DESC`, [req.params.id])).rows;
      const registro = (await pool.query(
        `SELECT r.id, r.ferramenta, r.argumentos, r.erro, r.criado_em, k.nome AS chave,
                (r.criou IS NOT NULL OR r.antes IS NOT NULL) AS alterou, r.desfeito_em
           FROM claude_registro r JOIN claude_chaves k ON k.id = r.chave_id
          WHERE r.project_id = $1 AND k.escopo = 'projeto' ORDER BY r.criado_em DESC LIMIT 30`, [req.params.id])).rows;
      res.json({ chaves, registro, pode_gerar: q.geraProjeto });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao carregar' }); }
  });

  // Gerar: a chave volta UMA vez nesta resposta; no banco fica só o hash
  app.post('/api/integracoes/claude/chaves', async (req, res) => {
    const q = await quemE(req);
    if (!q?.geraProjeto) return res.status(403).json({ error: 'Sem acesso às integrações' });
    try {
      const escopo = req.body?.escopo === 'sistema' ? 'sistema' : 'projeto';
      if (escopo === 'sistema' && !q.geraSistema) return res.status(403).json({ error: 'Só o superadmin gera a chave do sistema' });
      let projeto: string | null = null;
      if (escopo === 'projeto') {
        projeto = String(req.body?.project_id || '');
        const ok = (await pool.query(`SELECT 1 FROM projects WHERE id = $1`, [projeto])).rowCount;
        if (!ok) return res.status(400).json({ error: 'Escolha o projeto' });
      }
      const ativas = (await pool.query(`SELECT COUNT(*)::int AS n FROM claude_chaves WHERE revogada_em IS NULL`)).rows[0].n;
      if (ativas >= 50) return res.status(400).json({ error: 'Limite de 50 chaves ativas. Revogue uma antes.' });
      const nome = String(req.body?.nome || '').trim().slice(0, 60) || 'Claude';
      const podeAnotar = escopo === 'projeto' && req.body?.pode_anotar === true;
      const chave = 'ghc_' + crypto.randomBytes(32).toString('base64url');
      const id = crypto.randomUUID();
      await pool.query(
        `INSERT INTO claude_chaves (id, nome, chave_hash, final, escopo, project_id, criado_por, pode_anotar) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, nome, hash(chave), chave.slice(-4), escopo, projeto, q.email, podeAnotar]);
      res.json({ id, chave, nome, escopo, pode_anotar: podeAnotar });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao gerar a chave' }); }
  });

  app.delete('/api/integracoes/claude/chaves/:id', async (req, res) => {
    const q = await quemE(req);
    if (!q?.geraProjeto) return res.status(403).json({ error: 'Sem acesso às integrações' });
    try {
      const k = (await pool.query(`SELECT escopo FROM claude_chaves WHERE id = $1`, [req.params.id])).rows[0];
      if (!k) return res.status(404).json({ error: 'Chave não encontrada' });
      if (k.escopo === 'sistema' && !q.geraSistema) return res.status(403).json({ error: 'Só o superadmin revoga a chave do sistema' });
      await pool.query(`UPDATE claude_chaves SET revogada_em = NOW(), revogada_por = $2 WHERE id = $1 AND revogada_em IS NULL`, [req.params.id, q.email]);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao revogar' }); }
  });

  // Desfazer o que o Claude escreveu (aba Integrações). Criou → apaga a linha; mudou → volta o "antes".
  app.post('/api/integracoes/claude/registro/:id/desfazer', async (req, res) => {
    const q = await quemE(req);
    if (!q?.geraProjeto) return res.status(403).json({ error: 'Só heads, diretores e admin desfazem' });
    const r = (await pool.query(`SELECT * FROM claude_registro WHERE id = $1`, [Number(req.params.id)])).rows[0];
    if (!r) return res.status(404).json({ error: 'Registro não encontrado' });
    if (r.desfeito_em) return res.status(409).json({ error: 'Já foi desfeito' });
    if (!r.criou && !r.antes) return res.status(400).json({ error: 'Essa consulta não alterou nada' });
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const cr = r.criou || {};
      if (['meetings', 'project_comments', 'optimizations'].includes(cr.tabela)) {
        const ids: string[] = cr.ids || (cr.id ? [String(cr.id)] : []);
        if (ids.length) await c.query(`DELETE FROM ${cr.tabela} WHERE id::text = ANY($1)`, [ids]);
      }
      if (r.ferramenta === 'mudar_produto' && r.antes?.produto_id) {
        const campos = Object.keys(r.antes.campos || {}).filter(f => ['project_result', 'status', 'budget', 'delivery', 'payment_method'].includes(f));
        if (campos.length) await c.query(`UPDATE products SET ${campos.map((f, i) => `${f} = $${i + 2}`).join(', ')} WHERE id = $1`,
          [r.antes.produto_id, ...campos.map(f => r.antes.campos[f])]);
        if (r.antes.projeto_status) await c.query(`UPDATE projects SET status = $2 WHERE id = $1`, [r.project_id, r.antes.projeto_status]);
      }
      if (r.ferramenta === 'mudar_resultado_projeto' && r.antes) {
        await c.query(`UPDATE projects SET project_result = $2 WHERE id = $1`, [r.project_id, r.antes.project_result]);
      }
      await c.query(`UPDATE claude_registro SET desfeito_em = NOW(), desfeito_por = $2 WHERE id = $1`, [r.id, q.email]);
      await c.query('COMMIT');
      res.json({ ok: true });
    } catch (e: any) {
      await c.query('ROLLBACK').catch(() => {});
      res.status(500).json({ error: e?.message || 'Erro ao desfazer' });
    } finally { c.release(); }
  });

  // ── MCP ──
  const chaveDaRequisicao = async (req: any): Promise<Chave | null> => {
    let chave = String(req.params?.chave || '');
    if (!chave) {
      const a = String(req.headers.authorization || '');
      if (/^bearer /i.test(a)) chave = a.slice(7).trim();
    }
    if (!chave.startsWith('ghc_')) return null;
    const k = (await pool.query(
      `UPDATE claude_chaves SET usado_em = NOW() WHERE chave_hash = $1 AND revogada_em IS NULL
       RETURNING id, escopo, project_id, criado_por, pode_anotar`, [hash(chave)])).rows[0];
    if (!k) return null;
    const papel = await papelDe(k.criado_por || '');
    // Chave do sistema só vale enquanto quem gerou continua superadmin
    if (k.escopo === 'sistema' && papel !== 'superadmin') return null;
    // Chave que anota volta a só consultar se quem gerou perdeu o papel de head/diretor/admin
    const anota = !!k.pode_anotar && (['superadmin', 'admin'].includes(papel) || papel.startsWith('diretor') || papel.startsWith('gerente'));
    const nome = (await pool.query('SELECT name FROM users WHERE LOWER(email) = $1', [String(k.criado_por || '').toLowerCase()])).rows[0]?.name;
    return { id: k.id, escopo: k.escopo, projeto: k.project_id, criadoPor: k.criado_por, anota, autor: `Claude (via ${nome || k.criado_por})` };
  };

  const ferramentasDe = (k: Chave) => {
    if (k.escopo === 'projeto') return [
      ...FERRAMENTAS_PROJETO.map(f => ({ ...f.def, annotations: { readOnlyHint: true } })),
      ...(k.anota ? FERRAMENTAS_ESCRITA.map(f => ({ ...f.def, annotations: { readOnlyHint: false, destructiveHint: false } })) : []),
    ];
    const F: any = _ferramentasGerentes;
    return ['ver_tabelas', 'consultar_banco'].map(n => ({ name: n, description: F[n].def.description, inputSchema: F[n].def.input_schema }));
  };

  const chamar = async (k: Chave, nome: string, args: any): Promise<unknown> => {
    if (k.escopo === 'projeto') {
      const w = FERRAMENTAS_ESCRITA.find(x => x.def.name === nome);
      if (w) {
        if (!k.anota) throw new Error('Esta chave só consulta. Gere uma chave "consulta e anota" na aba Integrações do projeto.');
        return { __escrita: await w.run(pool, k, args || {}) };
      }
      const f = FERRAMENTAS_PROJETO.find(x => x.def.name === nome);
      if (!f) throw new Error(`Ferramenta desconhecida: ${nome}`);
      return f.run(pool, k.projeto!, args || {});
    }
    if (!['ver_tabelas', 'consultar_banco'].includes(nome)) throw new Error(`Ferramenta desconhecida: ${nome}`);
    return (_ferramentasGerentes as any)[nome].run(pool, args || {}, { gerente: 'assistente', email: k.criadoPor });
  };

  const atender = async (k: Chave, p: any) => {
    const ehNotificacao = p?.id === undefined || p?.id === null;
    const ok = (result: any) => ({ jsonrpc: '2.0', id: p.id, result });
    const erro = (code: number, message: string) => ({ jsonrpc: '2.0', id: p?.id ?? null, error: { code, message } });
    switch (p?.method) {
      case 'initialize': {
        let titulo = 'GrapeHub · sistema';
        if (k.escopo === 'projeto') {
          const nome = (await pool.query(`SELECT partner FROM projects WHERE id = $1`, [k.projeto])).rows[0]?.partner;
          titulo = `GrapeHub · ${nome || 'projeto'}`;
        }
        return ok({
          protocolVersion: p.params?.protocolVersion || '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'GrapeHub', title: titulo, version: '1.0.0' },
          instructions: k.escopo === 'projeto' ? (k.anota ? INSTRUCOES_PROJETO.replace('Esta chave só lê: não altera nada no GrapeHub.', INSTRUCOES_ANOTA) : INSTRUCOES_PROJETO) : INSTRUCOES_SISTEMA,
        });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: ferramentasDe(k) });
      case 'resources/list': return ok({ resources: [] });
      case 'prompts/list': return ok({ prompts: [] });
      case 'tools/call': {
        const nome = String(p.params?.name || '');
        const args = p.params?.arguments || {};
        let texto = '', falha: string | null = null, criou: any = null, antes: any = null;
        try {
          let r: any = await chamar(k, nome, args);
          if (r && r.__escrita) { criou = r.__escrita.criou || null; antes = r.__escrita.antes || null; r = r.__escrita.resposta; }
          if (r && typeof r === 'object' && r.erro && Object.keys(r).length === 1) falha = String(r.erro);
          texto = JSON.stringify(r);
          if (texto.length > 120000) texto = texto.slice(0, 120000) + '…(cortado)';
        } catch (e: any) { falha = String(e?.message || e); }
        pool.query(`INSERT INTO claude_registro (chave_id, project_id, ferramenta, argumentos, erro, criou, antes) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [k.id, k.projeto, nome, JSON.stringify(args).slice(0, 4000), falha, criou ? JSON.stringify(criou) : null, antes ? JSON.stringify(antes) : null]).catch(() => {});
        return ok(falha ? { content: [{ type: 'text', text: falha }], isError: true } : { content: [{ type: 'text', text: texto }] });
      }
    }
    if (ehNotificacao || String(p?.method || '').startsWith('notifications/')) return null;
    return erro(-32601, `Método não suportado: ${p?.method}`);
  };

  const mcp = async (req: any, res: any) => {
    if (req.method === 'GET') { res.set('Allow', 'POST'); return res.status(405).end(); }
    const k = await chaveDaRequisicao(req);
    if (!k) return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Chave do Claude inválida ou revogada. Gere outra em Integrações › Claude.' } });
    const corpo = req.body;
    if (Array.isArray(corpo)) {
      const saidas = (await Promise.all(corpo.map(p => atender(k, p)))).filter(Boolean);
      return saidas.length ? res.json(saidas) : res.status(202).end();
    }
    if (!corpo || typeof corpo !== 'object') return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } });
    const r = await atender(k, corpo);
    return r ? res.json(r) : res.status(202).end();
  };
  app.all('/api/claude/mcp/:chave', mcp);
  app.all('/api/claude/mcp', mcp);
}
