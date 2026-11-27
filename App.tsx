
// App component for GrapeHub
// Last updated: 2026-04-02 21:00 UTC
import React, { useState, useEffect, useMemo, useRef, useLayoutEffect } from 'react';

import Sidebar from './src/components/Sidebar';
import PageTransition from './src/components/PageTransition';
import GestorCalculator from './src/pages/GestorCalculator';
import HeadCalculator from './src/pages/HeadCalculator';
import Estudio from './src/pages/Estudio';
import CloserCalculator from './src/pages/CloserCalculator';
import ContratosCalculator from './src/pages/ContratosCalculator';
import ComercialGrape from './src/pages/ComercialGrape';
import ProjectsModule from './src/pages/ProjectsModule';
import TodoPage from './src/pages/TodoPage';
import ActiveClients from './src/pages/ActiveClients';
import WelcomePage from './src/pages/WelcomePage';
import CrmFinanceiro from './src/pages/CrmFinanceiro';
import CrmComercial from './src/pages/CrmComercial';
import { GestorDashboard } from './src/pages/GestorDashboard';
import FinanceiroDashboard from './src/pages/FinanceiroDashboard';
import Dre from './src/pages/Dre';
import Extrato from './src/pages/Extrato';
import TaskTemplates from './src/pages/TaskTemplates';
import Atividades from './src/pages/Atividades';
import CrmPessoas from './src/pages/CrmPessoas';
import CrmEmpresas from './src/pages/CrmEmpresas';
import CrmLeads from './src/pages/CrmLeads';
import CrmMetas from './src/pages/CrmMetas';
import CrmMetricas from './src/pages/CrmMetricas';
import Automacoes from './src/pages/Automacoes';
import CrmSequencias from './src/pages/CrmSequencias';
import MarketingDashboard from './src/pages/MarketingDashboard';
import MarketingAcoes from './src/pages/MarketingAcoes';
import PlaybookAcoes from './src/pages/PlaybookAcoes';
import DashboardOperacional from './src/pages/DashboardOperacional';
import OperacionalConsolidado from './src/pages/OperacionalConsolidado';
import ParceirosSquad from './src/pages/ParceirosSquad';
import TodoStaff from './src/pages/TodoStaff';
import ChamadosGrapehub from './src/pages/ChamadosGrapehub';
import IdeaisCriativos from './src/pages/IdeaisCriativos';
import OnboardingOperacional from './src/pages/OnboardingOperacional';
import Cursos from './src/pages/Cursos';
import ImplementacaoIA from './src/pages/ImplementacaoIA';
import VisualHub from './src/pages/VisualHub';
import Bolao from './src/pages/Bolao';
import ListaPage from './src/pages/ListaPage';
import DiferenciaisPage from './src/pages/DiferenciaisPage';
import ChecklistIntegracao from './src/pages/ChecklistIntegracao';
import ChecklistSaida from './src/pages/ChecklistSaida';
import ContratacaoPage from './src/pages/ContratacaoPage';
import ContasAPagar from './src/pages/ContasAPagar';
import ContasAReceber from './src/pages/ContasAReceber';
import ColaboradoresPage from './src/pages/ColaboradoresPage';
import CollaboratorProfile from './src/pages/CollaboratorProfile';
import MinhaEquipePage from './src/pages/MinhaEquipePage';
import SuperAdminDashboard from './src/pages/SuperAdminDashboard';
import PainelFinanceiro from './src/pages/PainelFinanceiro';
import Gerentes from './src/pages/Gerentes';
import RoadmapIA from './src/pages/RoadmapIA';
import Integracoes from './src/pages/Integracoes';

import MeetingNotes from './src/pages/MeetingNotes';
import PlanejamentoCrescimento from './src/pages/PlanejamentoCrescimento';
import CandidateApplicationForm from './src/pages/CandidateApplicationForm';
import CollaboratorOnboardingForm from './src/pages/CollaboratorOnboardingForm';
import BriefingForm from './src/pages/BriefingForm';
import SaboteurTestPage from './src/pages/SaboteurTestPage';
import DiscTestPage from './src/pages/DiscTestPage';
import SenhasPage from './src/pages/SenhasPage';
import PlanosDeCarreira from './src/pages/PlanosDeCarreira';
import Login from './src/components/LoginView';
import LandingPage from './src/pages/LandingPage';
const ClientPortal = React.lazy(() => import('./src/portal/ClientPortal'));
import { ClientSessionProvider, useClientSession } from './src/portal/ClientSessionContext';
import AdminPanel from './src/components/AdminPanel';
import LoadingSpinner from './src/components/LoadingSpinner';
import { auth, db, handleFirestoreError, OperationType, isFirebaseConfigValid } from './src/firebase';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import { UserData, UserRole } from './types';

import { AuthProvider, useAuth } from './src/contexts/AuthContext';
import AlertaSaldoBaixo from './src/components/AlertaSaldoBaixo';
import { MenuProvider, useMenu } from './src/context/MenuContext';
import ActivityToastStack from './src/components/ActivityToastStack';
import BoasVindas from './src/components/BoasVindas';
import Configuracoes from './src/pages/Configuracoes';
import { MoodPopup } from './src/components/MoodPopup';

// Vários templates são reaproveitados por mais de uma página do menu (7 páginas usam
// "meeting-notes", 4 usam "projects", 2 usam "chamados-grapehub"…). O título mostrado
// tem que vir do rótulo da página do menu, senão todas exibem o nome do template.
const findPageLabel = (menu: any[], pageId?: string): string => {
  if (!Array.isArray(menu) || !pageId) return '';
  for (const sec of menu) {
    for (const ss of sec.subSessions || []) {
      for (const p of ss.pages || []) if (p.id === pageId) return p.label;
      for (const sss of ss.subSubSessions || []) {
        for (const p of sss.pages || []) if (p.id === pageId) return p.label;
      }
    }
    for (const sss of sec.subSubSessions || []) {
      for (const p of sss.pages || []) if (p.id === pageId) return p.label;
    }
    for (const p of sec.pages || []) if (p.id === pageId) return p.label;
  }
  return '';
};

const AppContent: React.FC = () => {
  const { user, userData, loading, refreshUserData } = useAuth();
  const { session: clientSession, loading: clientLoading } = useClientSession();
  const { menu, refreshMenu } = useMenu();
  console.log('AppContent userData:', userData);
  // Deslogado: landing por padrão; botão "Entrar" leva pra tela de login antiga.
  const [showLoginPage, setShowLoginPage] = useState(false);
  const [activePage, setActivePage] = useState(() => {
    // Read from URL hash first (e.g. /#/chamados-grapehub)
    const hash = window.location.hash.replace(/^#\/?/, '');
    if (hash) return hash;
    // Fallback to localStorage for backward compatibility
    return localStorage.getItem('activePage') || 'welcome';
  });
  // Preferência de tema: 'system' segue o tema do computador (como os apps do macOS).
  // 'light'/'darker' fixam manualmente e ignoram o sistema.
  const [themePref, setThemePref] = useState<'system' | 'light' | 'darker'>(() => {
    const saved = localStorage.getItem('theme-pref');
    if (saved === 'light' || saved === 'darker' || saved === 'system') return saved;
    return 'system'; // padrão: acompanhar o sistema
  });
  // Tema do SO, observado em tempo real
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch { return true; }
  });
  const theme: 'light' | 'darker' = themePref === 'system'
    ? (systemDark ? 'darker' : 'light')
    : themePref;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('sidebar-collapsed') === 'true'; } catch { return false; }
  });

  // Página acompanha o menu sem re-layout a cada quadro (técnica FLIP): a margem muda de uma vez,
  // a página nasce deslocada pela diferença e desliza até o lugar só com transform (GPU).
  // Animar a margem derrubava o FPS; trocar sem animar fazia a página "pular".
  const mainRef = useRef<HTMLElement>(null);
  const margemAnterior = useRef(sidebarCollapsed ? 90 : 278);
  useLayoutEffect(() => {
    const el = mainRef.current;
    const nova = sidebarCollapsed ? 90 : 278;
    const delta = margemAnterior.current - nova;
    margemAnterior.current = nova;
    if (!el || !delta) return;
    el.style.transition = 'none';
    el.style.transform = `translateX(${delta}px)`;
    el.getBoundingClientRect(); // fixa o ponto de partida antes de animar
    el.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.3s';
    el.style.transform = 'translateX(0)';
    // sem transform no fim: transform faria popups (position: fixed) se prenderem à página
    const fim = () => { el.style.transform = ''; el.style.transition = 'background-color 0.3s'; };
    const t = setTimeout(fim, 340);
    return () => clearTimeout(t);
  }, [sidebarCollapsed]);

  // Sync URL hash when activePage changes
  useEffect(() => {
    const currentHash = window.location.hash.replace(/^#\/?/, '');
    if (currentHash !== activePage) {
      window.history.replaceState(null, '', `#/${activePage}`);
    }
    localStorage.setItem('activePage', activePage);
  }, [activePage]);

  // Navigate to page with browser history support
  const navigateTo = (pageId: string) => {
    if (pageId !== activePage) {
      window.history.pushState(null, '', `#/${pageId}`);
      setActivePage(pageId);
    }
  };

  // Listen for browser back/forward navigation
  useEffect(() => {
    const handlePopState = () => {
      const hash = window.location.hash.replace(/^#\/?/, '');
      if (hash && hash !== activePage) {
        setActivePage(hash);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [activePage]);

  // Resolve o template da página ativa (necessário para detectar páginas financeiras no AIChat)
  const pageTemplate = useMemo(() => {
    if (activePage.startsWith('colaboradores/')) return 'colaborador-perfil';
    if (activePage === 'superadmin-dashboard') return 'superadmin-dashboard';
    if (!Array.isArray(menu)) return activePage;
    let resolved = activePage;
    let found = false;
    for (const section of menu) {
      if (found) break;
      if (Array.isArray(section.pages)) {
        const page = section.pages.find((p: any) => p.id === activePage);
        if (page?.template) { resolved = page.template; found = true; break; }
      }
      if (Array.isArray(section.subSubSessions)) {
        for (const sss of section.subSubSessions) {
          if (Array.isArray(sss.pages)) {
            const page = sss.pages.find((p: any) => p.id === activePage);
            if (page?.template) { resolved = page.template; found = true; break; }
          }
        }
      }
      if (found) break;
      if (Array.isArray(section.subSessions)) {
        for (const ss of section.subSessions) {
          if (found) break;
          if (Array.isArray(ss.pages)) {
            const page = ss.pages.find((p: any) => p.id === activePage);
            if (page?.template) { resolved = page.template; found = true; break; }
          }
          if (Array.isArray(ss.subSubSessions)) {
            for (const sss of ss.subSubSessions) {
              if (Array.isArray(sss.pages)) {
                const page = sss.pages.find((p: any) => p.id === activePage);
                if (page?.template) { resolved = page.template; found = true; break; }
              }
            }
          }
        }
      }
    }
    return resolved;
  }, [activePage, menu]);

  // Resolve o subsessionId da página ativa — usado pelo dashboard de squad
  const activeSubsessionId = useMemo(() => {
    if (!Array.isArray(menu)) return null;
    for (const section of menu) {
      if (Array.isArray(section.subSessions)) {
        for (const ss of section.subSessions) {
          // Page directly in subsession
          if (Array.isArray(ss.pages)) {
            if (ss.pages.some((p: any) => p.id === activePage)) return ss.id;
          }
          // Page inside a subsubsession of this subsession
          if (Array.isArray(ss.subSubSessions)) {
            for (const sss of ss.subSubSessions) {
              if (Array.isArray(sss.pages)) {
                if (sss.pages.some((p: any) => p.id === activePage)) return ss.id;
              }
            }
          }
        }
      }
    }
    return null;
  }, [activePage, menu]);

  if (!isFirebaseConfigValid && import.meta.env.PROD) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white p-10 text-center font-sans">
        <div>
          <h1 className="text-2xl font-bold text-red-600 mb-4">Configuração Incompleta</h1>
          <p className="text-slate-600 mb-6">As variáveis de ambiente do Firebase não foram encontradas.</p>
          <div className="bg-slate-100 p-4 rounded-lg text-left text-xs font-mono mb-6">
            <p>VITE_FIREBASE_API_KEY</p>
            <p>VITE_FIREBASE_PROJECT_ID</p>
            <p>VITE_FIREBASE_AUTH_DOMAIN</p>
            <p>VITE_FIREBASE_APP_ID</p>
          </div>
          <p className="text-sm text-slate-500">Configure estas variáveis no painel da Hostinger ou GitHub Secrets.</p>
        </div>
      </div>
    );
  }

  // Acompanha a troca de tema do sistema enquanto a aba está aberta
  useEffect(() => {
    let mq: MediaQueryList;
    try { mq = window.matchMedia('(prefers-color-scheme: dark)'); } catch { return; }
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.classList.remove('light', 'dark', 'darker');
    if (theme === 'darker') {
      document.documentElement.classList.add('dark', 'darker');
    } else {
      document.documentElement.classList.add(theme);
    }
    localStorage.setItem('theme', theme);          // compatibilidade com leitores antigos
    localStorage.setItem('theme-pref', themePref);
  }, [theme, themePref]);

  // Alterna Sistema → Claro → Escuro → Sistema
  const toggleTheme = () => {
    setThemePref(prev => prev === 'system' ? 'light' : prev === 'light' ? 'darker' : 'system');
  };

  const renderPage = () => {
    let resolvedPage = pageTemplate;
    if (activePage.startsWith('colaboradores/')) {
      resolvedPage = 'colaborador-perfil';
    }

    // Guard: if user is logged in but userData hasn't loaded yet
    if (user && !userData) {
      // If still in initial loading phase, show spinner
      if (loading) {
        return (
          <div className="flex items-center justify-center min-h-screen bg-light-bg dark:bg-dark-bg w-full">
            <LoadingSpinner size="lg" />
          </div>
        );
      }
      // Loading finished but userData is null — API failed. Show recovery UI.
      return (
        <div className="flex items-center justify-center min-h-screen bg-light-bg dark:bg-dark-bg w-full">
          <div className="text-center space-y-6">
            <LoadingSpinner size="lg" />
            <div>
              <p className="text-lg font-semibold text-dark-text dark:text-white">Conectando ao servidor...</p>
              <p className="text-sm text-slate-500 mt-1">Pode levar alguns segundos na primeira conexão.</p>
            </div>
            <button
              onClick={async () => {
                await refreshUserData();
                await refreshMenu();
              }}
              className="px-6 py-2.5 bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold rounded-xl transition-colors shadow-lg"
            >
              Reconectar
            </button>
          </div>
        </div>
      );
    }

    const isAdmin = userData?.role === 'superadmin' || userData?.role === 'gerente-operacional' || userData?.role === 'diretor-operacional';
    const isAllowed = isAdmin || userData?.allowedPages?.some((p: string) => activePage === p || activePage.startsWith(p + '/'));
    
    // Admin panel — superadmin only
    if (activePage === 'admin' && userData?.role === 'superadmin') {
      return <AdminPanel />;
    }
    if (activePage === 'admin') {
      return (
        <div className="flex items-center justify-center h-full text-slate-500">
          <div className="text-center">
            <p className="text-xl font-bold mb-2">Acesso Restrito</p>
            <p className="text-sm">Apenas o super administrador pode acessar esta área.</p>
          </div>
        </div>
      );
    }
    // Configurações — acessível a todo usuário logado
    if (activePage === 'settings') {
      // fall through to switch below
    } else if (!isAllowed) {
      return (
        <div className="flex items-center justify-center h-full text-slate-500">
          <div className="text-center">
            <p className="text-xl font-bold mb-2">Acesso Restrito</p>
            <p className="text-sm">Você não tem permissão para visualizar esta página.</p>
          </div>
        </div>
      );
    }

    console.log('AppContent renderPage - activePage:', activePage, 'pageTemplate:', pageTemplate, 'activeSubsessionId:', activeSubsessionId);

    switch (pageTemplate) {
      case 'admin':
        return <AdminPanel />;
      case 'active-clients':
        return <ActiveClients pageLabel={findPageLabel(menu, activePage)} />;
      case 'crm-financeiro':
        return <CrmFinanceiro pageLabel={findPageLabel(menu, activePage)} />;
      case 'crm-comercial':
        return <CrmComercial />;
      case 'comercial-grape':
        return <ComercialGrape />;
      case 'projects':
        console.log("AppContent: Rendering ProjectsModule with activePage:", activePage);
        return <ProjectsModule key={activePage} activePage={activePage} pageLabel={findPageLabel(menu, activePage)} />;
      case 'todo':
        return <TodoPage key={activePage} activePage={activePage} onPageChange={navigateTo} pageLabel={findPageLabel(menu, activePage)} />;
      case 'gestor-dashboard':
        return <GestorDashboard />;
      case 'closer':
        return <CloserCalculator />;
      case 'contratos':
        return <ContratosCalculator />;
      case 'gestor':
        return <GestorCalculator />;
      case 'head-operacao':
        return <HeadCalculator key={activePage} activePage={activePage} />;
      case 'squad-able':
        return <DashboardOperacional key={activePage} activePage={activePage} subsessionId="squad-able" />;
      case 'settings':
        return <Configuracoes onPageChange={navigateTo} isSuperAdmin={userData?.role === 'superadmin'} themePref={themePref} setThemePref={setThemePref} />;
      case 'financeiro-dashboard':
        return <FinanceiroDashboard pageLabel={findPageLabel(menu, activePage)} />;
      case 'financeiro-dre':
        return <Dre pageLabel={findPageLabel(menu, activePage)} />;
      case 'fin-extrato':
        return <Extrato pageLabel={findPageLabel(menu, activePage)} />;
      case 'kpis-squad':
        return <DashboardOperacional key={activePage} activePage={activePage} subsessionId={activeSubsessionId} />;
      case 'parceiros-squad':
        return <ParceirosSquad activePage={activePage} onPageChange={navigateTo} />;
      case 'lista': {
        const pageLabel = findPageLabel(menu, activePage);
        return <ListaPage key={activePage} activePage={activePage} pageLabel={pageLabel} />;
      }
      case 'blank':
        return <div className="p-8 text-center text-slate-500">Esta é uma página em branco.</div>;
      case 'task-templates':
        return <TaskTemplates />;
      case 'crm-atividades':
        return <Atividades />;
      case 'crm-leads':
      case 'crm-pessoas':  // fallback — antiga página redireciona para Leads
      case 'crm-empresas': // fallback — antiga página redireciona para Leads
        return <CrmLeads />;
      case 'crm-metas':
        return <CrmMetas />;
      case 'crm-metricas':
        return <CrmMetricas />;
      case 'crm-sequencias':
        return <CrmSequencias />;
      case 'automacoes':
        return <Automacoes />;
      case 'marketing-dashboard':
        return <MarketingDashboard />;
      case 'marketing-acoes':
        return <MarketingAcoes key={activePage} activePage={activePage} />;
      case 'playbook-acoes':
        return <PlaybookAcoes />;
      case 'dashboard-operacional':
        return <DashboardOperacional key={activePage} activePage={activePage} subsessionId={activeSubsessionId} />;
      case 'dashboard-head':
        return <DashboardOperacional key={activePage} activePage={activePage} subsessionId={activeSubsessionId} mode="head" />;
      case 'operacional-consolidado':
        return <DashboardOperacional key={activePage} activePage={activePage} mode="heads" />;
      case 'todo-staff':
        return <TodoStaff key={activePage} activePage={activePage} pageLabel={findPageLabel(menu, activePage)} />;
      case 'chamados-grapehub':
        return <ChamadosGrapehub key={activePage} activePage={activePage} pageLabel={findPageLabel(menu, activePage)} />;
      case 'ideais-criativos':
        return <IdeaisCriativos key={activePage} activePage={activePage} pageLabel={findPageLabel(menu, activePage)} />;
      case 'onboarding-operacional':
        return <OnboardingOperacional />;
      case 'cursos':
        return <Cursos />;
      case 'estudio':
        return <Estudio />;
      case 'implementacao-ia':
        return <ImplementacaoIA />;
      case 'integracoes':
        return <Integracoes key={activePage} pageLabel={findPageLabel(menu, activePage)} />;
      case 'roadmap-ia':
        return <RoadmapIA key={activePage} activePage={activePage} pageLabel={findPageLabel(menu, activePage)} />;
      case 'visual-hub':
        return <VisualHub />;
      case 'bolao':
        return <Bolao />;

      case 'checklist-integracao':
        return <ChecklistIntegracao />;
      case 'checklist-saida':
        return <ChecklistSaida />;
      case 'contratacao':
        return <ContratacaoPage />;
      case 'contas-a-pagar':
        return <ContasAPagar pageLabel={findPageLabel(menu, activePage)} />;
      case 'contas-a-receber':
        return <ContasAReceber pageLabel={findPageLabel(menu, activePage)} />;
      case 'colaboradores':
        return <ColaboradoresPage />;
      case 'minha-equipe':
        return <MinhaEquipePage />;
      case 'painel-financeiro':
        return <PainelFinanceiro key={activePage} pageLabel={findPageLabel(menu, activePage)} />;
      case 'gerentes':
        return <Gerentes key={activePage} pageLabel={findPageLabel(menu, activePage)} />;
      case 'superadmin-dashboard':
        return <SuperAdminDashboard pageLabel={findPageLabel(menu, activePage)} />;
      case 'colaborador-perfil': {
        const rawId = activePage.split('/')[1] || '';
        const cleanId = rawId.split('?')[0];
        const fromMinhaEquipe = window.location.hash.includes('from=minha-equipe') || sessionStorage.getItem('profileContext') === 'minha-equipe';
        return <CollaboratorProfile id={cleanId} fromMinhaEquipe={fromMinhaEquipe} />;
      }
      case 'planejamento-crescimento':
        return <PlanejamentoCrescimento pageLabel={findPageLabel(menu, activePage)} />;
      case 'senhas':
        return <SenhasPage activePage={activePage} pageLabel={findPageLabel(menu, activePage)} />;
      case 'planos-de-carreira':
        return <PlanosDeCarreira key={activePage} activePage={activePage} />;

      case 'diferenciais': {
        const pageLabel = findPageLabel(menu, activePage);
        return <DiferenciaisPage key={activePage} activePage={activePage} pageLabel={pageLabel} />;
      }
      case 'meeting-notes': {
        // Find the page label from menu for the title
        const pageLabel = findPageLabel(menu, activePage);
        return <MeetingNotes key={activePage} activePage={activePage} pageLabel={pageLabel} />;
      }
      case 'welcome':
      default:
        return <WelcomePage />;
    }
  };

  if (loading || clientLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-light-bg dark:bg-dark-bg">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  // ── Portal do Cliente (auth própria via Neon): tem prioridade sobre o app interno ──
  if (clientSession) {
    return (
      <React.Suspense fallback={<div className="min-h-screen flex items-center justify-center" style={{ background: '#0A0118' }}><LoadingSpinner size="lg" /></div>}>
        <ClientPortal session={clientSession} />
      </React.Suspense>
    );
  }

  // Bypass Auth for Public Forms
  if (window.location.pathname.startsWith('/f/')) {
    const leadId = window.location.pathname.split('/').pop() || '';
    // Import dynamically or inline
    const PublicFormModule = React.lazy(() => import('./src/pages/PublicForm'));
    return (
      <React.Suspense fallback={<div className="min-h-screen bg-slate-950 flex items-center justify-center"><LoadingSpinner size="lg" /></div>}>
        <PublicFormModule leadId={leadId} />
      </React.Suspense>
    );
  }

  // Bypass Auth for NPS Form
  if (window.location.pathname.startsWith('/nps/')) {
    const projectId = window.location.pathname.split('/').pop() || '';
    const NpsFormModule = React.lazy(() => import('./src/pages/NpsForm'));
    return (
      <React.Suspense fallback={<div className="min-h-screen bg-black flex items-center justify-center"><LoadingSpinner size="lg" /></div>}>
        <NpsFormModule projectId={projectId} />
      </React.Suspense>
    );
  }

  if (!user) {
    return showLoginPage
      ? <Login onBack={() => setShowLoginPage(false)} />
      : <LandingPage onEnter={() => setShowLoginPage(true)} />;
  }

  return (
    <div className="h-screen overflow-hidden bg-light-bg dark:bg-dark-bg transition-colors duration-300">
      {/* Brilhos atrás do menu de vidro (estilo MaternaHub, 18/11/2026) */}
      <div className="gh-fundo" aria-hidden><i className="gh-brilho b1" /><i className="gh-brilho b2" /><i className="gh-brilho b3" /></div>
      <Sidebar 
        activePage={activePage} 
        onPageChange={navigateTo} 
        user={user}
        userData={userData}
        theme={theme}
        themePref={themePref}
        toggleTheme={toggleTheme}
        onCollapseChange={setSidebarCollapsed}
      />
      {/* Saldo baixo nas contas de anúncio: só aparece para o gestor de uma página de Projetos */}
      <AlertaSaldoBaixo onAbrirPagina={navigateTo} />
      <main 
        ref={mainRef}
        className="gh-palco relative h-screen overflow-y-auto scrollbar-hide"
        style={{
          // menu flutuante: 14px de margem + largura do painel (76 / 264)
          marginLeft: sidebarCollapsed ? 90 : 278,
          // Sem transição na margem (re-layout da página a cada quadro): o deslize é feito com
          // transform no useLayoutEffect de `sidebarCollapsed` (FLIP).
          transition: 'background-color 0.3s',
        }}
      >
        <PageTransition pageKey={activePage}>
          {renderPage()}
        </PageTransition>
      </main>
      <ActivityToastStack />
      <MoodPopup />
      {/* Recepção logo após o login (só quando o login acabou de acontecer nesta aba) */}
      <BoasVindas nome={userData?.name || user.displayName} />
    </div>
  );
};

const App: React.FC = () => {
  if (window.location.search.includes('?disc-test=')) {
    return <DiscTestPage />;
  }

  if (window.location.search.includes('?saboteur-test=')) {
    return <SaboteurTestPage />;
  }

  if (window.location.search.includes('?apply=')) {
    return <CandidateApplicationForm />;
  }

  if (window.location.search.includes('?onboarding=')) {
    return <CollaboratorOnboardingForm />;
  }

  if (window.location.search.includes('?briefing=')) {
    return <BriefingForm />;
  }

  return (
    <AuthProvider>
      <ClientSessionProvider>
        <MenuProvider>
          <AppContent />
        </MenuProvider>
      </ClientSessionProvider>
    </AuthProvider>
  );
};

export default App;
