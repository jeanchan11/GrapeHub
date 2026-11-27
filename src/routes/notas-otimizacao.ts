// Apagar nota do Histórico de otimizações do produto (27/11/2026). Antes, a lixeira só tirava a nota da
// lista e o salvamento em lote do projeto (POST /api/projects) apagava do banco toda nota que a tela não
// mandou — o que também apagava, sem aviso, notas que outra pessoa (ou o Claude) tinha criado depois de a
// página ser aberta. Agora o salvamento em lote nunca apaga; a nota sai só por aqui.
import type { Express } from 'express';
import type { Pool } from 'pg';

export function setupNotasOtimizacaoRoutes(app: Express, pool: Pool) {
  app.delete('/api/optimizations/:id', async (req: any, res) => {
    if (!req.user?.email || req.user?.clientAuth) return res.status(401).json({ error: 'Sem usuário' });
    try {
      const r = await pool.query(`DELETE FROM optimizations WHERE id = $1 RETURNING id, product_id`, [req.params.id]);
      if (!r.rowCount) return res.status(404).json({ error: 'Nota não encontrada' });
      console.log(`[notas] ${req.user.email} apagou a nota ${req.params.id} do produto ${r.rows[0].product_id}`);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao apagar a nota' });
    }
  });
}
