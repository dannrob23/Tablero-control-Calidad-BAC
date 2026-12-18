import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { CheckCircle2, FileSpreadsheet, Menu, Plus, RefreshCw, X } from 'lucide-react';
import { INITIAL_ACTION_PLANS, INITIAL_AUDIT_TICKETS } from './data/seedData';
import {
  canonicalizePersonName,
  isPlaceholderPersonName,
  TEAM_DIRECTORY,
} from './data/teamDirectory';
import {
  buildAuditoriaCsv,
  buildPlanAccionCsv,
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
  clearSheetsAccessToken,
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
  SheetsAuthError,
  syncDataToGoogleSheet,
  type LinkedGoogleSheet,
} from './services/googleSheetsClient';
import { Sidebar, type ActiveTab } from './components/Sidebar';
import { ExecutiveDashboard } from './components/ExecutiveDashboard';
import { RankingsView } from './components/RankingsView';
import { AuditRegistryView } from './components/AuditRegistryView';
import { OperationalMatrixView } from './components/OperationalMatrixView';
import { StreamlitKitView } from './components/StreamlitKitView';

const STORAGE_TICKETS_KEY = 'itsm_quality_tickets_v3';
const STORAGE_PLANS_KEY = 'itsm_quality_plans_v3';
const LEGACY_TICKETS_KEY = 'itsm_quality_tickets_v2';
const LEGACY_PLANS_KEY = 'itsm_quality_plans_v2';
const STORAGE_REPORTS_KEY = 'itsm_quality_reports_v2';
const STORAGE_GSHEET_KEY = 'itsm_gsheet_config_v1';

const SEED_TICKET_IDS = new Set(INITIAL_AUDIT_TICKETS.map((t) => t.ID_Registro));
const SEED_PLAN_IDS = new Set(INITIAL_ACTION_PLANS.map((p) => p.ID_Accion));

const TAB_TITLES: Record<ActiveTab, string> = {
  dashboard: 'Tablero Ejecutivo (KPIs e Histórico)',
  rankings: 'Rankings y Desempeño Individual',
  registry: 'Registro de Auditoría y Evaluación IA',
  matrix: 'Matriz Operativa y Reporte Exportable',
  streamlit: 'Kit Streamlit Community Cloud + Google Sheets',
};

function mergeTicketsById(incoming: AuditTicket[], existing: AuditTicket[]): AuditTicket[] {
  const seen = new Set(incoming.map((t) => t.ID_Registro));
  return [...incoming, ...existing.filter((t) => !seen.has(t.ID_Registro))];
}

function mergePlansById(incoming: ActionPlan[], existing: ActionPlan[]): ActionPlan[] {
  const seen = new Set(incoming.map((p) => p.ID_Accion));
  return [...incoming, ...existing.filter((p) => !seen.has(p.ID_Accion))];
}

function formatReadableCloudError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string; path?: string };
      if (parsed?.error) {
        return `Error al guardar en la nube (${parsed.path || 'Firestore'}): ${parsed.error}`;
      }
    } catch {
      // fall through
    }
  }
  return raw || 'No se pudo completar la operación en la nube.';
}

function loadInitialTickets(): AuditTicket[] {
  try {
    const raw = localStorage.getItem(STORAGE_TICKETS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
    const legacyRaw = localStorage.getItem(LEGACY_TICKETS_KEY);
    if (legacyRaw) {
      const parsedLegacy = JSON.parse(legacyRaw);
      if (Array.isArray(parsedLegacy)) {
        const customOnly = parsedLegacy.filter(
          (t: AuditTicket) =>
            t?.ID_Registro &&
            t.sourceType !== 'demo_seed' &&
            !/^AUD-24\d{2}$/.test(t.ID_Registro)
        );
        if (customOnly.length > 0) {
          return mergeTicketsById(customOnly, INITIAL_AUDIT_TICKETS);
        }
      }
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
    const legacyRaw = localStorage.getItem(LEGACY_PLANS_KEY);
    if (legacyRaw) {
      const parsedLegacy = JSON.parse(legacyRaw);
      if (Array.isArray(parsedLegacy)) {
        const customOnly = parsedLegacy.filter(
          (p: ActionPlan) =>
            p?.ID_Accion &&
            !/^PA-10[123]$/.test(p.ID_Accion) &&
            !SEED_PLAN_IDS.has(p.ID_Accion)
        );
        if (customOnly.length > 0) {
          return mergePlansById(customOnly, INITIAL_ACTION_PLANS);
        }
      }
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
  const [cloudLoadedUid, setCloudLoadedUid] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [seedingCloud, setSeedingCloud] = useState(false);
  const [dismissSyncBanner, setDismissSyncBanner] = useState(false);
  const migratedUidsRef = useRef<Set<string>>(new Set());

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
  const [sheetsNeedsReauth, setSheetsNeedsReauth] = useState(false);
  const [confirmSheetSyncOpen, setConfirmSheetSyncOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setCloudError(null);
      if (!nextUser) {
        setCloudLoadedUid(null);
      }
    });
    return () => unsub();
  }, []);

  // Firestore real-time subscriptions when authenticated
  useEffect(() => {
    if (!user) {
      setCloudTickets([]);
      setCloudPlans([]);
      setCloudReports([]);
      setCloudLoadedUid(null);
      return;
    }

    const uid = user.uid;
    const unsubTickets = subscribeUserTickets(
      uid,
      (rows) => {
        setCloudTickets(rows);
        setCloudLoadedUid(uid);
      },
      (err) => setCloudError(formatReadableCloudError(err))
    );
    const unsubPlans = subscribeUserActionPlans(
      uid,
      setCloudPlans,
      (err) => setCloudError(formatReadableCloudError(err))
    );
    const unsubReports = subscribeUserReports(
      uid,
      setCloudReports,
      (err) => setCloudError(formatReadableCloudError(err))
    );

    return () => {
      unsubTickets();
      unsubPlans();
      unsubReports();
    };
  }, [user]);

  // Migrate any locally audited non-seed records into Firestore after sign-in
  useEffect(() => {
    if (!user || cloudLoadedUid !== user.uid) return;
    if (migratedUidsRef.current.has(user.uid)) return;
    migratedUidsRef.current.add(user.uid);

    const existingIds = new Set(cloudTickets.map((t) => t.ID_Registro));
    const unsyncedLocalTickets = localTickets.filter(
      (t) =>
        !SEED_TICKET_IDS.has(t.ID_Registro) &&
        t.sourceType !== 'demo_seed' &&
        !existingIds.has(t.ID_Registro)
    );
    const existingPlanIds = new Set(cloudPlans.map((p) => p.ID_Accion));
    const unsyncedLocalPlans = localPlans.filter(
      (p) => !SEED_PLAN_IDS.has(p.ID_Accion) && !existingPlanIds.has(p.ID_Accion)
    );

    if (unsyncedLocalTickets.length === 0 && unsyncedLocalPlans.length === 0) return;

    void (async () => {
      try {
        if (unsyncedLocalTickets.length > 0) {
          await saveTicketsToFirestore(user.uid, unsyncedLocalTickets);
        }
        if (unsyncedLocalPlans.length > 0) {
          await saveActionPlansToFirestore(user.uid, unsyncedLocalPlans);
        }
        setSheetNotice(
          `Se migraron automáticamente ${unsyncedLocalTickets.length} auditoría(s) local(es) a tu cuenta en Firestore.`
        );
      } catch (err) {
        setCloudError(formatReadableCloudError(err));
      }
    })();
  }, [user, cloudLoadedUid, cloudTickets, cloudPlans, localTickets, localPlans]);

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
      if (t.Analista_MDA && !isPlaceholderPersonName(t.Analista_MDA)) {
        set.add(canonicalizePersonName(t.Analista_MDA));
      }
      if (t.Tecnico_Sitio && !isPlaceholderPersonName(t.Tecnico_Sitio)) {
        set.add(canonicalizePersonName(t.Tecnico_Sitio));
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [tickets]);

  const missingOfficialCount = useMemo(() => {
    if (!user) return 0;
    const uidSuffix = user.uid.slice(0, 6);
    const existingIds = new Set(cloudTickets.map((t) => t.ID_Registro));
    return INITIAL_AUDIT_TICKETS.filter(
      (t) =>
        !existingIds.has(t.ID_Registro) &&
        !existingIds.has(`${t.ID_Registro}_${uidSuffix}`)
    ).length;
  }, [user, cloudTickets]);

  const cloudNamedMdaCount = useMemo(
    () =>
      cloudTickets.filter(
        (t) =>
          t.Frente === 'Mesa de Ayuda' &&
          Boolean(t.Analista_MDA) &&
          !isPlaceholderPersonName(t.Analista_MDA)
      ).length,
    [cloudTickets]
  );

  const hasActiveFilters =
    filters.week !== 'Todas' ||
    filters.regional !== 'Todos' ||
    filters.front !== 'Todos' ||
    filters.person !== 'Todos' ||
    filters.dateStart !== dateBounds.minDate ||
    filters.dateEnd !== dateBounds.maxDate;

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
    setSheetsNeedsReauth(false);
    setSheetNotice(null);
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

  const syncRepoCsvBackup = async (nextTickets: AuditTicket[], nextPlans: ActionPlan[]) => {
    try {
      await fetch('/api/github/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticketsCsv: buildAuditoriaCsv(nextTickets),
          plansCsv: buildPlanAccionCsv(nextPlans),
          ticketsCount: nextTickets.length,
          plansCount: nextPlans.length,
        }),
      });
    } catch {
      // non-blocking workspace/GitHub backup
    }
  };

  const syncLinkedSheetSilently = async (
    nextTickets: AuditTicket[],
    nextPlans: ActionPlan[]
  ) => {
    void syncRepoCsvBackup(nextTickets, nextPlans);

    if (!linkedSheet) return;
    const token = getSheetsAccessToken();
    if (!token) {
      setSheetsNeedsReauth(true);
      setSheetNotice(
        `Cambios guardados en ${user ? 'Firestore' : 'navegador local'}, pendientes por subir a Google Sheets '${linkedSheet.title}'. Autoriza Sheets para sincronizar.`
      );
      return;
    }

    setSheetBusy(true);
    try {
      const synced = await syncDataToGoogleSheet(
        token,
        linkedSheet.spreadsheetId,
        nextTickets,
        nextPlans
      );
      const hhmm = new Date().toLocaleTimeString('es-CO', {
        hour: '2-digit',
        minute: '2-digit',
      });
      setSheetsNeedsReauth(false);
      setSheetNotice(
        `Guardado automáticamente en Google Sheets '${linkedSheet.title}' (${hhmm} · ${synced.ticketsSynced} tickets, ${synced.plansSynced} planes).`
      );
    } catch (err) {
      if (err instanceof SheetsAuthError) {
        clearSheetsAccessToken();
        setSheetsNeedsReauth(true);
        setSheetNotice(
          `El permiso de Google Sheets expiró. Haz clic en 'Autorizar y Sincronizar' para guardar los últimos ${nextTickets.length} tickets en '${linkedSheet.title}'.`
        );
      } else {
        setSheetNotice(
          `Guardado en ${user ? 'Firestore' : 'local'}, pero falló el envío automático a Sheets: ${
            err instanceof Error ? err.message : 'Error de red'
          }`
        );
      }
    } finally {
      setSheetBusy(false);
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
      const synced = await syncDataToGoogleSheet(
        token,
        res.spreadsheetId,
        tickets,
        actionPlans
      );
      setSheetsNeedsReauth(false);
      setSheetNotice(
        res.created
          ? `Hoja '${res.title}' creada en tu Google Drive y sincronizada con ${synced.ticketsSynced} tickets y ${synced.plansSynced} planes.`
          : `Hoja '${res.title}' vinculada y actualizada con ${synced.ticketsSynced} tickets y ${synced.plansSynced} planes.`
      );
    } catch (err) {
      if (err instanceof SheetsAuthError) {
        clearSheetsAccessToken();
        setSheetsNeedsReauth(true);
      }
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
      setSheetsNeedsReauth(false);
      setSheetNotice(
        `Sincronización completada en '${linkedSheet.title}': ${synced.ticketsSynced} tickets y ${synced.plansSynced} planes guardados en Google Sheets.`
      );
    } catch (err) {
      if (err instanceof SheetsAuthError) {
        clearSheetsAccessToken();
        setSheetsNeedsReauth(true);
      }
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
      setSheetsNeedsReauth(false);
      setSheetNotice(
        `Lectura desde '${linkedSheet.title}' completada: ${remote.tickets.length} tickets y ${remote.actionPlans.length} planes importados.`
      );
    } catch (err) {
      if (err instanceof SheetsAuthError) {
        clearSheetsAccessToken();
        setSheetsNeedsReauth(true);
      }
      setCloudError(
        err instanceof Error ? err.message : 'No se pudieron leer los datos de Google Sheets.'
      );
    } finally {
      setSheetBusy(false);
    }
  };

  const handleSeedCloudDemo = async () => {
    if (!user || seedingCloud) return;
    setCloudError(null);
    setSeedingCloud(true);
    const uidSuffix = user.uid.slice(0, 6);
    const existingTicketIds = new Set(cloudTickets.map((t) => t.ID_Registro));
    const existingPlanIds = new Set(cloudPlans.map((p) => p.ID_Accion));

    const officialTickets = INITIAL_AUDIT_TICKETS.filter(
      (t) =>
        !existingTicketIds.has(t.ID_Registro) &&
        !existingTicketIds.has(`${t.ID_Registro}_${uidSuffix}`)
    ).map((t) => ({
      ...t,
      ID_Registro: `${t.ID_Registro}_${uidSuffix}`,
      sourceType: 'demo_seed' as const,
    }));

    const officialPlans = INITIAL_ACTION_PLANS.filter(
      (p) =>
        !existingPlanIds.has(p.ID_Accion) &&
        !existingPlanIds.has(`${p.ID_Accion}_${uidSuffix}`)
    ).map((p) => ({
      ...p,
      ID_Accion: `${p.ID_Accion}_${uidSuffix}`,
    }));

    if (officialTickets.length === 0 && officialPlans.length === 0) {
      setSheetNotice('La base de informes oficiales ya se encuentra sincronizada en tu cuenta.');
      setSeedingCloud(false);
      return;
    }

    try {
      if (officialTickets.length > 0) {
        await saveTicketsToFirestore(user.uid, officialTickets);
      }
      if (officialPlans.length > 0) {
        await saveActionPlansToFirestore(user.uid, officialPlans);
      }
      const nextTickets = mergeTicketsById(officialTickets, tickets);
      const nextPlans = mergePlansById(officialPlans, actionPlans);
      setDismissSyncBanner(false);
      setSheetNotice(
        `Se cargaron ${officialTickets.length} registro(s) de informes oficiales (Mesa de Ayuda y Soporte en Sitio) y ${officialPlans.length} plan(es) de acción en Firestore.`
      );
      void syncLinkedSheetSilently(nextTickets, nextPlans);
    } catch (err) {
      setCloudError(formatReadableCloudError(err));
    } finally {
      setSeedingCloud(false);
    }
  };

  const handleAddTickets = async (newRows: AuditTicket[]) => {
    if (newRows.length === 0) return;
    setCloudError(null);
    const nextTickets = mergeTicketsById(newRows, tickets);
    try {
      if (user) {
        await saveTicketsToFirestore(user.uid, newRows);
      } else {
        setLocalTickets((prev) => mergeTicketsById(newRows, prev));
      }
    } catch (err) {
      setCloudError(formatReadableCloudError(err));
      throw err;
    }
    void syncLinkedSheetSilently(nextTickets, actionPlans);
  };

  const handleUpdateTicketStatus = async (idRegistro: string, status: TicketStatus) => {
    setCloudError(null);
    const nextTickets = tickets.map((t) =>
      t.ID_Registro === idRegistro ? { ...t, Estado_Ticket: status } : t
    );
    try {
      if (user) {
        await updateTicketStatusInFirestore(idRegistro, status);
      } else {
        setLocalTickets((prev) =>
          prev.map((t) => (t.ID_Registro === idRegistro ? { ...t, Estado_Ticket: status } : t))
        );
      }
    } catch (err) {
      setCloudError(formatReadableCloudError(err));
      return;
    }
    void syncLinkedSheetSilently(nextTickets, actionPlans);
  };

  const handleAddActionPlan = async (plan: ActionPlan) => {
    setCloudError(null);
    const nextPlans = mergePlansById([plan], actionPlans);
    try {
      if (user) {
        await saveActionPlansToFirestore(user.uid, [plan]);
      } else {
        setLocalPlans((prev) => mergePlansById([plan], prev));
      }
    } catch (err) {
      setCloudError(formatReadableCloudError(err));
      throw err;
    }
    void syncLinkedSheetSilently(tickets, nextPlans);
  };

  const handleAddActionPlans = async (plans: ActionPlan[]) => {
    if (plans.length === 0) return;
    setCloudError(null);
    const nextPlans = mergePlansById(plans, actionPlans);
    try {
      if (user) {
        await saveActionPlansToFirestore(user.uid, plans);
      } else {
        setLocalPlans((prev) => mergePlansById(plans, prev));
      }
    } catch (err) {
      setCloudError(formatReadableCloudError(err));
      throw err;
    }
    void syncLinkedSheetSilently(tickets, nextPlans);
  };

  const handleUpdateActionStatus = async (idAccion: string, status: ActionStatus) => {
    setCloudError(null);
    const nextPlans = actionPlans.map((p) =>
      p.ID_Accion === idAccion ? { ...p, Estado_Accion: status } : p
    );
    try {
      if (user) {
        await updateActionStatusInFirestore(idAccion, status);
      } else {
        setLocalPlans((prev) =>
          prev.map((p) => (p.ID_Accion === idAccion ? { ...p, Estado_Accion: status } : p))
        );
      }
    } catch (err) {
      setCloudError(formatReadableCloudError(err));
      return;
    }
    void syncLinkedSheetSilently(tickets, nextPlans);
  };

  const handleAddIngestedReport = async (report: IngestedReport) => {
    setCloudError(null);
    try {
      if (user) {
        await saveIngestedReportToFirestore(user.uid, report);
      } else {
        setLocalReports((prev) => [report, ...prev]);
      }
    } catch (err) {
      setCloudError(formatReadableCloudError(err));
      throw err;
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
        missingOfficialCount={missingOfficialCount}
        seedingCloud={seedingCloud}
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
              className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 print:hidden"
            >
              <span>{cloudError}</span>
              <button
                type="button"
                onClick={() => setCloudError(null)}
                aria-label="Cerrar aviso de error"
                className="p-1 text-red-600 hover:bg-red-100 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {(sheetNotice || (linkedSheet && sheetsNeedsReauth)) && (
            <div
              role="status"
              className={`text-xs rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 border print:hidden ${
                sheetsNeedsReauth
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-blue-50 border-blue-200 text-[#1e3a8a]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {sheetsNeedsReauth ? (
                  <FileSpreadsheet className="w-4 h-4 text-amber-700 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#1d4ed8] shrink-0" />
                )}
                <span>
                  {sheetNotice ||
                    `Tienes la hoja '${linkedSheet?.title}' vinculada. Autoriza Google Sheets para activar el guardado automático.`}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {linkedSheet && sheetsNeedsReauth && (
                  <button
                    type="button"
                    disabled={sheetBusy}
                    onClick={() => void handleConfirmSyncToSheet()}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-medium disabled:opacity-50"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Autorizar y Sincronizar Sheets
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSheetNotice(null)}
                  aria-label="Cerrar notificación de sincronización"
                  className="p-1 opacity-70 hover:opacity-100 rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {user &&
            cloudLoadedUid === user.uid &&
            missingOfficialCount > 0 &&
            !dismissSyncBanner && (
              <div
                role="region"
                aria-label="Sincronización de informes oficiales"
                className="text-xs rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border bg-indigo-50/90 border-indigo-200 text-[#1e3a8a] print:hidden"
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="font-semibold">
                    {cloudNamedMdaCount === 0
                      ? 'Faltan evaluaciones de Mesa de Ayuda y de los informes oficiales en tu nube'
                      : `Hay ${missingOfficialCount} evaluaciones de los informes oficiales pendientes por sincronizar`}
                  </div>
                  <p className="text-slate-700 leading-snug">
                    {cloudNamedMdaCount === 0
                      ? `Tu cuenta en la nube tiene actualmente casos sin analistas nominales de Mesa de Ayuda. Incorpora los ${missingOfficialCount} registros consolidados de los informes oficiales (incluye Juan Carlos Montoya, Heidy Yuliana Castro, Carlos Andres Torres y Soporte en Sitio).`
                      : `Incorpora los ${missingOfficialCount} registros faltantes de los informes semanales en Firestore${linkedSheet ? ` y '${linkedSheet.title}'` : ''}.`}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={seedingCloud}
                    onClick={() => void handleSeedCloudDemo()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1d4ed8] hover:bg-[#1e3a8a] text-white text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${seedingCloud ? 'animate-spin' : ''}`} />
                    {seedingCloud
                      ? 'Sincronizando...'
                      : `Cargar ${missingOfficialCount} Casos Oficiales`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissSyncBanner(true)}
                    aria-label="Ocultar aviso de carga oficial"
                    className="p-1.5 text-slate-500 hover:text-slate-800 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

          {activeTab === 'dashboard' && (
            <ExecutiveDashboard
              tickets={filteredTickets}
              prevTickets={prevTickets}
              onNavigateToRegistry={() => setActiveTab('registry')}
            />
          )}
          {activeTab === 'rankings' && (
            <RankingsView
              tickets={filteredTickets}
              hasActiveFilters={hasActiveFilters}
              missingOfficialCount={missingOfficialCount}
              seedingCloud={seedingCloud}
              onSeedCloudDemo={() => void handleSeedCloudDemo()}
              onResetFilters={handleResetFilters}
            />
          )}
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
              linkedSheetTitle={linkedSheet?.title || null}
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
