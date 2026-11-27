// Cartões que saíram da aba Pré vendas para a aba Marketing (26/11/2026, pedido do Jean — a aba Pré
// vendas saiu das Métricas): comparecimento, no-show, motivos de perda e origem dos leads.
// Na aba antiga, motivos de perda e origem dependiam de achar o kanban "Pré-vendas" pelo nome; ele foi
// apagado em ~24/09/2026 e os dois cartões mostravam "sem dados". Aqui valem todos os kanbans.
//   • marcadas = sqlReunioesMarcadas (mesma regra do resto); realizadas = reunião registrada na aba do lead
//   • no-show / reagendadas = leads que entraram numa coluna com esse nome no período
//   • motivos de perda = leads perdidos ANTES de chegar a "Reunião Marcada" (os que perderam depois
//     ficam no card da aba Vendas), com última mudança no período, por motivo
//   • origem = leads do CRM criados no período, sem os descartados como lixo (sqlLeadConta)
// Período anterior = mesmo nº de dias imediatamente antes.
import type { Express } from 'express';
import type { Pool } from 'pg';
import { sqlReunioesMarcadas, sqlPassouReuniao } from './crm-reunioes';
import { sqlLeadConta } from './leads-validos';

const dataOk = (s: any) => typeof s === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s);

export function setupMarketingExtrasRoutes(app: Express, pool: Pool) {
  const reunioes = async (de: string, ate: string) => {
    const entrouEm = (filtro: string) => pool.query(
      `SELECT COUNT(DISTINCT h.lead_id)::int AS n FROM crm_comercial_history h
         JOIN crm_comercial_columns c ON h.to_coluna = c.id::text
        WHERE ${filtro} AND h.created_at >= $1 AND h.created_at < ($2::date + 1)`, [de, ate]);
    const [m, r, ns, rg] = await Promise.all([
      pool.query(sqlReunioesMarcadas('$1', '$2'), [de, ate]),
      pool.query(`SELECT COUNT(DISTINCT lead_id)::int AS n FROM crm_comercial_meetings WHERE meeting_date >= $1 AND meeting_date < ($2::date + 1)`, [de, ate]),
      entrouEm(`(LOWER(c.title) LIKE '%noshow%' OR LOWER(c.title) LIKE '%no-show%' OR LOWER(c.title) LIKE '%no show%')`),
      entrouEm(`LOWER(c.title) LIKE '%reagend%'`),
    ]);
    return { marcadas: Number(m.rows[0]?.marcadas) || 0, realizadas: r.rows[0].n, noshow: ns.rows[0].n, reagendadas: rg.rows[0].n };
  };

  app.get('/api/marketing-extras', async (req, res) => {
    try {
      const de = String(req.query.start || ''), ate = String(req.query.end || '');
      if (!dataOk(de) || !dataOk(ate)) return res.status(400).json({ error: 'Período inválido' });
      const dias = Math.round((Date.parse(ate) - Date.parse(de)) / 86400000) + 1;
      const fimAnt = new Date(Date.parse(de) - 86400000).toISOString().slice(0, 10);
      const iniAnt = new Date(Date.parse(de) - dias * 86400000).toISOString().slice(0, 10);
      const [atual, anterior, perdas, origens] = await Promise.all([
        reunioes(de, ate),
        reunioes(iniAnt, fimAnt),
        pool.query(
          `SELECT COALESCE(r.name, 'Sem motivo') AS motivo, COUNT(*)::int AS total
             FROM crm_comercial_leads l LEFT JOIN crm_comercial_loss_reasons r ON r.id = l.loss_reason_id
            WHERE l.is_lost AND NOT ${sqlPassouReuniao('l')} AND l.updated_at >= $1 AND l.updated_at < ($2::date + 1)
            GROUP BY 1 ORDER BY 2 DESC`, [de, ate]),
        pool.query(
          `SELECT COALESCE(NULLIF(TRIM(origem), ''), 'Sem origem') AS origem, COUNT(*)::int AS total
             FROM crm_comercial_leads
            WHERE created_at >= $1 AND created_at < ($2::date + 1) AND ${sqlLeadConta()}
            GROUP BY 1 ORDER BY 2 DESC`, [de, ate]),
      ]);
      res.json({ atual, anterior, periodo_anterior: { de: iniAnt, ate: fimAnt }, perdas: perdas.rows, origens: origens.rows });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao carregar' });
    }
  });
}
