# GrapeHub — contexto do projeto

ERP interno da Grape Mídia: financeiro (DRE, contas a pagar/receber, extrato), CRM
comercial e financeiro, operacional (squads, playbook de ações, onboarding de cliente),
RH (colaboradores, 1:1, planos de carreira), portal do cliente e Central de Treinamentos.

Este arquivo é lido no começo de toda sessão. **Quem descobrir algo não óbvio aqui, registra
aqui** — é o que evita repetir contexto para a próxima sessão.

---

## Stack e como rodar

- React 18 + TypeScript + Vite no front; Express + Postgres (Neon) no back.
- `npm run dev` → `tsx watch server.ts`, porta **3000** (o Express serve o Vite em middleware;
  não existe servidor de front separado).
- `npm run lint` é só `tsc --noEmit`. **O projeto tem erros de tipo pré-existentes** em várias
  páginas (CrmComercial, ContasAReceber, Organograma…). Ao validar uma alteração, filtre a
  saída pelos arquivos que você tocou — não tente zerar o projeto inteiro.
- **Não existe `timeout` no macOS.** `timeout 300 npx tsc … | grep X` sai com 127 sem rodar
  nada, e o grep vazio parece "sem erros". O tsc completo leva ~2–4 min: rode direto, com o
  timeout da ferramenta, e grave a saída em arquivo antes de filtrar.
- Tailwind vem por **CDN** (`index.html`), com config inline. Não há build de CSS.

## Temas

Três estados no `<html>`: `light`, `dark`, `dark.darker`. Use os tokens do projeto
(`bg-dark-bg`, `bg-dark-card`, `text-dark-text`, `border-black/10 dark:border-white/10`),
nunca cores fixas. A preferência fica em `App.tsx` (`'system' | 'light' | 'darker'`).
Em 18/11/2026 foram trocadas 121 cores fixas do modo escuro em 31 arquivos (`dark:bg-slate-800/60`,
`dark:bg-slate-900`, `dark:bg-gray-900`, hex como `#1A1625`, `#1A1A1A`, `#1a1a2e`) por `bg-dark-card`,
`bg-dark-bg` e `white/[x]` — destoavam do roxo do tema (cartões azul-acinzentados em Atividades).
Fora da troca de propósito: formulários públicos e testes (DISC, Sabotadores), que não ficam no menu.

## Arquitetura

- **`server.ts` tem ~20 mil linhas** e concentra a maior parte das rotas. Código novo vai em
  `src/routes/*.ts` com um `setupXRoutes(app, pool)` chamado de `server.ts`.
- Páginas: `App.tsx` é um `switch (activePage)`. Página nova precisa de **três** passos:
  1. componente em `src/pages/`;
  2. `case '<id>'` no switch do `App.tsx`;
  3. entrada no catálogo de `src/components/PageManager.tsx`.
  O menu em si é montado pelo Jean na UI de admin — o passo 3 só faz a página aparecer na
  lista de páginas disponíveis.
- **Estrutura do menu** (Configurações › Gerenciar Páginas › Estrutura, `src/components/EstruturaMenu.tsx`,
  09/10/2026): árvore achatada com um só `SortableContext`; o deslocamento horizontal do arraste
  decide o nível. Encaixes: seção só na raiz, pasta (`menu_subsessions`) só em seção, subpasta
  (`menu_subsubsessions`) em seção ou pasta, página em qualquer um. Mover = `PUT` do item com o
  pai novo + `POST /api/menu/reorder` dos irmãos do mesmo tipo. **Excluir é em cascata no banco**
  (FK `ON DELETE CASCADE` em todas as tabelas `menu_*`): seção apagada leva pastas e páginas.
  **Pasta dentro de pasta** = converter em subpasta (`POST /api/menu/subsessions/:id/virar-subpasta`,
  `src/routes/menu-pasta-em-pasta.ts`): só pasta sem subpastas; numa transação, as páginas trocam
  de pai ANTES do DELETE da pasta (senão o CASCADE as levaria). Dashboard de squad e
  `ParceirosSquad` resolvem o squad pela pasta de 1º nível da página — converter uma pasta de
  gestor muda o squad que essas telas enxergam.
  **Ordem mista** (09/10/2026): dentro de cada seção/pasta, `order_index` é UMA sequência entre
  páginas, subpastas e pastas (`src/lib/menuOrdem.ts`, usado pela Sidebar, pelo menu flutuante e
  pela árvore; a API `/api/menu` passou a mandar `order_index`). Antes a Sidebar desenhava por
  tipo e não dava para pôr uma subpasta acima de uma página. A base foi renumerada mantendo a
  ordem da tela (backup `menu_*_backup_20261009_ordem`). Página criada entra com
  `MAX(order_index)+1` da tabela inteira, ou seja, no fim do container.
- **Uma página do menu ≠ um componente.** O menu vive na tabela `menu_pages` (montado pelo Jean
  na UI de admin) e cada linha aponta para um `template`. **Templates são reaproveitados**: hoje
  7 páginas usam `meeting-notes`, 4 usam `projects`, 4 `dashboard-head`, 3 `todo`/`todo-staff`/
  `senhas`, 2 `chamados-grapehub`. Os dados ficam isolados pelo `page_id` (= `activePage`), mas
  **título fixo dentro do componente aparece igual em todas as páginas que usam o template** —
  foi o bug de "Chamados CRM" exibindo a headline "Chamados Grapehub". Pegue o nome do menu com
  `findPageLabel(menu, activePage)` (em `App.tsx`) e passe como `pageLabel`.
- Autenticação: `authenticateToken` roda **antes do roteamento**. Logo, **401 não prova que a
  rota existe**. Para testar se uma rota subiu, 401 é sinal bom; 404 em HTML é sinal de que o
  servidor antigo ainda está no ar.
- O front usa `fetch` puro: `src/utils/authFetch.ts` sobrescreve `window.fetch` e injeta o
  Bearer do Firebase. Não monte header de Authorization à mão nas páginas.

## Banco — armadilhas reais (todas já custaram tempo)

- **`clients.id` é TEXT**, não INT. Tabela auxiliar com `client_id INT` faz a transação inteira
  dar rollback, e com `2>/dev/null` o erro some.
- **`users.uid` NÃO é o uid do Firebase** — é um slug do e-mail (`tiago_grapemidia_com`).
  A chave real para identificar alguém é o **e-mail** (`users.email`, único); é assim que o app
  resolve o usuário logado (`/api/users/profile/:email`). `collaborators.linked_user_id`
  aponta para `users.id` (um inteiro em texto), não para `uid`.
- **Data de competência difere por conta** em `fin_movements_asaas`: Asaas usa
  `transaction_date`; cartão (Sicredi, Asaas) usa `billing_month` — a fatura pertence ao mês em
  que é **paga**, não ao mês da compra. Toda query de DRE/relatório precisa das duas pernas.
- `product_catalog.name` tem UNIQUE: ao deduplicar, **apague os perdedores antes** de renomear
  o vencedor, senão colide.
- **Seed de boot não pode ser `ON CONFLICT DO NOTHING`.** `initializeDatabase()` roda a cada
  subida do servidor; um `INSERT ... ON CONFLICT (id) DO NOTHING` de dados que o usuário pode
  apagar pela UI ressuscita a linha no próximo restart — foi o caso da coluna "RECUPERADO" do
  quadro de Retenção (`retencao_columns`). Semeie com
  `INSERT ... SELECT ... WHERE NOT EXISTS (SELECT 1 FROM <tabela>)`, que só popula o estado
  inicial. Mesmo cuidado com listas fixas no front usadas como estado inicial: elas fazem o
  item apagado piscar na tela e parecer que voltou.
- **Dado de exemplo no front vira dado real no banco.** `ProjectsModule` usava um array
  `initialProjects` (Advocacia Silva, Clínica Sorriso, Tech Solutions… com responsáveis
  fictícios Lucas Lima, Ana Souza, Pedro Rocha, Mariana Costa) como fallback quando a API de
  projetos falhava — e os projetos-modelo acabaram gravados como clientes de verdade. O modal de
  novo parceiro ainda usava "Lucas Lima" como responsável padrão, sem oferecer o campo, e
  carimbou 7 clientes reais. Hoje: falha de carregamento mostra **lista vazia**, e o responsável
  padrão é o **dono da página** (`menu_pages.manager_id` → `page_manager_name` na API de
  projetos). Nunca use nome de pessoa inventado como fallback.
- `projects.responsible` é **texto livre**, não FK para `collaborators`. Quem sai da empresa
  continua como responsável até alguém reatribuir — confira contra `collaborators.status`.
- **`products` (produto do projeto) não grava Leads, Contratos, CPA nem Investimento do mês** —
  só `cac`. A aba KPIs do popup do produto perde esses números ao recarregar. O antigo botão
  "Dados do produto" recalculava o CAC a partir deles e gravava R$ 0,00 por cima (13 usos
  mai–out/2026; 3 CAC reais apagados: "Conta de banco bloqueada" R$ 140,83 em 06/10 e
  "Auxílio Doença RJ" da Diego Lopes, R$ 145,97 e R$ 116,29). O botão saiu em 06/10/2026; nome
  e ícone se editam no título. **Os 2 CAC atuais NÃO foram restaurados** (decisão do Jean).
  "Adicionar Métricas" (métricas semanais → CAC/CPA) e a aba KPIs também saíram em 06/10/2026:
  só 2 de 135 produtos tinham CAC (ambos da Dutra Medeiros, criados em 14/05) e o campo
  `kpis` era o texto de exemplo "CTR 0% | CPC R$ 0" nos 135. A coluna `products.cac` ficou.
- Antes de qualquer normalização em massa, crie tabela de backup (`<tabela>_backup_YYYYMMDD`)
  e confira o resultado antes de descartá-la.

- **Coluna apagada leva a métrica junto.** O histórico do CRM (`crm_comercial_history`) guarda
  o **id** da coluna, e as métricas juntam pelo **título** em `crm_comercial_columns`. Em
  ~24/09/2026 a "Reunião Marcada" foi apagada e recriada com outro id (junto com o kanban de
  Pré-vendas) — setembro passou a mostrar 10 reuniões marcadas em vez de 38. Hoje apagar coluna
  ou kanban grava o título antes em `crm_comercial_columns_legacy`; a antiga (`c7e4f656…`) foi
  reconstruída pelo caminho dos leads (origem `inferido`). Há outras 10 colunas apagadas no
  histórico sem título conhecido.
- **Ordem dos cards no kanban do CRM** (26/11/2026): `crm_comercial_leads.ordem` (criada nesse dia). Antes não existia —
  arrastar um card para cima/baixo só mudava a tela e o GET devolvia por `created_at DESC`. Hoje o fim do arraste manda a
  coluna de destino inteira para `POST /api/crm-comercial/ordem-cards` (`src/routes/crm-ordem-cards.ts`) e o GET ordena
  `(ordem IS NULL) DESC, ordem, created_at DESC`: lead novo (sem ordem) entra no topo.
- **Lead descartado como lixo não conta como lead** (26/11/2026, pedido do Jean). Motivo de perda com
  `crm_comercial_loss_reasons.conta_como_lead = FALSE` — hoje "Teste (concorrência)" (id 8) e "Número errado" (id 9) —
  tira o lead de toda contagem: Métricas (leads, por dia, funil e origem de Pré-vendas), Metas, dashboard do superadmin,
  gerentes de IA e o Marketing/Funil, que contam pelo `formulario`. O formulário não tem id do lead: liga ao CRM pelos 8
  últimos dígitos do telefone ou pelo e-mail. Regra única em `src/routes/leads-validos.ts` (`sqlLeadConta`,
  `sqlFormConta`) — contagem nova de lead tem de usar. Em novembro/26: formulário 86 → 78, CRM 80 → 69. Os motivos de
  perda continuam listando esses leads (são perdas registradas). Sem tela para marcar outro motivo ainda: é a coluna.
- **Lead que nasce numa coluna não gera movimentação.** O webhook do GrapeCRM cria o lead direto
  em "Reunião Marcada", sem registro de entrada. Contagem por coluna precisa tratar a coluna
  inicial (o `from_coluna` da 1ª movimentação, ou a atual) como entrada na data de criação —
  é o que faz `sqlReunioesMarcadas()` (`src/routes/crm-reunioes.ts`), usada pelo painel de
  Marketing, pelas Métricas e pelas Metas. Automação "mover etapa"/"marcar ganho" agora grava
  a movimentação.

- **`fin_receivables.payment_date` no cartão é o dia em que o dinheiro CAI, não o dia em
  que o cliente pagou** (~30 dias depois; medido em 06/10/2026: 63 de 64 cartões recebidos
  em 2026 com `payment_date` mais de 20 dias após o vencimento). E cobrança `CONFIRMED`
  (cartão pago, a cair) nem tem `payment_date`. A data do cliente é
  `COALESCE(client_payment_date, raw_json->>'clientPaymentDate', raw_json->>'confirmedDate',
  payment_date)` — `client_payment_date` está vazia em parte das linhas, o `raw_json` não.
  Para caixa (DFC, fluxo), `payment_date` é o certo; para "o cliente pagou em dia?", não.
  A aba Financeiro do cliente (`/api/fin-people/:id/movements`) já usa a do cliente.

## Armadilhas de front

- **Padrão de design (18/11/2026)** — auditoria e migração em `docs/auditoria-design-2026-11-18/`
  (`GUIA-MIGRACAO.md` é a regra; relatórios por área). Use SEMPRE: popup = `ui/Modal` (portal, z-[1000],
  Esc só no de cima via pilha, clique fora desligável com `fecharAoClicarFora`, `semCabecalho`/`semPadding`
  para miolo próprio); confirmação = `confirmDialog`/`promptDialog` (`lib/confirm`, Esc não vaza para o
  popup de baixo); abas = `ui/Abas` (sublinhado na página, `segmentado` em filtro — nunca fundo violeta
  cheio); título = `SplitHeadline` sem className (2xl) com `pageLabel` em template reaproveitado;
  carregamento = `CarregandoPagina`/`CarregandoBloco` (`LoadingSpinner.tsx`); vazio = `ui/EstadoVazio`;
  indicador = `CartaoKpi`; botões = `designSystem.button.principal|secundario`. Toast no canto de baixo
  (o de cima é do ActivityToastStack). 114 arquivos migrados; backup do front antes da migração em
  `../grapehub-backup-design-20261118/`.
  Cor de resultado: "Ok" é verde (#10b981) nos dashboards, mas em **Projetos** (`projectResults`) o
  "RESULTADO OK" fica **âmbar de propósito** (decisão do Jean, 18/11/2026) — separa Ok de Bom na lista diária.
  **Automações, Sequências e Leads redesenhados do zero** (18/11/2026; relatórios `automacoes.md`, `sequencias.md`,
  `leads.md` na mesma pasta; originais em `backup-menu-antes-materna/redesign-crm/`). Código novo em
  `src/components/{automacoes,sequencias,leads}/`. Achados: `leads-list` cruzava `responsavel_id` com e-mail (é o
  `users.id`) — corrigido; a ação de automação "Iniciar sequência" conta dias corridos e ignora `skip_weekends`
  (o botão do lead respeita); o botão "Sequência" do lead grava datas em UTC (depois das 21h adianta um dia).
  Os dois foram corrigidos no mesmo dia (automação pula fim de semana e usa o dia de São Paulo).
  **Página inicial e login refeitos (18/11/2026)**: o GrapeHub é só do time interno — `LandingPage.tsx` fala da
  operação (nada de financeiro, nada de cliente) e `LoginView.tsx` só tem "Entrar com Google". O login de cliente
  por e-mail/senha (`useClientSession`) saiu da tela; o código do portal continua no projeto, sem porta de entrada.
  Depois do login aparece a recepção `BoasVindas.tsx` (só quando o login acabou de acontecer nesta aba — marca em
  sessionStorage gravada pelo LoginView; desligável em Configurações). **Configurações** = `src/pages/Configuracoes.tsx`
  (perfil com foto/telefone/bio, tema, menu recolhido, recepção, "Meu acesso" com as páginas liberadas, sair;
  administração só para superadmin). `Placeholders.tsx` (Notificações falsa + Configurações antigas) foi apagado.

- **`dark:bg-dark-card` dava `position: relative` à força** (regra global no `index.html`, especificidade maior
  que `.absolute`/`.fixed`). Com a troca de cores de 18/11/2026, dropdowns que viraram `dark:bg-dark-card` caíram no
  fluxo no tema escuro — o menu de Resultado do popup de Projetos esticava os 4 cartões (19/11/2026; 38 elementos em 15
  arquivos tinham a combinação). Hoje a regra exclui `.absolute`, `.fixed` e `.sticky`.
- **`motion.div` anima valores de `style`.** Menu em portal posicionado via `style={{top,left}}`
  num `motion.div` entra deslizando da tela. Ponha `position/top/left/zIndex` numa `div` comum
  por fora e deixe só opacity/scale no `motion.div`.
- **Coluna DATE chega com um dia a menos em produção.** O pg converte DATE em meia-noite no fuso
  do servidor; a produção roda em UTC, então `2026-10-27` vira `"2026-10-27T00:00:00.000Z"` e
  `new Date(...)` no navegador (UTC−3) mostra 26/10. No dev (Mac em BRT) vem `T03:00Z` e o bug
  **não aparece** — testar local não pega. Relato da equipe em 16/10/2026 (1:1 e Desempenho:
  agendada e realizada um dia para trás). Use `dataDoBanco()` de `src/lib/dataBanco.ts` (pega
  AAAA-MM-DD e fixa meio-dia local) e `hojeLocal()` no lugar de `toISOString().split('T')[0]`,
  que depois das 21h devolve amanhã. Outras telas com DATE podem ter o mesmo defeito.
- **Coluna `timestamp` (sem fuso) está em UTC** — `NOW()` no Neon (fuso GMT). O pg a lia no fuso do
  processo: produção (UTC) certa, Mac (BRT) 3 h adiantado na tela ("mandei 13:19, aparece 16:19",
  17/11/2026). Hoje `server.ts` fixa `pg.types.setTypeParser(1114, …+'Z')`. Em SQL, converter com
  `(col AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo'`.
- **Regex dentro de template literal de SQL**: `'^\d{4}'` vira `'^d{4}'` no Postgres e casa com
  zero linhas, silenciosamente. Use classes explícitas: `'^[0-9]{4}'`.
- Comentário JSX dentro de `{cond && (` quebra o build (TS1005) — ponha acima da condicional.
- Drag and drop: o padrão do projeto é **`@dnd-kit`** (core/sortable/utilities).
- **Gráficos de dashboard** (13/11/2026): `src/components/graficos.tsx` + `graficos.css` — porte do
  `graficos.tsx` do GrapeCRM ("painel de teste": barras com o pico cheio, anel fino, lista com
  trilho, linha com degradê, `CartaoKpi`, `Cartao`). Cor = `--accent-color` (tripla RGB do
  `index.html`), não `--primary`; números na fonte **Azeret Mono** (classe `.numero`, carregada no
  `index.html`). Primeiro uso: Dashboard Operacional (Visão Geral, Ações e Nichos, Erros de Token).
  As abas Risco de Churn e Churn vêm do `OperacionalConsolidado.tsx` e ainda estão no visual antigo.
  Séries no tempo com eixo e várias linhas = `LinhasNoTempo` (curva monotônica). A "Evolução da
  carteira" (Bom+Ok / Ruim / Outros, 90 dias) é o gráfico que o Jean considera essencial na Visão Geral — não tirar.
  Aba Ações e Nichos (`OperacionalAcoesTab.tsx`): explorador — lista de nichos mínima à esquerda (nome, nº de
  produtos, % positivo em texto colorido; o Jean pediu sem barras) e, à direita, resumo do nicho + ações em blocos;
  clicar num bloco abre "Quem roda". Troca de head anima (CountUp do valor atual, `d`/altura/largura em transição).
  **Métricas do Comercial › Vendas** (18/11/2026, `CrmMetricas.tsx`) também usa o módulo: Receita, Vendas, Ticket
  médio e Perdas em `CartaoKpi`, Origem das vendas, Motivos de perda (`Anel`) e a lista em `Cartao`. Os dois
  gráficos do ano (Fechamentos e Valores por mês, recharts barra + linha) **ficam como estão** — o Jean gosta
  deles; só a moldura virou `Cartao`. Pré vendas, Marketing (`MarketingDashboard`, embutido) e Funil
  (`FunilCompleto`; o desenho do funil em si, `FunilVisual`, ficou igual) passaram para o mesmo módulo no mesmo dia.
- **Cartões que ampliam no clique** (26/11/2026, Dashboard Comercial): `<AmpliarCartoes>` (em `graficos.tsx`) envolve
  `CrmMetricas`; dentro dele todo `Cartao`/`CartaoKpi` abre o mesmo conteúdo num `Modal` grande ao clicar (os gráficos
  são h-full e crescem sozinhos). Clique em botão, link, `tr` ou item clicável de gráfico (`data-sem-ampliar`) não abre.
  Evento de dentro do portal sobe pelo React até o cartão — o handler ignora alvo fora do DOM do cartão.
- **Aba Pré vendas saiu das Métricas** (26/11/2026, decisão do Jean: "não está fazendo sentido"). O código continua em
  `CrmMetricas.tsx`, sem a entrada em `TABS`. Comparecimento, No-show, Motivos de perda e Origem dos leads foram para a aba
  **Marketing**, por `GET /api/marketing-extras` (`src/routes/marketing-extras.ts`), que vale para todos os kanbans: na aba
  antiga, perdas e origem procuravam o kanban "Pré-vendas" pelo nome — apagado em ~24/09 — e mostravam "sem dados".
  Comparação com o período anterior de mesmo tamanho. Em 19–26/11: 5 marcadas, 0 realizadas, 4 no-show; 39 perdas
  (Tentativas esgotadas 29); origem 28 Meta ads + 1 Indicação.
- **Motivos de perda divididos pela reunião** (26/11/2026, Jean): aba **Vendas** = lead perdido que JÁ passou por
  "Reunião Marcada" (entrou, saiu, nasceu nela ou está nela — `sqlPassouReuniao()` em `crm-reunioes.ts`, todos os kanbans,
  inclui coluna apagada via `_legacy`); aba **Marketing** (`/api/marketing-extras`) = perdido ANTES dela. Como o lead do
  formulário que agenda nasce direto em Reunião Marcada, a maioria das perdas cai em Vendas: novembro/26 = 56 Vendas
  (Tentativas esgotadas 41) × 18 Marketing (Tentativas esgotadas 11, Sem budget 5).
- **Funil do Comercial** (26/11/2026, aba Funil das Métricas, `FunilCompleto.tsx`): só 5 etapas — cliques, leads
  qualificados (faturamento > R$ 10 mil), reuniões marcadas, realizadas, contratos — no desenho do "Billing flow" que o Jean
  mandou (faixas em camadas afinando para a direita, pílula com o número, taxa em cima da divisória). Espessura em escala
  **log** (3.799 cliques → 1 contrato some numa escala linear). `FunilVisual` segue só no Planejador. Cada taxa tem **meta**
  editável no clique (`funil_metas`, `src/routes/funil-metas.ts`; edita superadmin/admin/gerente-comercial/diretor-*;
  sem meta salva usa a do Planejador para comparecimento e fechamento) e cor: verde ≥ meta, amarelo ≥ 70% da meta,
  vermelho abaixo — sempre com ícone e texto ("atingida/perto/longe"), nunca só a cor.
- **Menu no estilo do MaternaHub** (18/11/2026, em teste — o Jean pode desistir): painel de vidro
  flutuante (`gh-vidro`, 14px de margem, 264/76 px), pílula do ativo que desliza entre páginas
  (`motion` `layoutId="gh-pilula"`, também na seção do modo recolhido) e brilhos roxos atrás
  (`gh-fundo` no `App.tsx`). O `<main>` é `relative` **sem z-index**: com `z-[1]` ele virava um contexto de
  empilhamento e todo popup aberto dentro da página (fixed, z-[100]…) ficava preso abaixo do menu (z-50) —
  o menu aparecia por cima do modal (18/11/2026). Sendo posicionado e vindo depois no DOM, já pinta acima dos brilhos.
  **Desempenho**: nada de `filter: blur` nos brilhos nem `backdrop-filter` no menu, e a margem do `<main>` não
  anima — os três juntos derrubavam o FPS ao abrir/recolher (o blur era refeito a cada quadro e a página inteira
  re-layoutava). Visualmente não mudam nada: atrás do menu só há degradê liso. A página desliza junto com o menu por
  FLIP (`useLayoutEffect` no `App.tsx`: margem muda de uma vez, `translateX(delta)` → 0 em 0,3 s e o transform é
  removido no fim — transform deixado no `<main>` prenderia os popups `fixed` à página). CSS em
  `src/components/sidebar-vidro.css`. **Backup do menu anterior** em `backup-menu-antes-materna/`
  (`LEIA.md` diz como voltar). O original é `../MaternaHub/client/src/components/layout/Sidebar.tsx`.
- **Etiqueta em linha de lista de tarefas** (aprovada pelo Jean em 06/10/2026): pílula com
  bolinha da cor, texto normal, sem borda, vazio = traço que vira "+ Adicionar" no hover.
  Use `PilulaTag` (só mostrar) ou `<OptionPicker variant="tag">` (escolher), ambos em
  `src/components/ui/OptionPicker.tsx`. O `compact` antigo continua para o resto do app.
  O Visual Hub tem pickers próprios com o mesmo desenho.
- **Recarregar depois de editar uma linha não pode ligar o `loading`.** Nas tabelas que trocam
  o conteúdo por spinner, isso desmonta as linhas, refaz a animação de entrada e joga a rolagem
  para o topo — em Contas a Pagar, categorizar a fatura linha a linha virava "refresh" a cada
  clique. Atualize a linha com o que o PATCH devolveu e refaça o fetch com `{ silencioso: true }`
  (`fetchSicredi`, `fetchEntries`). `loading` só para troca de mês/conta e upload.

## Git — o `git` do shell está quebrado para rede

O shell tem `git` **aliasado para o do GitHub Desktop**, e o `--exec-path` dele resolve para
`//libexec/git-core` (caminho inválido). Operação local funciona; qualquer coisa de rede falha
com `git: 'remote-https' is not a git command`. Para push/fetch/clone use
**`/usr/bin/git`** ou `/opt/homebrew/bin/git`, que têm o helper.

## Proposta comercial — os preços são imagem, não código

- `PropostaDocument.tsx` monta 15 PNGs via `import.meta.glob('../assets/proposta/*.png')`.
  O único texto dinâmico é o nome do cliente na capa. **Preço não existe em código** — está
  nos pixels do `15.png`.
- **Há duas cópias do mesmo slide**, em repositórios diferentes. Mudou uma, mude a outra:
  `grapehub/src/assets/proposta/15.png` e
  `gerador-de-proposta-grape-mídia/proposta/public/imagens/15.png`.
- **Não troque "1.200" e "1.800" nos outros slides.** No slide 13, R$ 1.200 é a verba de
  tráfego recomendada (R$ 40 × 30 dias); no slide 14, R$ 1.800 é o que as *outras* agências
  cobram por tráfego, numa conta que fecha em R$ 4.650. São outra coisa.
- Caminho durável quando a tabela mudar: editar no Canva e substituir o PNG inteiro, em vez de
  cirurgia no pixel. Não há arquivo de design no repositório.
- No repositório do gerador, cuidado: **`node_modules` está versionado** (~9 mil arquivos) e o
  **`.env` não está no `.gitignore`**. Nunca use `git add .` lá — stage arquivo por arquivo.

## Deploy (produção, Hostinger)

Não há CI. O processo é manual e tem uma pegadinha:

1. `npm run build` gera `dist/` (front via Vite + `dist/server.js` via esbuild).
2. O `.gitignore` lista `dist`, **mas 43 arquivos de `dist` continuam rastreados** por terem
   sido commitados antes. Enquanto isso não for corrigido (`git rm -r --cached dist`), o
   `.gitignore` não tem efeito sobre eles.
3. A produção **builda o próprio front**, mas `dist/server.js` precisa ser substituído à mão.
4. **Trocar o arquivo não basta: é preciso reiniciar o processo.** O Node mantém o código em
   memória, então o servidor antigo continua respondendo.
   Sonda rápida: `GET /api/public/<qualquer-coisa>` devolve **HTML** no servidor antigo e
   **JSON 404** no novo.
   **`pkill -f dist/server.js` NÃO reinicia** (09/10/2026, deploy 4.2.4): o arquivo novo estava
   no lugar (`grep -c clientes-mapa` = 3) e a rota nova seguia 404. O painel da Hostinger não tem
   botão "Restart" — o que reinicia é **Reimplantar** (Sites › hub.grapemidia.com.br › Painel de
   controle). Caminho: `cp hbuilds/last-source/dist/server.js nodejs/dist/server.js` →
   Reimplantar → conferir o grep de novo (se o Reimplantar sobrescrever com versão velha, recopiar).
   Ao refazer o backup (`server.js.bak-<versão>`), confira antes que o arquivo ainda é a versão
   antiga — repetir o `cp` depois da troca grava a nova por cima do backup.

## Integrações

- **Asaas** (`asaasFetch` → `https://api.asaas.com/v3`, header `access_token`). Só existe v3.
  Há um endpoint **não documentado** `/asaasCards` que devolve limite/disponível/dia de
  vencimento do cartão. **Não existe** endpoint de fatura/lançamentos do cartão — foi testado
  com ~30 variações de path, todas 404. Por isso a fatura entra por PDF (ver abaixo).
- **Firebase**: Auth (login dos colaboradores), Storage (uploads) e Admin SDK no servidor.
  Regras de Storage em `storage.rules` — **caminho novo exige regra nova**, senão o upload
  falha com permission-denied. Publicar com `npx firebase deploy --only storage`.
- **UAZAPI** para WhatsApp e **n8n** (webhook) para e-mail, no disparo de cobranças.
  O canal sai de `clients.billing_method`, que é texto livre — já foi normalizado para três
  valores canônicos. O seletor da UI grava **"E-mail"** com hífen; comparações precisam
  normalizar (upper + remover espaço/hífen) antes de decidir o canal.
  **Pausar a régua** (Contas a Receber › Régua de Cobrança) = `fin_dispatch_config.dispatch_enabled`,
  a mesma chave do "disparo automático" das Configurações: desligada, o lote diário
  (`runDailyBatchIfNeeded`, `src/routes/dispatch.ts`) não roda; "Disparar Fila" e envio manual
  continuam. O `PUT /api/finance/dispatch/config` grava `dispatch_time`/`interval`/`n8n_webhook_url`
  sem COALESCE — mande os valores atuais junto, senão apaga.
- **Meta da própria Grape (funil de aquisição)** — conta Captação [ATIVA] `690496082457749`,
  pixel `1865105590542909`. A conta NÃO está em `project_tokens` (lá só há contas de
  cliente); a rota `/api/marketing-funil-meta` (`src/routes/funil-meta.ts`) lê
  `META_GRAPE_ACCESS_TOKEN`. Pageview da LP = `landing_page_view` do **Insights** (não o
  PageView do dataset: conta orgânico e tem 516 eventos de `localhost` de teste). Clique no
  agendar = evento `ClicouAgendar`, que só vira número por campanha depois de existir uma
  **conversão personalizada** para ele. A conversão "Reunião marcada" (777593924849494) está
  morta desde 26/08/2025 (regra no Calendly; hoje é cal.com) — reunião vem do CRM.
- **Anthropic SDK** já instalado e em uso no servidor (`ANTHROPIC_API_KEY` no `.env`).
- **Gerentes de IA** (18/11/2026, substituem o Fred): página template `gerentes` (`src/pages/Gerentes.tsx`),
  servidor `src/routes/gerentes.ts`. Gerentes (CEO = id `assistente`, Financeiro, Comercial, Marketing, Operacional — sem "Gerente" no nome, decisão do Jean 18/11), modelo
  `claude-opus-5-5` com loop de ferramentas **só de leitura** (caixa, previsão, inadimplentes, contas a pagar,
  meses fechados, funil, leads parados, tarefas, fechamentos, carteira, evolução, retenção). A única escrita é
  `propor_decisao` → fila `ia_para_decidir` (aba "Para decidir"; aprovar/descartar é gente). Conversas por pessoa em
  `ia_gerentes_conversas/_mensagens` (só texto; thinking não é guardado). Relatório das 7h (São Paulo) em
  `ia_gerentes_relatorios`: a vaga do dia é reservada com INSERT … ON CONFLICT antes de chamar a IA, então dev e
  produção (mesmo banco) não geram em dobro; vaga presa em `gerando` há 15 min é retomada. `GERENTES_ROTINA=off`
  desliga. Permissão só no servidor: assistente e financeiro = superadmin; comercial = superadmin/admin/
  gerente-comercial/diretor-*; operacional = superadmin/admin/diretor-operacional/gerente-operacional.
  Custo medido em 18/11: pergunta ≈ US$ 0,04 (18 s); relatório ≈ US$ 0,10 (4 por dia).
  **O modelo às vezes escreve `<invoke name=…>` no texto em vez de chamar a ferramenta** (aconteceu no 1º relatório
  do operacional: as decisões não entraram na fila). O loop detecta, pede uma vez para chamar de verdade e limpa as
  tags do texto. Os botões do Fred saíram do Dashboard Financeiro e do CRM Comercial (backup em
  `backup-menu-antes-materna/fred/`); a rota `/api/ai/chat` e `components/AIChat` ficaram sem uso.
  **Gerente de marketing** (mesmo dia): aquisição da própria Grape — `anuncios_grape` lê a conta Captação na Meta
  (`META_GRAPE_ACCESS_TOKEN`) por campanha ou por anúncio e casa com os leads do CRM pela UTM **sem emoji** (a Meta
  troca o prefixo: "✖️ [CBO] ESCALA" na Meta = "🟣 [CBO] ESCALA" na UTM); o mesmo criativo em duas campanhas é somado
  antes de casar, senão os leads do CRM contam em dobro. Papéis: superadmin/admin/gerente-marketing/diretor-*.
  **Gráficos**: o gerente escreve um bloco ` ```grafico ` com JSON (`tipo` linha|area|barras|barras_empilhadas|pizza,
  `x`, `series`, `unidade`, `referencia`) e a página desenha com recharts (`GraficoIA` em `Gerentes.tsx`).
  **`<aside>` ganha fundo no tema escuro** (regra `html.darker aside` no `index.html`, feita para o menu antigo):
  coluna de página não pode ser `<aside>`, vira um retângulo escuro.
  **Memória** (mesmo dia): `ia_gerentes_memoria` (soft delete por `ativo`). O gerente anota sozinho com a ferramenta
  `lembrar` quando a pessoa conta algo que deve valer depois; `esquecer` desativa; `buscar_conversas` procura em todas
  as conversas da pessoa. As anotações entram no 2º bloco do system (depois do `cache_control`, para não quebrar o
  cache) — o assistente vê as de todos. Descartar com motivo na fila também vira anotação. O relatório do dia recebe o
  relatório anterior para dizer o que mudou. Aba Memória na página para ver, escrever e apagar.
  **Operacional ganhou `investimento_por_head` e `churns`** (19/11/2026 — não sabia responder "quanto cada head tem sob
  gestão" nem "quais os churns"). Investimento = mesma conta do card do Dashboard (campo `projects.investment` da página do
  head; vazio → soma de `products.budget`), head = `menu_pages.manager_id` da página. Churn = tabela `churn` (`gestor` é
  o nome COMPLETO, "Erick Guimarães Fernandes"; `LTV` = dias de casa; abr–jul/2026 têm saídas sem gestor). Em 19/11:
  R$ 152.730/mês sob gestão (Neri 46.500, Vitor 42.430, José 32.300, Erick 31.500); 52 churns em 6 meses, 17 evitáveis.
  **Acesso livre ao banco por área** (19/11/2026, pedido do Jean: "cada gerente acessa tudo o que cuida; o CEO, tudo"):
  `ver_tabelas` + `consultar_banco` (SQL só leitura). Trava: só SELECT/WITH, `BEGIN READ ONLY` + timeout 20 s, e as
  tabelas tocadas saem do `EXPLAIN (VERBOSE, FORMAT JSON)` — não do texto — conferidas contra `ACESSO[área]` em
  `gerentes.ts`. Proibido para todos (CEO incluído): senhas/tokens (`passwords`, `project_tokens`, `app_secrets`,
  `client_users`, configs com webhook/token, `zapsign_documentos`), backups, `pg_catalog`, `information_schema`,
  `neon_auth` e qualquer função `pg_*`. `collaborators` (remuneração) só CEO e Financeiro. Tabela nova não entra
  sozinha na área — adicione em `ACESSO` (o CEO já vê). `DICIONARIO` explica as tabelas principais. Custo: pergunta que
  vai ao banco ≈ 43 mil tokens de entrada e 40 s (contra ~6 mil e 18 s sem banco). `MAX_VOLTAS` subiu para 14.
  **Aprovar ("Vou fazer") vira tarefa da própria página** (coluna direita: Decidir | Em andamento | Feitos), com
  responsável (`users.email`) e prazo (padrão: urgente +2 dias, semana +7, quando der +14). Status de
  `ia_para_decidir`: pendente → aprovado (= em andamento) → feito; descartado à parte. Nada é executado no sistema; os
  gerentes acompanham as em andamento no relatório das 7h (atrasadas e se o número melhorou). Não vai para Atividades
  do Comercial — decisão do Jean (18/11).

## Decisões em vigor

- **Fatura de cartão em PDF** (`src/routes/fatura-pdf.ts`): a fatura do cartão Asaas só sai em
  PDF, então o PDF vai para o Claude com saída estruturada e volta como lançamentos
  normalizados. Daí em diante usa o **mesmo** pipeline do CSV/OFX da Sicredi — impressão
  digital estável, prune do mês, categorização, DRE. OFX e CSV continuam em parser
  determinístico; **só PDF passa por IA**.
  **Aba errada apaga dado**: a importação faz *prune* — remove do mês/conta tudo que
  não está no arquivo novo (`DELETE … WHERE account=$3 AND billing_month=$1 AND
  asaas_id <> ALL(...)`). Em 25/09/2026 a fatura do Asaas foi importada na aba
  Sicredi; a próxima fatura real do Sicredi do mês teria apagado os 11 itens em
  silêncio. Hoje a extração devolve `emissor` (asaas/sicredi/outro) e o servidor
  **recusa** o PDF antes de gravar quando o emissor não bate com a aba ('outro' não
  bloqueia). Para mover lançamentos de cartão entre contas, troque `account` **e** o
  prefixo do `asaas_id` (`${account}_${fitid}`); o `fitid` do PDF é
  md5(data+descrição+valor+cartão) e **não** inclui a conta, então o resultado fica
  idêntico a uma importação feita na aba certa.
- **Fatura: conferência e importação reversível** (`src/routes/fatura-versoes.ts`, 26/09/2026).
  (1) PDF: a soma dos itens lidos tem de bater com o total impresso (tolerância R$ 0,05);
  divergiu → 409, nada gravado, e a tela pergunta "importar mesmo assim" — o reenvio usa a
  extração em cache por 30 min (não paga outra leitura). (2) Toda importação de cartão
  (PDF, CSV, OFX) grava antes uma FOTO em `fin_card_imports` (linhas do mês + linhas do
  arquivo em qualquer mês + data de pagamento). Só a mais recente de cada cartão/mês pode
  ser desfeita. Restauração é **upsert pelo id**, nunca delete+insert: 50 linhas de
  `fin_recurring_bill_entries` apontam para lançamentos (FK sem cascade). Testado em
  transação com rollback: o mês volta idêntico (hash de todas as colunas igual).

- **Contas de cartão** são um conjunto (`CARD_ACCOUNTS` em `src/routes/bills.ts`):
  `sicredi` e `asaas_cartao`. Ao mexer em query de DRE, categorização ou fatura, trate o
  conjunto, não a string `'sicredi'`.
- **Critérios de avaliação (Desempenho)**: os critérios são dinâmicos por cargo, em
  `performance_criteria`. Cada ciclo avaliado grava um **snapshot** em
  `collaborator_performance_cycles.notas` (JSONB) com label/ícone/cor congelados. Toda a aba
  Desempenho — cards, gráfico e histórico — é montada no front a partir desse snapshot, não do
  `/resumo`. Por isso `GET /api/colaboradores/:id/desempenho` **re-resolve** label, descrição,
  ícone e cor pelo `criterio_id` na tabela atual: renomear um critério passa a refletir em todo
  o histórico. A **nota nunca é tocada**, e o snapshot segue como fallback para critério
  apagado ou avaliação legada (`criterio_id` negativo, colunas `nota_*`).
  **Cuidado com médias vindas das colunas legadas**: `nota_campanhas/grapehub/reunioes/tmr`
  estão NULAS em todo ciclo novo, então qualquer `SUM(...)/4` sobre elas devolve vazio. Quem
  ainda faz isso: `GET /api/colaboradores/:id/desempenho/resumo` (já sem consumidor no front) e
  as médias de liderados em Minha Equipe e no motor de alertas (`server.ts`, buscar
  `nota_tmr`). Calcule a partir de `notas` (JSONB).

- **Som ambiente do Estúdio** (`src/routes/estudio-mix.ts`): a MiniMax **não gera
  ambiência**. O `/v1/t2a_v2` só tem `voice_modify.sound_effects`
  (`spacious_echo`, `auditorium_echo`, `lofi_telephone`, `robotic`), que é efeito
  aplicado **na voz** e sem controle de volume — nada de trânsito, pássaro ou
  gente ao fundo. A cama de som é arquivo do catálogo (`estudio.ambiences`,
  subido pelo superadmin em `estudio/ambiencias/`) e a mixagem é nossa, por
  ffmpeg. Duas regras que custaram medição:
  1. **`normalize=0` no `amix` é obrigatório** — sem ele o filtro divide o ganho
     pelo número de entradas e a voz sai pela metade. Medido: voz limpa
     −21,5 dB → mixada −21,7 dB (pico sobe de −18,9 para −14,2 dB a 0,25).
  2. **A ambiência entra DEPOIS do HeyGen**, sobre o mp4 pronto (`-c:v copy`,
     ~30 ms). O HeyGen tira o lip sync do áudio que recebe, então ele recebe a
     **voz limpa**; o `mix_url` do `audio_job` é só o que a pessoa ouve e baixa.
     Mixar antes obrigaria a re-renderizar — e gastar crédito — a cada ajuste de
     volume.
  O binário é resolvido por `FFMPEG_PATH` → `node_modules/ffmpeg-static/ffmpeg`
  → PATH. **Não use `require('ffmpeg-static')`**: o servidor é empacotado pelo
  esbuild e o require some conforme o formato de saída.

- **Crédito saiu do Estúdio; o que conta é dinheiro.** O `plan_credit: 85` do
  HeyGen não tem relação com a cobrança da API, que sai de uma **carteira em
  dólar** por minuto de render. Cada vídeo grava `video_jobs.custo_usd`
  **congelado na criação** (duração do áudio × preço do minuto da engine): preço
  e câmbio mudam, e um relatório que se recalcula sozinho reescreveria o
  passado. `GET /api/estudio/gastos?de=&ate=` devolve o gasto do período em US$
  e R$, a quebra por pessoa e a `pct` do teto — **`pct` só vem quando o período
  é um mês inteiro**, porque o teto é mensal e comparar 10 dias com ele mentiria.
  Preço/minuto por engine, câmbio e teto ficam em `estudio.settings`
  (Configurações › Gastos). Medição que ancora tudo: **US$ 2,33/min no Avatar
  IV** — um vídeo de 30 s custou US$ 1,17 na carteira, e o cálculo do backfill
  devolveu US$ 1,1687 para esse mesmo vídeo. **III e V nunca foram medidos** e
  herdaram o número do IV. A cota por head virou `modo='valor'` (reais) —
  ninguém tinha limite em crédito configurado, todos em zero.
  **Editor de locução** (`EditorRoteiro` em `Estudio.tsx`): textarea transparente por cima de
  uma camada que desenha as pausas `<#x#>` em pílula. As duas camadas têm de quebrar linha no
  MESMO ponto — a pílula com `px-1`/negrito e a barra de rolagem só no textarea faziam a pausa
  entrar no meio da palavra ("situaç<#0.25#>es", chamado de 21/10/2026). Hoje: pílula sem
  padding (respiro via box-shadow), textarea cresce com o texto e quem rola é a caixa de fora.
  Pausa é bloco: cursor dentro dela seleciona a marcação inteira. Inserir e apagar vão pelo
  caminho nativo (`execCommand('insertText')` / estender a seleção e deixar o Backspace agir) —
  `onChange` com texto montado à mão jogava o cursor para o fim.
  **Quem configura** (21/10/2026): o catálogo — avatares, vozes (incl. clonar e prévia), sons
  ambiente, tipos de copy — é do superadmin **e** do `diretor-operacional` (Adriano)
  (`gereCatalogo` em `estudio.ts`). A aba **Gastos** (teto, câmbio, preço/minuto, cotas) só
  aparece para o superadmin, e o `PUT /api/estudio/config` **ignora** esses campos de quem não é.
  **Os dois tetos barram de verdade**, conferidos em `POST /api/estudio/videos`
  ANTES de subir o asset: o da conta (`teto_mensal_brl`) vale para todo mundo,
  superadmin incluído, e o de cada head vale por cima. A checagem soma o custo
  do vídeo que está para ser gerado, porque o HeyGen **cobra no envio** — barrar
  depois seria barrar com o dinheiro já gasto.

- **Quem decide que o vídeo do Estúdio ficou pronto é o polling, não o webhook.**
  Sem `PUBLIC_BASE_URL` o `callback_url` do HeyGen não tem para onde chegar, e
  mesmo com ele o aviso pode se perder. A varredura roda a cada **20 s** e a
  lista (`GET /api/estudio/videos`) cutuca os pendentes sem esperar o resultado —
  `concluirVideo` baixa o mp4, mixa a ambiência e sobe para o Storage, e segurar
  a resposta HTTP nisso travaria a tela por dezenas de segundos. Havia uma
  **carência de 3 minutos** antes da primeira consulta somada a um intervalo de
  2 min: os quatro primeiros vídeos gerados levaram 233, 267, 270 e 281 s entre
  criação e conclusão — regularidade que era a nossa espera, não o tempo de
  render (um vídeo de 8 s fica pronto no HeyGen em menos de um minuto). Ao mexer
  aqui, mantenha as duas travas: `conferindo` (um job por vez) e a janela mínima
  de 8 s por job, senão varredura e tela concluem o mesmo vídeo em paralelo.

- **Contrato assinado pelo ZapSign** (`src/routes/zapsign.ts`, `ContratoTab.tsx`):
  o PDF é montado **no navegador** (`contratoPdfBase64` em `ContratoDocument.tsx`)
  e vai em base64 para o servidor, que chama `POST api.zapsign.com.br/api/v1/docs/`
  com `Authorization: Bearer $ZAPSIGN_API_TOKEN`. O token nunca vai ao front.
  Decisões tomadas em 23/09/2026, com a base na mão (375 leads: 374 com
  telefone, 313 com e-mail):
  - **Dois signatários, em ordem** (`signature_order_active`): cliente primeiro,
    Grape depois — o link da Grape só vale após o cliente assinar. A Grape sai
    de `ZAPSIGN_SIGNER_EMAIL`/`_NAME`; sem essas variáveis, volta a UM
    signatário e nada quebra. **`ZAPSIGN_USER_TOKEN` é outra coisa**: só com ele
    a Grape assina SOZINHA, via `POST /sign/`, e isso exige o **add-on de
    assinatura em lote** no plano — quando não está contratado, a opção
    "assinar via API" nem aparece no perfil do usuário no ZapSign. O código da
    assinatura automática está pronto e inerte até a variável ser preenchida.
  - **Nada de disparo automático** (`send_automatic_whatsapp/email: false`,
    `disable_signer_emails: true`): a tela devolve o `sign_url` e o closer manda
    no WhatsApp junto da mensagem dele.
  - `auth_mode: 'assinaturaTela-tokenWhatsapp'` — assina na tela E confirma com
    código no WhatsApp. Por isso `phone_country`/`phone_number` são
    **obrigatórios**, e o telefone é normalizado no servidor (tira o 55 e o zero
    de operadora; aceita 10 ou 11 dígitos).
  - O `base64_pdf` vai **sem** o prefixo `data:application/pdf;base64,` — a API
    recusa se ele vier junto.
  - `blank_email: true` no cliente: sem isso o ZapSign **exige e-mail** na tela
    de identidade, o que travaria os 62 de 375 leads sem e-mail. `lock_phone`
    impede o signatário de trocar o número para onde vai o código.
  - **Posicionar a assinatura**: o PDF é rasterizado (páginas viram imagem), então
    texto-âncora (`<<signer1>>`) não funciona — é `POST /docs/{token}/place-signatures/`
    com coordenadas **relativas** (0–100, a partir do canto inferior esquerdo,
    página começando em 0). As duas rubricas vão na MESMA chamada: o endpoint
    substitui o conjunto inteiro. Não é retroativo — só vale para quem assinar
    depois. O front mede a **linha** de assinatura (`[data-assinatura-cliente]`
    / `[data-assinatura-grape]`) e converte para %, o que dispensa DPI.
    **Armadilha que custou um contrato assinado errado**: `ContratoDocument`
    renderiza tudo DUAS vezes — há um container de medição fora da tela para
    calcular a paginação. `querySelector` pegava a cópia escondida, que não
    pertence a página nenhuma, a medição virava `null` em silêncio e nenhuma
    coordenada era enviada. Filtre sempre pelas que estão dentro de
    `[data-contrato-page]`.
  Status: enquanto não houver webhook, quem descobre que o cliente assinou é o
  botão "Atualizar status", que consulta `GET /docs/{token}/`. O `signed_file` e
  os links de arquivo do ZapSign **expiram em 60 min** — reconsulte, não guarde.
  O formulário do ZapSign que o cliente preenchia (CLIENTE/TIPO/CNPJ/VALOR/data)
  deixa de ser necessário: quem preenche é o closer, no CRM.

- **Extrato: `grapehub_category` mente, `raw_grapehub_category` não.** A API do
  extrato (`server.ts`, `TRANSACTION_LABELS`) preenche `grapehub_category` com um
  rótulo derivado do **tipo da transação no Asaas** quando o lançamento não tem
  categoria: `TRANSFER` → "Transferência", e o que não está no mapa sai cru
  (`INVOICE_FEE`). Na tela parecia classificado; no banco estava sem categoria e
  **fora do DRE**. Medido em setembro/2026: 38 lançamentos, R$ 5.721,34 (11 Pix a
  terceiros como "Transferência", R$ 1.813,88). Para saber se há categoria de
  verdade, use `raw_grapehub_category`/`custom_category` — é o que a pílula e a
  aba **Conciliar** do Extrato usam. O `ASAAS_CARD_BILL_PAYMENT` (pagamento da
  fatura do cartão) também cai lá, e é correto ficar fora do DRE como despesa: os
  gastos já entram pela fatura, contar o pagamento duplicaria.
  **Conciliação manual** (`src/components/ModalConciliacao.tsx`): grava descrição
  e categoria numa só chamada (`PATCH /api/financeiro/extrato/:id`) com
  `custom_category_id` e `edited_by` = e-mail da pessoa. É o que a protege dos
  motores automáticos: o de `bills.ts` só reprocessa `custom_category_id IS NULL`
  ou `edited_by IN ('regra-auto','motor-auto')`, e o `autoApplyReconciliationRules`
  só toca `custom_category IS NULL`. **Exceção**: o botão manual de aplicar regras
  (`POST /api/fin-reconciliation-rules/apply`) casa pela descrição **sem guarda
  nenhuma** e sobrescreve o que a pessoa conciliou — uma regra larga demais
  apaga conciliação manual.
  **Pares estornados não entram na conciliação.** O sync casa Pix devolvido
  (`PIX_TRANSACTION_DEBIT_REFUND`, pelo `pixTransactionId`) e pagamento de conta
  cancelado (`BILL_PAYMENT_CANCELLED`, pelo `billId`) com o débito original e marca
  os DOIS `is_reversed_pair=true`; o DRE e o Fluxo ignoram o par. O Conciliar listava
  esses créditos como pendentes (7 dos 10 em 25/09/2026) — agora filtra
  `is_reversed_pair` e `is_anticipation_pair`. Categoria posta num lado do par não muda
  número nenhum.

- **Extrato traz os cartões pelo mês da fatura** (decisão do Jean, 25/09/2026). Com
  `account=all` (o que a página pede), `/api/financeiro/extrato` devolve a conta Asaas
  por `transaction_date` **e** os itens de `CARD_ACCOUNTS` por `billing_month` — mesmo
  critério do DRE, para o filtro de categorias (árvore do plano,
  `FiltroCategoriasDRE.tsx`) bater com ele. Conferido em setembro: 02.02 = −10.285,51 e
  02.03 = −32.340,19 nos dois. Sem `account`, a rota segue só Asaas (o Dashboard usa
  assim). Com cartão na tela, o **pagamento da fatura** (`ASAAS_CARD_BILL_PAYMENT`) sai
  dos totais e das somas por categoria — senão o mesmo gasto conta duas vezes. Idem
  para **toda categoria 99**: a fatura do Sicredi é paga com Pix da conta Asaas para a
  conta Sicredi (R$ 24.750 em 18/09/2026, mesmo dia do `payment_date` da fatura).
  **Pagamento de fatura e Pix entre contas vão na 99**, nunca em conta 04: em 25/09/2026
  havia uma categoria criada à mão, 04.04.100 "transferencia entre contas", que fazia o
  DRE de setembro contar R$ 28.644,72 de despesa a mais. Os dois lançamentos foram para a
  99 e a categoria foi apagada (backups `*_backup_20260925_transf`).

- **Motor de categorização (`categorizeMovements`, `bills.ts`): tipo antes do
  texto, e trava de natureza.** As regras são regex sobre a descrição, e a
  descrição carrega o **nome do cliente** — que aqui é escritório de advocacia.
  `/honorario|advogad|juridic/` jogou 10 antecipações de fatura (R$ 13.229,60 de
  receita, jan–set/2026) e 7 taxas de NF na despesa **02.06.04 Honorários
  Advogado**, que aparecia VERDE no DRE. Agora: (1) `transaction_type` decide
  primeiro — `RECEIVABLE_ANTICIPATION_GROSS_CREDIT` → 01.01.01,
  `INVOICE_FEE` → 02.07.100; (2) regra nenhuma põe entrada (`type=1`) em conta
  02/04/05 nem saída (`type=-1`) em 01/03 — nesses casos o lançamento fica sem
  categoria e vai para Conciliar. **Direção é a coluna `type`**; `value` é sempre
  positivo. Exceção legítima que a trava deixa para a conciliação manual:
  **estorno** de despesa (ex.: crédito do Google de R$ 46,87 em 02.02.06), que é
  entrada numa conta de despesa e está certo. Os 17 foram corrigidos com backup em
  `fin_movements_asaas_backup_20260925` e marcados `edited_by='correcao-20260925'`
  — marca que nenhum motor reprocessa; com `motor-auto`, o motor antigo da
  produção os devolveria para Honorários no próximo sync, antes do deploy.
  **Regras fixas por decisão do Jean (25/09/2026)**: IOF → **02.02.100 IOF
  ferramentas** (antes 02.07.99 Outras Despesas Financeiras) e Google Cloud →
  **02.02.10 Custos de IA** (antes caía na regra genérica de `google`, 02.02.06 —
  por isso a regra de Google Cloud fica na linha de IA, antes da de ferramentas).
  Histórico corrigido: 64 IOF (R$ 382,02) e 8 Google Cloud (R$ 2.205,13), backup em
  `fin_movements_asaas_backup_20260925_iof`, mesma marca `correcao-20260925`.

- **Categoria só em texto não entra no DRE.** O DRE agrupa por
  `custom_category_id`; o texto (`custom_category`/`grapehub_category`) é só
  exibição. O "Editar Lançamento" do cartão (`PATCH /api/fin/bills/sicredi/:id`)
  gravava só o texto, de uma lista própria da tela (Aluguel, Marketing…) que nem
  existe no plano — 12 lançamentos de abril/2026 (R$ 2.463,15) apareciam
  categorizados e ficavam fora do DRE (corrigidos; backup em
  `fin_movements_asaas_backup_20260925_catcartao`). Hoje o endpoint recebe
  `custom_category_id`, busca o nome no plano (não confia no texto da tela) e
  marca `edited_by` com o e-mail. **Toda tela que categoriza precisa gravar o id** —
  use `SeletorCategoria` (formulário) ou `CategoriaDreInline` (pílula clicável em
  tabela, menu em portal), ambos em `src/components/SeletorCategoriaDRE.tsx`.

- **Fechamento do mês com trava** (`src/routes/fechamento.ts`, aba Fechamento do DFC, 26/09/2026).
  Conferências que **bloqueiam**: lançamento sem categoria; pagamento de fatura fora da 99;
  saldo do Asaas não fecha com os lançamentos (cadeia pela coluna `balance`: início = "antes"
  que não é "depois" de ninguém, fim = o inverso); fatura do cartão Asaas paga e não
  importada. **Avisam**: conferência de PDF divergente, natureza invertida, contas a pagar do
  mês em aberto. Só superadmin fecha/reabre (reabrir exige motivo; tudo em
  `fin_month_closing_log`). Os totais do DFC ficam congelados em `fin_month_closings.totais`.
  **A trava é um gatilho** (`trg_fin_trava_mes_fechado` em `fin_movements_asaas`) que
  **desfaz em silêncio** mudança de categoria/valor/tipo/data/mês da fatura/conta/pares num
  mês fechado e registra em `fin_month_lock_log` — não dá erro de propósito: a produção roda
  código antigo e a rotina de antecipações zera e remarca os pares de TODOS os meses a cada
  5 min; com erro ela quebraria. As rotas de edição conferem antes e devolvem **423** com o
  motivo; as rotinas em lote usam `foraDeMesFechado()`. Livre em mês fechado: descrição,
  comentário, vínculo com conta a pagar, dados do sync, e lançamento NOVO da conta Asaas
  (banco é a verdade — a tela conta "+N depois"). Cartão novo em mês fechado não entra.
  Achado ao testar: **junho/2026 não fecha o saldo — faltam R$ 2.396,02 de movimentação**
  gravada (jul–set fecham no centavo).
  **Mês do histórico Marvee (jan–jun/2026)**: o DFC usa `fin_dfc_historico`, não os
  lançamentos — as conferências viram informativas e os totais congelados saem do histórico
  (`totais.origem = 'historico'`). Jan–jun fechados em 03/10/2026 (janeiro tinha congelado
  totais pelos lançamentos; refeito, com log `recalcular`).

- **A página "DRE" virou "DFC"** (26/09/2026, `menu_pages.label`): o relatório é regime de
  caixa. Ids internos ficaram (`financeiro-dre`, `/api/financeiro/dre`, `Dre*.tsx`).
- **Alerta de custo subindo** (`src/lib/alertasCusto.ts`, aba Despesas do DFC + contador na
  aba): categoria folha do grupo em foco, mês × média dos até 3 anteriores; alerta quando sobe
  ≥ 25% **e** ≥ R$ 300 (ou custo novo ≥ R$ 300). Sai das linhas do `/api/financeiro/dre`.
  Setembro/2026 contra jun–ago: 7 alertas, +R$ 9.111 (Material de Escritório +R$ 2.784,
  Custos de IA +R$ 2.131…). O sino de Notificações (badge `12` fixo, sem fonte) **foi removido** do menu em
  18/11/2026 — uma central de avisos de verdade seria projeto à parte.

- **Fluxo de Caixa: a linha de saldo é o banco, não o DRE** (`/api/financeiro/fluxo-diario`).
  O saldo inicial do mês é calculado de trás para frente a partir do saldo real do Asaas
  (`/finance/balance`), então **todo** movimento da conta tem de entrar nessa conta —
  inclusive transferência entre contas. O filtro por `custom_category = 'transferencia entre
  contas'` estava ali e, quando o pagamento da fatura (R$ 3.894,72) e um Pix para a própria
  Grape (R$ 24.750) foram classificados assim em 25/09/2026, a curva de setembro caiu
  R$ 28.644,72 e mostrou caixa negativo (mínimo real do mês: R$ 1.432,90 intradiário,
  R$ 7.885,95 no fechamento de 08/09). Hoje: transferência entre contas sai das **barras** e
  volta pelo campo `transferencias` na linha; o **pagamento da fatura do cartão**
  (`ASAAS_CARD_BILL_PAYMENT`) conta como **saída** no fluxo — no DRE fica fora, porque os
  itens da fatura já entram. Conferência: a coluna `balance` de cada movimento é o saldo do
  Asaas depois dele; a curva tem de bater com ela dia a dia.

- **Aba Despesas do DRE** (`DreDespesas.tsx` → `DespesasPorCategoria.tsx`; grupos 02/04/05): os valores dos
  níveis (02 → 02.xx → 02.xx.yy) saem das linhas do próprio `/api/financeiro/dre`, então
  batem com a tabela inclusive nos meses do Marvee. O popup de lançamentos usa
  `GET /api/financeiro/dre/lancamentos?structure=&de=&ate=` (`src/routes/dre-lancamentos.ts`),
  com o mesmo critério do DRE ao vivo — conferido: 02.02 set/26 = −10.285,51 e 02 jul–set =
  −212.695,16 nos dois. Em mês histórico o DRE usa o número importado e a lista pode não
  fechar; o popup avisa.

- **Conta a pagar conciliada leva a categoria para o extrato** (`src/routes/bill-category.ts`).
  Antes, conciliar em Contas a Pagar só marcava a conta como paga e ligava ao
  lançamento: o lançamento ficava SEM categoria e fora do DRE (medido: 13 de 120
  vinculados, R$ 1.891,80). Não dava para copiar `fin_bills.category`, porque é
  uma lista própria da tela ("Utilidades", "Impostos", "Serviços") e nenhum nome
  existia no plano de contas. Agora `fin_bills.category_id` aponta para
  `fin_categories`, e os três caminhos que ligam conta a lançamento herdam essa
  categoria: a conciliação automática (`reconcileBills`), o vínculo manual
  (`/entries/:id/link`, **mantido**) e a edição da conta, que é **retroativa**
  (definiu a categoria, os pagamentos antigos entram no DRE). A herança
  sobrescreve lançamento sem categoria, de regra (`regra-auto`) e de motor
  (`motor-auto`) — a conta é um mapeamento específico, a regra é palavra-chave —,
  mas **nunca** a categoria escolhida por uma pessoa.

- **Popup de saldo baixo** (`src/routes/alerta-saldo.ts`, `AlertaSaldoBaixo.tsx`,
  `ConfigProjetosModal.tsx`, 06/10/2026): aparece em qualquer tela para o **gestor da página de
  Projetos** (`menu_pages.manager_id`, template `projects`) — superadmin que não gere página
  não vê. Regra: conta Meta pré-paga com menos de **N dias** de saldo pelo gasto médio de 7 dias
  (`marketing.meta_insights`) **ou** abaixo de **R$ X**. É **por página**
  (`projetos_alerta_saldo`, editada na engrenagem do topo de Projetos, com prévia das contas
  que entrariam); página sem linha = 3 dias / R$ 100. Só o gestor da página ou superadmin
  altera. Só o valor fixo deixava passar quem gasta muito: Douglas Silva tinha R$ 389,94 e
  gastava R$ 168/dia. Adiar fica no localStorage por projeto; projeto novo na lista reabre o
  popup. O alerta de WhatsApp do mesmo saldo (`checkMetaAccounts`) segue com a regra antiga
  (`meta_alert_config`) e está **desligado** (`alert_webhook_config.enabled=false`).

- **Telefonia foi REMOVIDA do GrapeHub** (24/09/2026). Saíram: a página Ligações
  (`CrmLigacoes.tsx`), o softphone WebRTC (`useSoftphone.ts`, JsSIP), o botão
  "Ligar" e a aba Ligações do card do lead, a seção Integrações das
  Configurações e as 11 rotas da Api4Com (`/api/api4com/*` e
  `/api/crm-comercial/call-status`). **O que ficou de propósito**: o tipo de
  tarefa **"Ligação"** no CRM — é tarefa, não telefonia.
  Dois detalhes que evitariam retrabalho: o `server.ts` tinha um seed de boot com
  `INSERT ... ON CONFLICT (id) DO UPDATE` que **ressuscitava a página no menu a
  cada restart** (a armadilha de seed já documentada aqui), e o id semeado
  (`crm-ligacoes`) **não era o da linha real** (`ligacoes`) — apagar pelo id do
  seed não removia nada. Os dados não foram destruídos:
  `crm_api4com_settings` e `crm_comercial_call_status` viraram
  `*_backup_20260924`. Para reverter de vez, é só dropá-las.

- **Formulários (Grapeforms) foram REMOVIDOS** (06/10/2026): aba do popup do projeto
  (`FormulariosTab.tsx`), aba "Formulários" do portal do cliente e as 6 rotas
  (`/api/forms/webhook`, `/api/projects/:id/form-token[/regenerate]`,
  `/api/projects/:id/form-submissions`, `/api/projects/:id/forms/:formId`,
  `/api/portal/form-submissions`). Uso medido: 4 respostas desde 10/07/2026, todas da JN
  Advocacia, a 1ª era teste e a última foi em 20/07. Tabelas viraram
  `form_submissions|project_forms|project_form_tokens_backup_20261006` (há também backups de
  demo de 16/09). Para apagar de vez, é só dropá-las. **Não confundir com `formulario`**: são os
  leads da captação da própria Grape, em uso (`server.ts`, ~4,2 mil linhas).

- **Postagens IG** (página `postagens`, template `lista` → `ListaPage.tsx` + `PostagensUI.tsx`,
  09/10/2026): calendário do mês na visão geral e quadro por etapa. A postagem é uma linha de
  `onboarding_tasks` (`type = lista-postagens`) e reaproveita colunas: `produto` = **perfil**
  (Jean | Grape, os dois Instagrams do cofre D-020), `entregavel` = **formato**, `due_date` = dia
  de publicar. As anotações da página (`lista_page_settings.notes_html[_right]`) viraram a linha
  editorial de cada perfil. Só essa página usa o template `lista`.

- **Mapa de clientes** (Clientes Ativos › aba Mapa, `ClientesMapa.tsx` + `src/routes/clientes-mapa.ts`,
  09/10/2026): `clients.location` é texto livre (57 formas para 75 clientes) e vira cidade pela
  tabela `ibge_municipios` (5.571 cidades com lat/lng, + `ibge_estados`; base pública
  kelvins/municipios-brasileiros carregada no banco). Lê as partes de trás para frente, reconhece
  UF e nome de estado; "São Paulo"/"Rio de Janeiro" sem UF = a capital (cidade homônima no mesmo
  estado). Sem cidade (só estado, "Interior SP", vazio) **não ganha pino** — vai para a lista
  "Sem cidade no cadastro". Em 09/10: 69 de 75 no mapa, 36 cidades. Mapa = **Leaflet direto**
  (o `react-leaflet` compatível pede React 18; o projeto está no 19) + tiles **Esri** (ruas e
  satélite, sem chave). **CARTO não serve**: passou a exigir chave e desenha "API KEY REQUIRED"
  por cima do mapa. Um pino por cliente, espalhados em espiral em volta do ponto da cidade.
  **`clients.tags` é TEXT com JSON dentro** (`'["quarentena"]'`), não array: quem ler direto do
  banco precisa de `JSON.parse` — a 1ª versão do mapa via zero clientes em retenção por isso.

- **Retenção sem Tarefas** (13/11/2026, `CrmFinanceiro.tsx`): a aba Tarefas do popup do cliente saiu; o popup
  abre em Histórico (ou Checklist de Saída em "Processo de saída"). As tarefas ficam em `todos` com
  `project_id` = id do cliente: 64 no banco, 15 pendentes, a última criada em 22/05/2026. Nada foi apagado.
  Mesma data: kanban no molde do Comercial (colunas dividem a largura, "Nova coluna" no ⋮ do topo,
  "Adicionar cliente" no ... da coluna), filtro e pílula de squad removidos, resumo de 4 números no topo.
  **Checklist de Saída é criado no front na 1ª abertura** (`CrmChecklist.fetchItems` → POST item a item):
  o efeito rodando em dobro duplicava tudo (JP ANTUNES 26 = 13×2 em 13/11; Zelmo Simionato 28 = 14×2).
  Hoje há trava por `useRef`; as cópias desses dois ainda estão no banco.
  **Kanban da Retenção ≠ etiqueta "quarentena" — de propósito (decisão do Jean, 13/11/2026).** O kanban
  usa `clients.crm_status`; a aba Retenção de Clientes Ativos (e o card do Dashboard Operacional e o mapa)
  usa a etiqueta `quarentena` em `clients.tags`, ligada à mão. Não há sincronização e **não é para unificar**:
  o Jean usa a etiqueta para separar o faturamento previsível (aba Ativos / "Assinaturas ativas") de quem
  está em risco, e decide à mão quando alguém sai da conta. Em 13/11: 7 ativos nos dois; o kanban tem mais
  7 já inativos (TKA e 6 em "Aguardando pagamento").

- **Histórico único do cliente** (17/11/2026, `src/routes/cliente-historico.ts`): a espinha é
  `crm_comments` (client_id = `clients.id`), o mesmo "Histórico" de Retenção, Clientes Ativos e agora
  Contas a Receber › Inadimplentes. **Toda ação grava nele sozinha**: régua (`COBRANÇA`, `dispatch.ts`),
  botão WA de Inadimplentes (`Cobrança manual` + "Como foi?" → `PATCH /api/crm-comments/:id/resultado`;
  promessa exige data, fica em `meta.promessa_data`), troca de etapa (`Mudança de Status`), aviso prévio,
  checklist, arquivamento, concluir saída e churn (`Saída`, com `meta.evento`). Coluna nova `meta JSONB`.
  Eventos novos vão por `POST /api/clientes/:id/historico` (autor = e-mail do TOKEN). "Pedido de saída"
  registrado sugere levar o cliente para a etapa `pedido_finalizacao` — **nunca liga a etiqueta
  quarentena** (decisão do Jean). Contato = tipos em `TIPOS_CONTATO`; cobrança automática não conta.
  `GET /api/fin/silencio?dias=15` (card "Atraso sem contato" na Agenda) só olha cliente **Ativo**.
  Migrado com backup `crm_comments|churn|fin_inadimplente_notes_backup_20261117`: 46 `cobranca` →
  `COBRANÇA`; as 6 "Anotações de cobrança" viraram `Observação` (`meta.origem='anotacao-cobranca'`);
  80 `Atualização` de aviso prévio → `Saída`. O campo de data disparava um registro a cada dígito do ano
  ("14/05/2", "14/05/202"…): hoje ano < 2000 não grava. `churn.client_id` novo: 69 de 340 ligados pelo
  nome; os outros 271 não têm cliente com aquele nome. **Nome**: Contas a Receber mostrava o nome do
  Asaas (a pessoa que paga) — 8 de 13 inadimplentes tinham outro nome no cadastro. Hoje as três abas
  mostram o do GrapeHub e o do Asaas embaixo; a fila da régua achava o cliente PELO NOME e errava.

- **Popup do fechamento** (Métricas do Comercial › Lista de Fechamentos, 18/11/2026,
  `FechamentoPopup.tsx` + `src/routes/fechamento-detalhe.ts`): clique na linha abre anúncio (UTMs),
  perfil e jornada do lead. `fechamentos` **não tem id do lead** — o vínculo é pelo nome (`lead_nome`,
  senão nome fantasia/nome), a mesma regra da lista. Origem (campanhas | indicação) e "tirar da lista"
  só para superadmin, admin, gerente-comercial e diretor-*; tirar copia a linha inteira para
  `fechamentos_removidos` antes do DELETE e não mexe no lead; tudo em `fechamentos_log`. Lead movido de
  novo para "ganho" gera outro fechamento (auto-insert em `server.ts`). A coluna `day` é DATE: a lista
  mostrava um dia antes em produção — agora passa por `dataDoBanco()`.
- **"Agenda Financeira" × "Dashboard Financeiro"** (13/11/2026): a página `dashboard-financeiro`
  (template `superadmin-dashboard`, resumo do dia) foi renomeada no menu para **Agenda Financeira**; o
  cabeçalho agora vem do `pageLabel`. O **Dashboard Financeiro** novo é o template `painel-financeiro`
  (`src/pages/PainelFinanceiro.tsx`): faturamento/despesas/resultado do `/api/financeiro/dre` com as
  convenções do Dashboard do DFC (despesas = |02|+|04|+|05|), padrão = último mês fechado, principais
  despesas por categoria folha, "custos subindo" (`alertasCusto.ts`), fôlego = caixa ÷ despesa média 3m,
  recorrência pela regra de Clientes Ativos (13/11: previsível R$ 87.304 em 58 assinaturas; retenção
  R$ 11.327 em 7). A linha no menu ainda precisa ser criada (Gerenciar Páginas) depois do deploy.

- **"Dashboard Financeiro" é um RESUMO DO DIA** (página `dashboard-financeiro`, template
  `superadmin-dashboard`, esclarecido pelo Jean em 09/10/2026): contas a pagar de hoje, cobranças
  automáticas enviadas (com os erros) e próximas contas a pagar (14 dias). Saldo, curva e
  inadimplência NÃO entram — já estão no Fluxo de Caixa e em Contas a Receber.

- **Organizar ações** (26/11/2026, botão na aba Ações e Nichos do Dashboard Operacional → `src/components/OrganizarAcoes.tsx`
  + `src/routes/catalogo-acoes.ts`): nichos à esquerda (arrastar reordena), ações à direita (arrastar para um nicho move;
  "Mover para…", renomear, juntar, apagar só sem uso). O produto do cliente se liga à ação **pelo nome**
  (`LOWER(TRIM(products.name)) = LOWER(TRIM(product_catalog.name))`), então **renomear e juntar reescrevem
  `products.name`** numa transação — log em `catalogo_acoes_log`. "Sem nicho" junta as ações do catálogo sem pasta e os
  nomes de produto que não existem no catálogo (é o "Sem nicho definido" do dashboard). "Possíveis repetidas" casa nomes
  iguais sem acento/espaço/ordem das palavras (em 26/11: Superendividamento × Super Endividamento; Professores - Piso
  Salarial × Piso Salarial Professores). Alterar = superadmin, admin, diretor-*, gerente-*. Em 26/11: 6 ações sem nicho e
  4 nomes fora do catálogo (Auxílio Doença - SC/RJ/RS, FGTS + FIV).
- **Integrações › Claude** (27/11/2026, página `integracoes` na seção Grape, `src/pages/Integracoes.tsx` +
  `src/routes/claude-conector.ts`; molde do `claude_conector.go` do GrapeCRM). O Claude entra como conector personalizado
  (MCP por HTTP, JSON-RPC, sem SSE) em `POST /api/claude/mcp/<chave>` — rota em `PUBLIC_ROUTES`, quem autentica é a chave
  (`ghc_…`; no banco só o sha256, `claude_chaves`). **Chave de projeto** (gera superadmin/admin/diretor-*/gerente-*): 5
  ferramentas de um cliente só (ficha, histórico de reuniões/comentários/otimizações, anúncios da Meta via
  `project_tokens.account_id` × `marketing.meta_insights`, evolução do resultado, NPS e risco). **Chave do sistema** (só
  superadmin, e cai se o criador deixar de ser): `ver_tabelas`/`consultar_banco` dos Gerentes com acesso do CEO. Nada
  escreve. Cada chamada em `claude_registro`. Funciona só em produção: o claude.ai não alcança `localhost`.
  `optimizations.date` é TEXTO — filtre/ordene por `created_at`. `meetings.actions` vem com HTML (`&gt;`).
  **Chave "consulta e anota"** (mesmo dia, pedido do Jean; `claude_chaves.pode_anotar`, só de projeto, gera quem gera
  chave de projeto e cai para consulta se o criador perder o papel): `registrar_reuniao` (HTML no formato do editor),
  `comentar`, `anotar_otimizacao`, `mudar_produto` (resultado/status/verba/veiculação/pagamento + nota "Mudança de Status"
  como a tela, e recalcula Gargalo/Rodando do projeto) e `mudar_resultado_projeto`. Autor = "Claude (via <criador>)",
  `optimizations.role = 'claude'`. Cada escrita grava `criou`/`antes` em `claude_registro`; **Desfazer** na aba Integrações
  (`POST /api/integracoes/claude/registro/:id/desfazer`) apaga o criado e devolve o antes. Testado num projeto real: tudo
  desfeito, estado idêntico. **`optimizations.images` é `text[]`**, não JSON (`'{}'`, não `'[]'`).
  **O salvamento em lote dos projetos (`POST /api/projects`) não apaga mais nada** (27/11/2026). Antes ele apagava todo
  produto e toda nota de otimização "que não veio na requisição": uma tela aberta antes de outra pessoa criar algo apagava
  o que ela criou no próximo salvamento, sem aviso (não há registro para medir quantas vezes aconteceu). Hoje: produto sai
  só por `DELETE /api/products/:id` (a lixeira já usava) e nota só por `DELETE /api/optimizations/:id`
  (`src/routes/notas-otimizacao.ts`, chamado pelas lixeiras de `ProjectsModule` e `DashboardOperacional`). Quem montar
  outra tela que apaga produto/nota tirando do array e salvando o projeto precisa chamar a rota de exclusão.
- **Lead ganho no AdvChat → Onboarding + Cliente Ativo** (02/12/2026, o comercial está migrando para o AdvChat):
  `POST /api/integracoes/advchat/lead-ganho?token=` (`src/routes/lead-ganho.ts`, pública em `PUBLIC_ROUTES`; token =
  env `ADVCHAT_WEBHOOK_TOKEN`, comparado em tempo constante; sem env configurada = sempre 401). As ações
  `create_client`/`create_onboarding` da automação do CRM e o webhook chamam as MESMAS funções
  (`criarClienteAtivo`, `criarOnboardingOperacional`) — mudou a regra, mude lá. Idempotente por ticket
  (`advchat_ganhos`, reserva com `ON CONFLICT` numa transação; responde `ja_existia: true`). Log em `automation_logs`
  (`automation_id` NULL, nome "AdvChat → Onboarding + Cliente Ativo"). `onboarding_tasks.produto` é JSON `{name,color}`
  (a tela faz `JSON.parse`); o AdvChat manda a etiqueta em texto e ela vira o mesmo JSON. Cliente existente com o mesmo
  nome não é recriado (devolve o id dele). Testado com ROLLBACK — o banco local é o de produção, não teste com curl de
  verdade.
- **Roadmap IA** (19/11/2026, página `roadmap-ia` no Hub Operacional, template `roadmap-ia` → `src/pages/RoadmapIA.tsx` +
  `src/routes/roadmap-ia.ts`): acompanha as IAs de fechamento do CRM da Grape. Quadro por etapa (ideia → desenvolvimento →
  testes → no ar, + pausada; arrastar muda a etapa — `@dnd-kit/core`), popup com Visão geral, Testes e Histórico. Tabelas
  `roadmap_ia` (isolada por `page_id`), `roadmap_ia_testes` (resultado aprovado|parcial|reprovado, nota 0–10) e
  `roadmap_ia_eventos` (gravado sozinho: criação, etapa, progresso, responsável, prazo, teste, anotação). Ir para "No ar"
  põe 100%. Qualquer logado cria e edita; apagar IA ou teste = quem criou, admin ou superadmin. O Operacional e o Comercial
  (gerentes de IA) leem essas tabelas.
- **Central de Treinamentos** (`src/pages/Cursos.tsx`, `src/routes/cursos.ts`): curso → módulos
  → aulas em vídeo, com progresso por colaborador. O progresso é gravado pelo **e-mail do
  token**, nunca pelo corpo da requisição, e só conta avanço contínuo de reprodução (arrastar a
  barra não conclui a aula). Cada conclusão registra a forma em `lesson_progress.completed_via`:
  `assistiu` (player) ou `manual` (gestor marcou na Turma, com `completed_by`); marcar/desmarcar
  vai para `lesson_completion_log`. Conclusão manual nunca sobrescreve quem assistiu, e só ela
  pode ser desfeita. Aula tem descrição editável no lugar e comentários (`lesson_comments`).
  Quem administra (cria curso/módulo/aula, marca conclusão, vê a Turma) é decidido só no servidor
  (`ehAdmin` em `cursos.ts` → `is_admin` para a tela): superadmin, admin, `gerente-*` e, desde
  21/10/2026, `diretor-operacional` (Adriano).
  Pendente: atribuição de trilha por cargo (tabela
  `course_assignments` existe, falta a tela), prazo e certificado.

## Como trabalhar aqui

- Português do Brasil. Conclusão primeiro, resposta curta, número antes de opinião.
- **Não commitar nem dar push sem pedido explícito.**
- Antes de opinar sobre marketing, comercial, criativo, campanha, oferta, funil, verba, métrica,
  proposta ou precificação: consultar o Segundo Cérebro em
  `/Users/convidado/Desktop/ML MARKETING` (regras em `CLAUDE.md` de lá) e abrir a resposta com o
  lastro — ID, status, confiança, métrica, amostra e data.
- Ao mexer em algo que afeta dinheiro (DRE, cobrança, fatura), valide com query real no banco e
  mostre o número, não só o código.
