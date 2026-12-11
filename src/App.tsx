import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Menu, Plus } from 'lucide-react';
import { INITIAL_ACTION_PLANS, INITIAL_AUDIT_TICKETS } from './data/seedData';
import { TEAM_DIRECTORY } from './data/teamDirectory';
import {
  filterTickets,
  getPreviousPeriodTickets,
  type ActionPlan,
  type ActionStatus,
  type AuditTicket,
  type GlobalFilters,
  type IngestedReport,
  type TicketStatus,
} from './utils/itsmAnalytics';
import {
  auth,
  getSheetsAccessToken,
  isAdminEmail,
  requestGoogleSheetsAccess,
  saveActionPlansToFirestore,
  saveIngestedReportToFirestore,
  saveTicketsToFirestore,
  signInWithGooglePopup,
  signOutFirebase,
  subscribeUserActionPlans,
  subscribeUserReports,
  subscribeUserTickets,
  updateActionStatusInFirestore,
  updateTicketStatusInFirestore,
} from './services/firebaseClient';
import {
  findOrCreateBdMonitoreoSpreadsheet,
  readDataFromGoogleSheet,
  syncDataToGoogleSheet,
  type LinkedGoogleSheet,
} from './services/googleSheetsClient';
import { Sidebar, type ActiveTab } from './components/Sidebar';
import { ExecutiveDashboard } from './components/ExecutiveDashboard';
import { RankingsView } from './components/RankingsView';
import { AuditRegistryView } from './components/AuditRegistryView';
import { OperationalMatrixView } from './components/OperationalMatrixView';
import { StreamlitKitView } from './components/StreamlitKitView';

const STORAGE_TICKETS_KEY = 'itsm_quality_tickets_v2';
const STORAGE_PLANS_KEY = 'itsm_quality_plans_v2';
const STORAGE_REPORTS_KEY = 'itsm_quality_reports_v2';
const STORAGE_GSHEET_KEY = 'itsm_gsheet_config_v1';

const TAB_TITLES: Record<ActiveTab, string> = {
  dashboard: 'Tablero Ejecutivo (KPIs e Histórico)',
  rankings: 'Rankings y Desempeño Individual',
  registry: 'Registro de Auditoría y Evaluación IA',
  matrix: 'Matriz Operativa y Reporte Exportable',
  streamlit: 'Kit Streamlit Community Cloud + Google Sheets',
};

function loadInitialTickets(): AuditTicket[] {
  try {
    const raw = localStorage.getItem(STORAGE_TICKETS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // fallback to seed
  }
  return INITIAL_AUDIT_TICKETS;
}

function loadInitialPlans(): ActionPlan[] {
  try {
    const raw = localStorage.getItem(STORAGE_PLANS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // fallback to seed
  }
  return INITIAL_ACTION_PLANS;
}

function loadInitialReports(): IngestedReport[] {
  try {
    const raw = localStorage.getItem(STORAGE_REPORTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // fallback empty
  }
  return [];
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [localTickets, setLocalTickets] = useState<AuditTicket[]>(loadInitialTickets);
  const [localPlans, setLocalPlans] = useState<ActionPlan[]>(loadInitialPlans);
  const [localReports, setLocalReports] = useState<IngestedReport[]>(loadInitialReports);

  const [cloudTickets, setCloudTickets] = useState<AuditTicket[]>([]);
  const [cloudPlans, setCloudPlans] = useState<ActionPlan[]>([]);
  const [cloudReports, setCloudReports] = useState<IngestedReport[]>([]);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const [linkedSheet, setLinkedSheet] = useState<LinkedGoogleSheet | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_GSHEET_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.spreadsheetId && parsed?.spreadsheetUrl) return parsed;
      }
    } catch {
      // ignore
    }
    return null;
  });
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetNotice, setSheetNotice] = useState<string | null>(null);
  const [confirmSheetSyncOpen, setConfirmSheetSyncOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setCloudError(null);
    });
    return () => unsub();
  }, []);

  // Firestore real-time subscriptions when authenticated
  useEffect(() => {
    if (!user) {
      setCloudTickets([]);
      setCloudPlans([]);
      setCloudReports([]);
      return;
    }

    const unsubTickets = subscribeUserTickets(
      user.uid,
      setCloudTickets,
      (err) => setCloudError(err.message)
    );
    const unsubPlans = subscribeUserActionPlans(
      user.uid,
      setCloudPlans,
      (err) => setCloudError(err.message)
    );
    const unsubReports = subscribeUserReports(
      user.uid,
      setCloudReports,
      (err) => setCloudError(err.message)
    );

    return () => {
      unsubTickets();
      unsubPlans();
      unsubReports();
    };
  }, [user]);

  const tickets = user ? cloudTickets : localTickets;
  const actionPlans = user ? cloudPlans : localPlans;
  const ingestedReports = user ? cloudReports : localReports;
  const isAdminUser = isAdminEmail(user?.email);

  const dateBounds = useMemo(() => {
    const dates = tickets.map((t) => t.Fecha_Auditoria).filter(Boolean).sort();
    return {
      minDate: dates[0] || '2026-11-01',
      maxDate: dates[dates.length - 1] || '2026-12-31',
    };
  }, [tickets]);

  const [filters, setFilters] = useState<GlobalFilters>(() => ({
    dateStart: dateBounds.minDate,
    dateEnd: dateBounds.maxDate,
    week: 'Todas',
    regional: 'Todos',
    front: 'Todos',
    person: 'Todos',
  }));

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TICKETS_KEY, JSON.stringify(localTickets));
    } catch {
      // ignore storage quota
    }
  }, [localTickets]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PLANS_KEY, JSON.stringify(localPlans));
    } catch {
      // ignore storage quota
    }
  }, [localPlans]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_REPORTS_KEY, JSON.stringify(localReports));
    } catch {
      // ignore storage quota
    }
  }, [localReports]);

  // Expand date bounds cleanly when data source switches or new rows arrive
  useEffect(() => {
    setFilters((prev) => ({
      ...prev,
      dateStart:
        dateBounds.minDate < prev.dateStart || prev.dateStart > dateBounds.maxDate
          ? dateBounds.minDate
          : prev.dateStart,
      dateEnd:
        dateBounds.maxDate > prev.dateEnd || prev.dateEnd < dateBounds.minDate
          ? dateBounds.maxDate
          : prev.dateEnd,
    }));
  }, [dateBounds.minDate, dateBounds.maxDate]);

  const weeks = useMemo(
    () => Array.from(new Set(tickets.map((t) => t.Semana_Periodo))).sort().reverse(),
    [tickets]
  );

  const regionals = useMemo(
    () => Array.from(new Set(tickets.map((t) => t.Sitio_Regional))).sort(),
    [tickets]
  );

  const people = useMemo(() => {
    const set = new Set<string>(TEAM_DIRECTORY.map((m) => m.name));
    tickets.forEach((t) => {
      if (t.Analista_MDA && t.Analista_MDA !== 'N/A') set.add(t.Analista_MDA);
      if (t.Tecnico_Sitio && t.Tecnico_Sitio !== 'N/A') set.add(t.Tecnico_Sitio);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [tickets]);

  const filteredTickets = useMemo(
    () => filterTickets(tickets, filters),
    [tickets, filters]
  );

  const prevTickets = useMemo(
    () => getPreviousPeriodTickets(tickets, filters.week),
    [tickets, filters.week]
  );

  const handleResetFilters = () => {
    setFilters({
      dateStart: dateBounds.minDate,
      dateEnd: dateBounds.maxDate,
      week: 'Todas',
      regional: 'Todos',
      front: 'Todos',
      person: 'Todos',
    });
  };

  const handleSignInGoogle = async () => {
    setCloudError(null);
    try {
      await signInWithGooglePopup();
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.'
      );
    }
  };

  const handleSignOutGoogle = async () => {
    await signOutFirebase();
  };

  const ensureSheetsToken = async (): Promise<string> => {
    const existing = getSheetsAccessToken();
    if (existing) return existing;
    return requestGoogleSheetsAccess();
  };

  const persistLinkedSheet = (next: LinkedGoogleSheet | null) => {
    setLinkedSheet(next);
    try {
      if (next) localStorage.setItem(STORAGE_GSHEET_KEY, JSON.stringify(next));
      else localStorage.removeItem(STORAGE_GSHEET_KEY);
    } catch {
      // ignore storage quota
    }
  };

  const handleConnectOrCreateSheet = async (preferredIdOrUrl?: string) => {
    setSheetBusy(true);
    setCloudError(null);
    setSheetNotice(null);
    try {
      const token = await ensureSheetsToken();
      const res = await findOrCreateBdMonitoreoSpreadsheet(token, preferredIdOrUrl);
      const sheetRef: LinkedGoogleSheet = {
        spreadsheetId: res.spreadsheetId,
        spreadsheetUrl: res.spreadsheetUrl,
        title: res.title,
      };
      persistLinkedSheet(sheetRef);
      if (res.created) {
        const synced = await syncDataToGoogleSheet(
          token,
          res.spreadsheetId,
          tickets,
          actionPlans
        );
        setSheetNotice(
          `Hoja '${res.title}' creada en tu Google Drive y sincronizada con ${synced.ticketsSynced} tickets y ${synced.plansSynced} planes de acción.`
        );
      } else {
        setSheetNotice(
          `Hoja '${res.title}' vinculada correctamente (pestañas Auditoria_Tickets y Plan_Accion verificadas).`
        );
      }
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'No se pudo conectar con Google Sheets.'
      );
    } finally {
      setSheetBusy(false);
    }
  };

  const handleRequestSyncToSheet = () => {
    if (!linkedSheet) {
      void handleConnectOrCreateSheet();
      return;
    }
    setConfirmSheetSyncOpen(true);
  };

  const handleConfirmSyncToSheet = async () => {
    if (!linkedSheet) return;
    setConfirmSheetSyncOpen(false);
    setSheetBusy(true);
    setCloudError(null);
    setSheetNotice(null);
    try {
      const token = await ensureSheetsToken();
      const synced = await syncDataToGoogleSheet(
        token,
        linkedSheet.spreadsheetId,
        tickets,
        actionPlans
      );
      setSheetNotice(
        `Sincronización completada en '${linkedSheet.title}': ${synced.ticketsSynced} tickets y ${synced.plansSynced} planes guardados en Google Sheets.`
      );
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'Error al sincronizar con Google Sheets.'
      );
    } finally {
      setSheetBusy(false);
    }
  };

  const handlePullFromSheet = async () => {
    if (!linkedSheet) return;
    setSheetBusy(true);
    setCloudError(null);
    setSheetNotice(null);
    try {
      const token = await ensureSheetsToken();
      const remote = await readDataFromGoogleSheet(token, linkedSheet.spreadsheetId);
      if (remote.tickets.length > 0) {
        if (user) await saveTicketsToFirestore(user.uid, remote.tickets);
        else setLocalTickets(remote.tickets);
      }
      if (remote.actionPlans.length > 0) {
        if (user) await saveActionPlansToFirestore(user.uid, remote.actionPlans);
        else setLocalPlans(remote.actionPlans);
      }
      setSheetNotice(
        `Lectura desde '${linkedSheet.title}' completada: ${remote.tickets.length} tickets y ${remote.actionPlans.length} planes importados.`
      );
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'No se pudieron leer los datos de Google Sheets.'
      );
    } finally {
      setSheetBusy(false);
    }
  };

  const handleSeedCloudDemo = async () => {
    if (!user) return;
    const demoTickets = INITIAL_AUDIT_TICKETS.slice(0, 6).map((t) => ({
      ...t,
      ID_Registro: `${t.ID_Registro}_${user.uid.slice(0, 6)}`,
      sourceType: 'demo_seed' as const,
    }));
    const demoPlans = INITIAL_ACTION_PLANS.slice(0, 2).map((p) => ({
      ...p,
      ID_Accion: `${p.ID_Accion}_${user.uid.slice(0, 6)}`,
    }));
    await saveTicketsToFirestore(user.uid, demoTickets);
    await saveActionPlansToFirestore(user.uid, demoPlans);
  };

  const handleAddTickets = async (newRows: AuditTicket[]) => {
    if (user) {
      await saveTicketsToFirestore(user.uid, newRows);
    } else {
      setLocalTickets((prev) => [...newRows, ...prev]);
    }
  };

  const handleUpdateTicketStatus = async (idRegistro: string, status: TicketStatus) => {
    if (user) {
      await updateTicketStatusInFirestore(idRegistro, status);
    } else {
      setLocalTickets((prev) =>
        prev.map((t) => (t.ID_Registro === idRegistro ? { ...t, Estado_Ticket: status } : t))
      );
    }
  };

  const handleAddActionPlan = async (plan: ActionPlan) => {
    if (user) {
      await saveActionPlansToFirestore(user.uid, [plan]);
    } else {
      setLocalPlans((prev) => [plan, ...prev]);
    }
  };

  const handleAddActionPlans = async (plans: ActionPlan[]) => {
    if (plans.length === 0) return;
    if (user) {
      await saveActionPlansToFirestore(user.uid, plans);
    } else {
      setLocalPlans((prev) => [...plans, ...prev]);
    }
  };

  const handleUpdateActionStatus = async (idAccion: string, status: ActionStatus) => {
    if (user) {
      await updateActionStatusInFirestore(idAccion, status);
    } else {
      setLocalPlans((prev) =>
        prev.map((p) => (p.ID_Accion === idAccion ? { ...p, Estado_Accion: status } : p))
      );
    }
  };

  const handleAddIngestedReport = async (report: IngestedReport) => {
    if (user) {
      await saveIngestedReportToFirestore(user.uid, report);
    } else {
      setLocalReports((prev) => [report, ...prev]);
    }
  };

  return (
    <div className="min-h-screen flex bg-[#f8fafc] text-slate-900">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        filters={filters}
        onUpdateFilters={setFilters}
        onResetFilters={handleResetFilters}
        weeks={weeks}
        regionals={regionals}
        people={people}
        minDate={dateBounds.minDate}
        maxDate={dateBounds.maxDate}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        user={
          user
            ? { email: user.email, displayName: user.displayName }
            : null
        }
        authReady={authReady}
        cloudEmpty={Boolean(user && cloudTickets.length === 0)}
        linkedSheet={linkedSheet}
        sheetBusy={sheetBusy}
        onSignInGoogle={handleSignInGoogle}
        onSignOutGoogle={handleSignOutGoogle}
        onSeedCloudDemo={handleSeedCloudDemo}
        onConnectGoogleSheet={() => void handleConnectOrCreateSheet()}
        onRequestSyncSheets={handleRequestSyncToSheet}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb left + 1 Primary Action right */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5 sm:py-4 flex items-center justify-between gap-3 sm:gap-6 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menú lateral"
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="hidden sm:block text-xs text-slate-500 truncate">
                Operaciones TI / Monitoreo de Calidad y ANS
              </div>
              <h1 className="font-display text-sm sm:text-lg font-bold text-[#1e3a8a] truncate">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('registry')}
              className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Nueva Auditoría</span>
              <span className="sm:hidden">Auditar</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto space-y-4 print:p-0 print:max-w-none print:space-y-0">
          {cloudError && (
            <div
              role="alert"
              className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5"
            >
              {cloudError}
            </div>
          )}

          {activeTab === 'dashboard' && (
            <ExecutiveDashboard
              tickets={filteredTickets}
              prevTickets={prevTickets}
              onNavigateToRegistry={() => setActiveTab('registry')}
            />
          )}
          {activeTab === 'rankings' && <RankingsView tickets={filteredTickets} />}
          {activeTab === 'registry' && (
            <AuditRegistryView
              tickets={tickets}
              actionPlans={actionPlans}
              ingestedReports={ingestedReports}
              onAddTickets={handleAddTickets}
              onUpdateTicketStatus={handleUpdateTicketStatus}
              onAddActionPlan={handleAddActionPlan}
              onAddActionPlans={handleAddActionPlans}
              onUpdateActionStatus={handleUpdateActionStatus}
              onAddIngestedReport={handleAddIngestedReport}
              isCloudUser={Boolean(user)}
              isAdminUser={isAdminUser}
            />
          )}
          {activeTab === 'matrix' && (
            <OperationalMatrixView
              tickets={filteredTickets}
              actionPlans={actionPlans}
              onUpdateTicketStatus={handleUpdateTicketStatus}
              isCloudUser={Boolean(user)}
              isAdminUser={isAdminUser}
            />
          )}
          {activeTab === 'streamlit' && (
            <StreamlitKitView
              linkedSheet={linkedSheet}
              sheetBusy={sheetBusy}
              sheetNotice={sheetNotice}
              tickets={tickets}
              actionPlans={actionPlans}
              ticketsCount={tickets.length}
              plansCount={actionPlans.length}
              onConnectOrCreateSheet={handleConnectOrCreateSheet}
              onRequestSyncToSheet={handleRequestSyncToSheet}
              onPullFromSheet={handlePullFromSheet}
            />
          )}
        </main>
      </div>

      {confirmSheetSyncOpen && linkedSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-sheet-sync-title"
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 print:hidden"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full p-5 space-y-4">
            <h3
              id="confirm-sheet-sync-title"
              className="font-display text-base font-semibold text-[#0f2942]"
            >
              Confirmar actualización en Google Sheets
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Se actualizarán las pestañas <span className="font-mono font-semibold">Auditoria_Tickets</span> y{' '}
              <span className="font-mono font-semibold">Plan_Accion</span> de la hoja{' '}
              <span className="font-semibold text-slate-900">{linkedSheet.title}</span> con{' '}
              <span className="font-semibold">{tickets.length} tickets</span> y{' '}
              <span className="font-semibold">{actionPlans.length} planes de acción</span>.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmSheetSyncOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmSyncToSheet()}
                className="px-3.5 py-2 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a]"
              >
                Confirmar y Guardar en Sheets
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
