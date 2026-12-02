// Lead ganho → Cliente Ativo + Onboarding Operacional.
//
// Uma lógica só para os dois caminhos que criam o cliente quando a venda fecha:
//  • a automação do CRM do GrapeHub (ações `create_client` e `create_onboarding`, server.ts);
//  • o webhook do AdvChat (POST /api/integracoes/advchat/lead-ganho), para onde o comercial
//    está migrando (02/12/2026).
// Mudou a regra de criar cliente/onboarding? Mude aqui — os dois caminhos chamam estas funções.
//
// O webhook é público (sem Firebase): autentica pelo ?token= contra ADVCHAT_WEBHOOK_TOKEN,
// comparado em tempo constante. É idempotente pelo ticket do AdvChat (`advchat_ganhos`):
// o ganho pode ser desfeito e refeito lá, e o segundo aviso não cria nada de novo.

import type { Express } from 'express';
import type { Pool } from 'pg';
import crypto from 'crypto';

type Db = { query: (text: string, params?: any[]) => Promise<any> };

export interface DadosGanho {
  clientName: string;
  nomeCompleto: string | null;
  telefone: string | null;
  email: string | null;
  cidade: string | null;
  /** Texto gravado em onboarding_tasks.produto — JSON {name,color} (a tela de Onboarding lê assim) ou texto simples. */
  produto: string | null;
  /** JSON { date, title, responsible, responsible_avatar, local, link, niche, closings, goal, notes } ou null. */
  meetingInfoJson: string | null;
}

/** Dia de hoje em São Paulo (a produção roda em UTC; depois das 21h o UTC já é amanhã). */
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** Cria o cliente em Clientes Ativos. Se já existe um com o mesmo nome, não cria (devolve o existente). */
export async function criarClienteAtivo(db: Db, d: DadosGanho, prefixoId: string): Promise<{ client_id: string; ja_existia: boolean }> {
  const existente = await db.query(
    `SELECT id FROM clients WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1`,
    [d.clientName]
  );
  if (existente.rows.length > 0) {
    console.log(`[Lead ganho] cliente "${d.clientName}" já existe (id: ${existente.rows[0].id}), pulando criação`);
    return { client_id: existente.rows[0].id, ja_existia: true };
  }
  const clientId = `${prefixoId}-${Date.now()}`;
  await db.query(
    `INSERT INTO clients (id, name, email, phone, status, start_date, location)
     VALUES ($1, $2, $3, $4, 'Ativo', $5, $6)`,
    [clientId, d.clientName, d.email || '', d.telefone || '', hojeSP(), d.cidade || '']
  );
  console.log(`[Lead ganho] cliente "${d.clientName}" criado com id ${clientId}`);
  return { client_id: clientId, ja_existia: false };
}

/**
 * Cria a tarefa de Onboarding Operacional (coluna "briefing-realizado") com as subtarefas do modelo.
 * Se já há uma tarefa operacional com o mesmo nome criada na última hora, só completa produto e
 * reunião que estiverem faltando (a automação podia disparar duas vezes no mesmo ganho).
 */
export async function criarOnboardingOperacional(db: Db, d: DadosGanho): Promise<{ task_id: number; ja_existia: boolean }> {
  const existente = await db.query(
    `SELECT id, produto, meeting_info FROM onboarding_tasks
     WHERE LOWER(TRIM(client_name)) = LOWER(TRIM($1))
       AND type = 'operacional'
       AND created_at > NOW() - INTERVAL '1 hour'
     LIMIT 1`,
    [d.clientName]
  );
  if (existente.rows.length > 0) {
    const t = existente.rows[0];
    if (d.produto && !t.produto) await db.query(`UPDATE onboarding_tasks SET produto = $1 WHERE id = $2`, [d.produto, t.id]);
    if (d.meetingInfoJson && !t.meeting_info) await db.query(`UPDATE onboarding_tasks SET meeting_info = $1 WHERE id = $2`, [d.meetingInfoJson, t.id]);
    console.log(`[Lead ganho] onboarding já existia para "${d.clientName}", atualizado (produto/reunião se faltavam)`);
    return { task_id: t.id, ja_existia: true };
  }

  const r = await db.query(
    `INSERT INTO onboarding_tasks (client_name, nome_completo, telefone_whatsapp, cidade, produto, meeting_info, status_group, type)
     VALUES ($1, $2, $3, $4, $5, $6, 'briefing-realizado', 'operacional') RETURNING id`,
    [d.clientName, d.nomeCompleto, d.telefone, d.cidade, d.produto, d.meetingInfoJson]
  );
  const taskId = r.rows[0].id;

  const modelo = await db.query(
    "SELECT title, order_index, description, internal_doc FROM onboarding_template_items WHERE type = 'operacional' ORDER BY order_index ASC"
  );
  if (modelo.rows.length > 0) {
    const values: string[] = [];
    const params: any[] = [];
    let i = 1;
    for (const item of modelo.rows) {
      values.push(`($${i++}, $${i++}, $${i++}, $${i++}, $${i++})`);
      params.push(taskId, item.title, item.order_index, item.description || null, item.internal_doc || null);
    }
    await db.query(`INSERT INTO onboarding_subtasks (task_id, title, order_index, description, internal_doc) VALUES ${values.join(', ')}`, params);
    await db.query(`UPDATE onboarding_tasks SET subtask_count = $1 WHERE id = $2`, [modelo.rows.length, taskId]);
  }
  console.log(`[Lead ganho] onboarding operacional criado para "${d.clientName}" (tarefa ${taskId})`);
  return { task_id: taskId, ja_existia: false };
}

// ── AdvChat ────────────────────────────────────────────────────────────────

const ETIQUETAS_QUE_NAO_SAO_PRODUTO = ['importado do grapehub', 'indicação', 'indicacao'];
const texto = (v: any) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Payload do AdvChat → os mesmos campos que a automação tira do lead do GrapeHub. */
export function dadosDoAdvchat(lead: any): DadosGanho {
  const f = lead?.formulario || {};
  const etiqueta = (Array.isArray(lead?.etiquetas_contato) ? lead.etiquetas_contato : [])
    .map(texto).find((e: string | null) => e && !ETIQUETAS_QUE_NAO_SAO_PRODUTO.includes(e.toLowerCase())) || null;
  const r = lead?.reuniao;
  return {
    clientName: texto(f.nome_fantasia) || texto(lead?.nome) || texto(f.nome_completo) || 'Novo Cliente',
    nomeCompleto: texto(f.nome_completo),
    telefone: texto(lead?.telefone) || texto(f.telefone_whatsapp),
    email: texto(lead?.email),
    cidade: texto(f.cidade),
    // Mesmo formato do produto que a automação grava hoje (a etiqueta do GrapeHub é {name,color})
    produto: etiqueta ? JSON.stringify({ name: etiqueta, color: '#8b5cf6' }) : null,
    meetingInfoJson: r && typeof r === 'object'
      ? JSON.stringify({
          date: r.date ?? null, title: r.title ?? null, responsible: r.responsible ?? null, responsible_avatar: null,
          local: r.local ?? null, link: r.link ?? null, niche: r.niche ?? null, closings: r.closings ?? null,
          goal: r.goal ?? null, notes: r.notes ?? null,
        })
      : null,
  };
}

/** Compara em tempo constante (hash dos dois lados, então tamanho diferente não vaza nada). */
function tokenConfere(recebido: unknown): boolean {
  const esperado = process.env.ADVCHAT_WEBHOOK_TOKEN || '';
  if (!esperado || typeof recebido !== 'string' || !recebido) return false;
  const a = crypto.createHash('sha256').update(recebido).digest();
  const b = crypto.createHash('sha256').update(esperado).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Processa um ganho dentro de uma transação já aberta pelo chamador. Separado da rota para
 * poder ser testado com ROLLBACK (o banco local é o de produção).
 */
export async function processarGanhoAdvchat(db: Db, ticketId: string, lead: any) {
  const reserva = await db.query(
    `INSERT INTO advchat_ganhos (ticket_id) VALUES ($1) ON CONFLICT (ticket_id) DO NOTHING RETURNING ticket_id`,
    [ticketId]
  );
  if (reserva.rows.length === 0) {
    const ja = await db.query(`SELECT onboarding_task_id, client_id FROM advchat_ganhos WHERE ticket_id = $1`, [ticketId]);
    return { ok: true, onboarding_task_id: ja.rows[0]?.onboarding_task_id ?? null, client_id: ja.rows[0]?.client_id ?? null, ja_existia: true, dados: null as DadosGanho | null };
  }
  const dados = dadosDoAdvchat(lead);
  const onboarding = await criarOnboardingOperacional(db, dados);
  const cliente = await criarClienteAtivo(db, dados, `advchat-${ticketId}`);
  await db.query(`UPDATE advchat_ganhos SET onboarding_task_id = $2, client_id = $3 WHERE ticket_id = $1`,
    [ticketId, onboarding.task_id, cliente.client_id]);
  return { ok: true, onboarding_task_id: onboarding.task_id, client_id: cliente.client_id, ja_existia: false, dados };
}

export async function setupLeadGanhoRoutes(app: Express, pool: Pool) {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS advchat_ganhos (
        ticket_id TEXT PRIMARY KEY,
        onboarding_task_id INTEGER,
        client_id TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`);
  } catch (e: any) {
    console.error('[advchat] migração:', e?.message || e);
  }

  const NOME = 'AdvChat → Onboarding + Cliente Ativo';
  const log = (ticket: string, nome: string, status: 'success' | 'error', msg: string) =>
    pool.query(
      `INSERT INTO automation_logs (automation_id, automation_name, lead_id, lead_nome, event, action_type, status, message)
       VALUES (NULL, $1, $2, $3, 'lead_won', 'create_onboarding+create_client', $4, $5)`,
      [NOME, ticket, nome, status, msg]
    ).catch(() => {});

  // Rota pública (PUBLIC_ROUTES em server.ts): quem autentica é o token.
  app.post('/api/integracoes/advchat/lead-ganho', async (req, res) => {
    if (!tokenConfere(req.query.token)) return res.status(401).json({ ok: false, error: 'token inválido' });

    const lead = req.body?.lead;
    const ticketId = texto(lead?.ticket_id) || texto(lead?.id);
    if (!lead || !ticketId) return res.status(400).json({ ok: false, error: 'payload sem lead.ticket_id' });
    const nomeLog = dadosDoAdvchat(lead).clientName;

    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const r = await processarGanhoAdvchat(db, ticketId, lead);
      await db.query('COMMIT');
      await log(ticketId, nomeLog, 'success', r.ja_existia
        ? `Ticket já processado (onboarding ${r.onboarding_task_id}, cliente ${r.client_id}) — nada criado`
        : `Onboarding ${r.onboarding_task_id} e cliente ${r.client_id} criados (responsável no AdvChat: ${lead.responsavel || '—'})`);
      res.json({ ok: true, onboarding_task_id: r.onboarding_task_id, client_id: r.client_id, ja_existia: r.ja_existia });
    } catch (e: any) {
      await db.query('ROLLBACK').catch(() => {});
      console.error('[advchat] lead ganho:', e?.message || e);
      await log(ticketId, nomeLog, 'error', e?.message || 'Erro desconhecido');
      res.status(500).json({ ok: false, error: 'falha ao processar o ganho' });
    } finally {
      db.release();
    }
  });
}
