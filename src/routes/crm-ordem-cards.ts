// Ordem dos cards dentro da coluna do CRM Comercial (26/11/2026). Antes não havia onde guardar:
// arrastar um card para cima/baixo na mesma coluna só mudava a tela, e o GET devolvia por
// created_at DESC — ao recarregar, voltava tudo. Agora `crm_comercial_leads.ordem` guarda a posição
// e o GET ordena por ela; card sem ordem (lead novo) aparece no topo, do mais novo para o mais antigo.
import type { Express } from 'express';
import type { Pool } from 'pg';

export async function setupCrmOrdemCardsRoutes(app: Express, pool: Pool) {
  await pool.query(`ALTER TABLE crm_comercial_leads ADD COLUMN IF NOT EXISTS ordem INTEGER`)
    .catch((e: any) => console.error('[crm-ordem-cards] migração:', e?.message || e));

  // Recebe a coluna inteira na ordem da tela e grava 0..n
  app.post('/api/crm-comercial/ordem-cards', async (req, res) => {
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 2000) : [];
    if (!ids.length) return res.status(400).json({ error: 'Lista vazia' });
    try {
      await pool.query(
        `UPDATE crm_comercial_leads l SET ordem = v.pos
           FROM (SELECT id, (ord - 1)::int AS pos FROM unnest($1::text[]) WITH ORDINALITY AS t(id, ord)) v
          WHERE l.id::text = v.id`, [ids]);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao salvar a ordem' });
    }
  });
}
