// Roadmap IA (19/11/2026) — acompanha as IAs de fechamento que estão sendo construídas dentro do
// CRM da Grape: em que etapa estão (ideia → desenvolvimento → testes → no ar), quem cuida, o prazo
// e o registro de cada teste. Página template `roadmap-ia` (src/pages/RoadmapIA.tsx).
//
// Tabelas: roadmap_ia (a IA), roadmap_ia_testes (cada teste, com resultado) e roadmap_ia_eventos
// (histórico automático: criação, troca de etapa, progresso, teste, anotação).
// Quem pode: qualquer pessoa logada vê, cria e edita; apagar IA = quem criou, admin ou superadmin.
import type { Express } from 'express';
import type { Pool } from 'pg';

const ETAPAS = ['ideia', 'desenvolvimento', 'testes', 'no_ar', 'pausada'];
const NOME_ETAPA: Record<string, string> = {
  ideia: 'Ideia', desenvolvimento: 'Desenvolvimento', testes: 'Testes', no_ar: 'No ar', pausada: 'Pausada',
};
const RESULTADOS = ['aprovado', 'parcial', 'reprovado'];
const dataOk = (s: any) => typeof s === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s);
const txt = (v: any, max = 4000) => (v == null ? null : String(v).trim().slice(0, max) || null);

const COLS = `id, page_id, nome, objetivo, onde_atua, descricao, metrica, proximo_passo, status, progresso,
  responsavel, responsavel_nome, to_char(prazo, 'YYYY-MM-DD') AS prazo, ordem, criado_por, criado_em, atualizado_em`;

export async function setupRoadmapIaRoutes(app: Express, pool: Pool) {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS roadmap_ia (
      id SERIAL PRIMARY KEY, page_id TEXT NOT NULL DEFAULT 'roadmap-ia', nome TEXT NOT NULL,
      objetivo TEXT, onde_atua TEXT, descricao TEXT, metrica TEXT, proximo_passo TEXT,
      status TEXT NOT NULL DEFAULT 'ideia', progresso INTEGER NOT NULL DEFAULT 0,
      responsavel TEXT, responsavel_nome TEXT, prazo DATE, ordem INTEGER NOT NULL DEFAULT 0,
      criado_por TEXT, criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(), atualizado_por TEXT)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS roadmap_ia_testes (
      id SERIAL PRIMARY KEY, ia_id INTEGER NOT NULL REFERENCES roadmap_ia(id) ON DELETE CASCADE,
      dia DATE NOT NULL DEFAULT CURRENT_DATE, cenario TEXT NOT NULL, resultado TEXT NOT NULL,
      nota INTEGER, observacao TEXT, link TEXT, testado_por TEXT, testado_por_nome TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS roadmap_ia_eventos (
      id SERIAL PRIMARY KEY, ia_id INTEGER NOT NULL REFERENCES roadmap_ia(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL, texto TEXT NOT NULL, autor TEXT, autor_nome TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await pool.query(`CREATE INDEX IF NOT EXISTS roadmap_ia_testes_ia ON roadmap_ia_testes (ia_id, dia DESC)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS roadmap_ia_eventos_ia ON roadmap_ia_eventos (ia_id, criado_em DESC)`);
  } catch (e: any) {
    console.error('[roadmap-ia] migração:', e?.message || e);
  }

  const quemE = async (req: any) => {
    const email = String(req.user?.email || '').toLowerCase();
    if (!email) return null;
    const u = (await pool.query('SELECT name, role FROM users WHERE LOWER(email) = $1', [email])).rows[0];
    return { email, nome: u?.name || email, papel: String(u?.role || '') };
  };
  const nomeDe = async (email: string | null) => {
    if (!email) return null;
    const u = (await pool.query('SELECT name FROM users WHERE LOWER(email) = $1', [email.toLowerCase()])).rows[0];
    return u?.name || email;
  };
  const evento = (iaId: number, tipo: string, texto: string, q: { email: string; nome: string }) =>
    pool.query(`INSERT INTO roadmap_ia_eventos (ia_id, tipo, texto, autor, autor_nome) VALUES ($1, $2, $3, $4, $5)`,
      [iaId, tipo, texto, q.email, q.nome]);

  // Lista da página, com o resumo dos testes de cada IA
  app.get('/api/roadmap-ia', async (req, res) => {
    try {
      const pageId = String(req.query.page_id || 'roadmap-ia');
      const rows = (await pool.query(
        `SELECT r.*, COALESCE(t.total, 0)::int AS testes, COALESCE(t.aprovados, 0)::int AS aprovados,
                COALESCE(t.parciais, 0)::int AS parciais, COALESCE(t.reprovados, 0)::int AS reprovados,
                u.ultimo_dia, u.ultimo_resultado
           FROM (SELECT ${COLS} FROM roadmap_ia WHERE page_id = $1) r
           LEFT JOIN (SELECT ia_id, COUNT(*) AS total,
                             COUNT(*) FILTER (WHERE resultado = 'aprovado') AS aprovados,
                             COUNT(*) FILTER (WHERE resultado = 'parcial') AS parciais,
                             COUNT(*) FILTER (WHERE resultado = 'reprovado') AS reprovados
                        FROM roadmap_ia_testes GROUP BY ia_id) t ON t.ia_id = r.id
           LEFT JOIN LATERAL (SELECT to_char(dia, 'YYYY-MM-DD') AS ultimo_dia, resultado AS ultimo_resultado
                                FROM roadmap_ia_testes WHERE ia_id = r.id ORDER BY dia DESC, id DESC LIMIT 1) u ON TRUE
          ORDER BY r.ordem, r.atualizado_em DESC`, [pageId])).rows;
      const testes30 = (await pool.query(
        `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE t.resultado = 'aprovado')::int AS aprovados
           FROM roadmap_ia_testes t JOIN roadmap_ia r ON r.id = t.ia_id
          WHERE r.page_id = $1 AND t.dia >= CURRENT_DATE - 30`, [pageId])).rows[0];
      res.json({ itens: rows, testes_30d: testes30 });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao carregar o roadmap' });
    }
  });

  // Uma IA com testes e histórico
  app.get('/api/roadmap-ia/:id', async (req, res) => {
    try {
      const id = Number(req.params.id);
      const ia = (await pool.query(`SELECT ${COLS} FROM roadmap_ia WHERE id = $1`, [id])).rows[0];
      if (!ia) return res.status(404).json({ error: 'IA não encontrada' });
      const testes = (await pool.query(
        `SELECT id, to_char(dia, 'YYYY-MM-DD') AS dia, cenario, resultado, nota, observacao, link,
                testado_por, testado_por_nome, criado_em
           FROM roadmap_ia_testes WHERE ia_id = $1 ORDER BY dia DESC, id DESC`, [id])).rows;
      const eventos = (await pool.query(
        `SELECT id, tipo, texto, autor, autor_nome, criado_em FROM roadmap_ia_eventos
          WHERE ia_id = $1 ORDER BY criado_em DESC, id DESC LIMIT 200`, [id])).rows;
      res.json({ ...ia, lista_testes: testes, eventos });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao carregar a IA' });
    }
  });

  app.post('/api/roadmap-ia', async (req, res) => {
    try {
      const q = await quemE(req);
      if (!q) return res.status(401).json({ error: 'Sem usuário' });
      const b = req.body || {};
      const nome = txt(b.nome, 200);
      if (!nome) return res.status(400).json({ error: 'Dê um nome para a IA' });
      const status = ETAPAS.includes(b.status) ? b.status : 'ideia';
      const responsavel = txt(b.responsavel, 200)?.toLowerCase() || null;
      const ordem = (await pool.query(`SELECT COALESCE(MAX(ordem), 0) + 1 AS o FROM roadmap_ia`)).rows[0].o;
      const ia = (await pool.query(
        `INSERT INTO roadmap_ia (page_id, nome, objetivo, onde_atua, descricao, metrica, proximo_passo, status, progresso,
                                 responsavel, responsavel_nome, prazo, ordem, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14) RETURNING ${COLS}`,
        [txt(b.page_id, 100) || 'roadmap-ia', nome, txt(b.objetivo), txt(b.onde_atua, 300), txt(b.descricao, 8000),
          txt(b.metrica), txt(b.proximo_passo), status, Math.max(0, Math.min(100, Number(b.progresso) || 0)),
          responsavel, await nomeDe(responsavel), dataOk(b.prazo) ? b.prazo : null, ordem, q.email])).rows[0];
      await evento(ia.id, 'criada', `Criou a IA em ${NOME_ETAPA[status]}`, q);
      res.json(ia);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao criar' });
    }
  });

  app.patch('/api/roadmap-ia/:id', async (req, res) => {
    try {
      const q = await quemE(req);
      if (!q) return res.status(401).json({ error: 'Sem usuário' });
      const id = Number(req.params.id);
      const antes = (await pool.query(`SELECT ${COLS} FROM roadmap_ia WHERE id = $1`, [id])).rows[0];
      if (!antes) return res.status(404).json({ error: 'IA não encontrada' });
      const b = req.body || {};
      const sets: string[] = [];
      const vals: any[] = [];
      const por = (col: string, v: any) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
      const eventos: { tipo: string; texto: string }[] = [];

      if ('nome' in b) { const v = txt(b.nome, 200); if (!v) return res.status(400).json({ error: 'O nome não pode ficar vazio' }); por('nome', v); }
      for (const c of ['objetivo', 'metrica', 'proximo_passo'] as const) if (c in b) por(c, txt(b[c]));
      if ('onde_atua' in b) por('onde_atua', txt(b.onde_atua, 300));
      if ('descricao' in b) por('descricao', txt(b.descricao, 8000));
      if ('status' in b && ETAPAS.includes(b.status) && b.status !== antes.status) {
        por('status', b.status);
        eventos.push({ tipo: 'status', texto: `${NOME_ETAPA[antes.status] || antes.status} → ${NOME_ETAPA[b.status]}` });
        if (b.status === 'no_ar' && !('progresso' in b)) por('progresso', 100);
      }
      if ('progresso' in b) {
        const p = Math.max(0, Math.min(100, Math.round(Number(b.progresso) || 0)));
        if (p !== antes.progresso) { por('progresso', p); eventos.push({ tipo: 'progresso', texto: `Progresso ${antes.progresso}% → ${p}%` }); }
      }
      if ('responsavel' in b) {
        const r = txt(b.responsavel, 200)?.toLowerCase() || null;
        if (r !== (antes.responsavel || null)) {
          const nome = await nomeDe(r);
          por('responsavel', r); por('responsavel_nome', nome);
          eventos.push({ tipo: 'responsavel', texto: nome ? `Responsável: ${nome}` : 'Ficou sem responsável' });
        }
      }
      if ('prazo' in b) {
        const p = dataOk(b.prazo) ? b.prazo : null;
        if (p !== antes.prazo) {
          por('prazo', p);
          eventos.push({ tipo: 'prazo', texto: p ? `Prazo: ${p.slice(8, 10)}/${p.slice(5, 7)}/${p.slice(0, 4)}` : 'Prazo removido' });
        }
      }
      if ('ordem' in b && Number.isFinite(Number(b.ordem))) por('ordem', Math.round(Number(b.ordem)));
      if (!sets.length) return res.json(antes);

      por('atualizado_por', q.email);
      sets.push('atualizado_em = NOW()');
      vals.push(id);
      const ia = (await pool.query(`UPDATE roadmap_ia SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING ${COLS}`, vals)).rows[0];
      for (const ev of eventos) await evento(id, ev.tipo, ev.texto, q);
      res.json(ia);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao salvar' });
    }
  });

  app.delete('/api/roadmap-ia/:id', async (req, res) => {
    try {
      const q = await quemE(req);
      if (!q) return res.status(401).json({ error: 'Sem usuário' });
      const ia = (await pool.query(`SELECT criado_por FROM roadmap_ia WHERE id = $1`, [Number(req.params.id)])).rows[0];
      if (!ia) return res.status(404).json({ error: 'IA não encontrada' });
      if (!['superadmin', 'admin'].includes(q.papel) && ia.criado_por !== q.email) {
        return res.status(403).json({ error: 'Só quem criou ou um admin pode apagar' });
      }
      await pool.query(`DELETE FROM roadmap_ia WHERE id = $1`, [Number(req.params.id)]);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao apagar' });
    }
  });

  // Testes
  app.post('/api/roadmap-ia/:id/testes', async (req, res) => {
    try {
      const q = await quemE(req);
      if (!q) return res.status(401).json({ error: 'Sem usuário' });
      const id = Number(req.params.id);
      const b = req.body || {};
      const cenario = txt(b.cenario, 500);
      if (!cenario) return res.status(400).json({ error: 'Descreva o que foi testado' });
      if (!RESULTADOS.includes(b.resultado)) return res.status(400).json({ error: 'Escolha o resultado do teste' });
      const nota = b.nota === '' || b.nota == null ? null : Math.max(0, Math.min(10, Math.round(Number(b.nota))));
      const existe = (await pool.query(`SELECT 1 FROM roadmap_ia WHERE id = $1`, [id])).rowCount;
      if (!existe) return res.status(404).json({ error: 'IA não encontrada' });
      const t = (await pool.query(
        `INSERT INTO roadmap_ia_testes (ia_id, dia, cenario, resultado, nota, observacao, link, testado_por, testado_por_nome)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, to_char(dia, 'YYYY-MM-DD') AS dia, cenario, resultado, nota, observacao, link, testado_por, testado_por_nome, criado_em`,
        [id, dataOk(b.dia) ? b.dia : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()),
          cenario, b.resultado, Number.isFinite(nota) ? nota : null, txt(b.observacao), txt(b.link, 1000), q.email, q.nome])).rows[0];
      const rot = { aprovado: 'aprovado', parcial: 'parcial', reprovado: 'reprovado' }[b.resultado as string];
      await evento(id, 'teste', `Teste ${rot}: ${cenario}`, q);
      await pool.query(`UPDATE roadmap_ia SET atualizado_em = NOW(), atualizado_por = $2 WHERE id = $1`, [id, q.email]);
      res.json(t);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao registrar o teste' });
    }
  });

  app.delete('/api/roadmap-ia/testes/:tid', async (req, res) => {
    try {
      const q = await quemE(req);
      if (!q) return res.status(401).json({ error: 'Sem usuário' });
      const t = (await pool.query(`SELECT ia_id, cenario, testado_por FROM roadmap_ia_testes WHERE id = $1`, [Number(req.params.tid)])).rows[0];
      if (!t) return res.status(404).json({ error: 'Teste não encontrado' });
      if (!['superadmin', 'admin'].includes(q.papel) && t.testado_por !== q.email) {
        return res.status(403).json({ error: 'Só quem registrou ou um admin pode apagar o teste' });
      }
      await pool.query(`DELETE FROM roadmap_ia_testes WHERE id = $1`, [Number(req.params.tid)]);
      await evento(t.ia_id, 'teste', `Apagou o teste: ${t.cenario}`, q);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao apagar o teste' });
    }
  });

  // Anotação livre no histórico
  app.post('/api/roadmap-ia/:id/notas', async (req, res) => {
    try {
      const q = await quemE(req);
      if (!q) return res.status(401).json({ error: 'Sem usuário' });
      const texto = txt(req.body?.texto, 2000);
      if (!texto) return res.status(400).json({ error: 'Escreva a anotação' });
      const id = Number(req.params.id);
      const existe = (await pool.query(`SELECT 1 FROM roadmap_ia WHERE id = $1`, [id])).rowCount;
      if (!existe) return res.status(404).json({ error: 'IA não encontrada' });
      await evento(id, 'nota', texto, q);
      await pool.query(`UPDATE roadmap_ia SET atualizado_em = NOW(), atualizado_por = $2 WHERE id = $1`, [id, q.email]);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao anotar' });
    }
  });
}
