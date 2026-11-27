// Metas das taxas do Funil (Métricas do Comercial › Funil, 26/11/2026). Uma meta por passagem:
// lead_q (clique → lead qualificado), agendou (lead q. → reunião marcada), compareceu (marcada →
// realizada), fechou (realizada → contrato). Valor em % (0–100+). Sem meta salva, a tela usa a do
// Planejador comercial quando houver (comparecimento e fechamento).
// Quem edita: superadmin, admin, gerente-comercial, diretor-*. Ver é livre.
import type { Express } from 'express';
import type { Pool } from 'pg';

const CHAVES = ['lead_q', 'agendou', 'compareceu', 'fechou'];

export async function setupFunilMetasRoutes(app: Express, pool: Pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS funil_metas (
      chave TEXT PRIMARY KEY, valor NUMERIC NOT NULL, atualizado_por TEXT, atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
    .catch((e: any) => console.error('[funil-metas] migração:', e?.message || e));

  const papel = async (req: any) => {
    const email = String(req.user?.email || '').toLowerCase();
    if (!email) return { email: '', pode: false };
    const r = String((await pool.query('SELECT role FROM users WHERE LOWER(email) = $1', [email])).rows[0]?.role || '');
    return { email, pode: ['superadmin', 'admin', 'gerente-comercial'].includes(r) || r.startsWith('diretor') };
  };

  app.get('/api/funil-metas', async (req, res) => {
    try {
      const q = await papel(req);
      const rows = (await pool.query(`SELECT chave, valor FROM funil_metas`)).rows;
      res.json({ metas: Object.fromEntries(rows.map((r: any) => [r.chave, Number(r.valor)])), pode_editar: q.pode });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao carregar as metas' }); }
  });

  // valor null/'' apaga a meta
  app.put('/api/funil-metas', async (req, res) => {
    const q = await papel(req);
    if (!q.pode) return res.status(403).json({ error: 'Só a gestão comercial define as metas do funil' });
    const chave = String(req.body?.chave || '');
    if (!CHAVES.includes(chave)) return res.status(400).json({ error: 'Meta desconhecida' });
    const bruto = req.body?.valor;
    try {
      if (bruto === null || bruto === '' || bruto === undefined) {
        await pool.query(`DELETE FROM funil_metas WHERE chave = $1`, [chave]);
        return res.json({ ok: true, valor: null });
      }
      const valor = Number(String(bruto).replace(',', '.'));
      if (!Number.isFinite(valor) || valor <= 0 || valor > 1000) return res.status(400).json({ error: 'Meta entre 0 e 1000%' });
      await pool.query(
        `INSERT INTO funil_metas (chave, valor, atualizado_por) VALUES ($1, $2, $3)
         ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_por = EXCLUDED.atualizado_por, atualizado_em = NOW()`,
        [chave, valor, q.email]);
      res.json({ ok: true, valor });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao salvar a meta' }); }
  });
}
