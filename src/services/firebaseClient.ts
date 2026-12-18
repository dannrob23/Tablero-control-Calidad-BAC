import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDocFromServer,
  getDocs,
  initializeFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { canonicalizePersonName } from '../data/teamDirectory';
import type {
  ActionPlan,
  ActionStatus,
  AuditSourceType,
  AuditTicket,
  EvidenceStatus,
  IngestedReport,
  SpellingQuality,
  TemplateCompliance,
  TicketStatus,
} from '../utils/itsmAnalytics';

const app = initializeApp(firebaseConfig);
const databaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;
const firestoreSettings = { experimentalAutoDetectLongPolling: true };
export const db = databaseId
  ? initializeFirestore(app, firestoreSettings, databaseId)
  : initializeFirestore(app, firestoreSettings);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('https://www.googleapis.com/auth/spreadsheets');
googleProvider.addScope('https://www.googleapis.com/auth/drive.file');

const SHEETS_TOKEN_STORAGE_KEY = 'itsm_gsheets_oauth_v1';
const SHEETS_TOKEN_TTL_MS = 50 * 60 * 1000;

let cachedSheetsAccessToken: string | null = (() => {
  try {
    const raw = sessionStorage.getItem(SHEETS_TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string; expiresAt?: number };
    if (parsed?.token && typeof parsed.expiresAt === 'number' && parsed.expiresAt > Date.now()) {
      return parsed.token;
    }
    sessionStorage.removeItem(SHEETS_TOKEN_STORAGE_KEY);
  } catch {
    // ignore sessionStorage unavailable
  }
  return null;
})();

function persistSheetsToken(token: string | null): void {
  cachedSheetsAccessToken = token;
  try {
    if (token) {
      sessionStorage.setItem(
        SHEETS_TOKEN_STORAGE_KEY,
        JSON.stringify({ token, expiresAt: Date.now() + SHEETS_TOKEN_TTL_MS })
      );
    } else {
      sessionStorage.removeItem(SHEETS_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota
  }
}

export function clearSheetsAccessToken(): void {
  persistSheetsToken(null);
}

onAuthStateChanged(auth, (currentUser) => {
  if (!currentUser) {
    persistSheetsToken(null);
  }
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function signInWithGooglePopup() {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    persistSheetsToken(credential.accessToken);
  }
  return result;
}

export async function requestGoogleSheetsAccess(): Promise<string> {
  googleProvider.setCustomParameters({ prompt: 'consent select_account' });
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('No se obtuvo el permiso de Google Sheets. Intenta autorizar nuevamente.');
  }
  persistSheetsToken(credential.accessToken);
  return credential.accessToken;
}

export function getSheetsAccessToken(): string | null {
  if (!cachedSheetsAccessToken) return null;
  try {
    const raw = sessionStorage.getItem(SHEETS_TOKEN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { token?: string; expiresAt?: number };
      if (typeof parsed.expiresAt === 'number' && parsed.expiresAt <= Date.now()) {
        persistSheetsToken(null);
        return null;
      }
    }
  } catch {
    // fallback to in-memory token
  }
  return cachedSheetsAccessToken;
}

export async function signOutFirebase() {
  persistSheetsToken(null);
  return signOut(auth);
}

export const ADMIN_EMAIL = 'dcrobles23@gmail.com';

export function isAdminEmail(email?: string | null): boolean {
  return (email || '').toLowerCase() === ADMIN_EMAIL;
}

function sanitizeDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned.length >= 3 ? cleaned : `DOC_${Date.now().toString(36)}`;
}

function ensureDateStr(raw: string): string {
  const s = (raw || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : new Date().toISOString().slice(0, 10);
}

function ensureWeekStr(raw: string, fallbackDate: string): string {
  const s = (raw || '').trim().slice(0, 12);
  if (/^\d{4}-S\d{2}$/.test(s)) return s;
  const d = new Date(`${fallbackDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '2026-S50';
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-S${String(weekNo).padStart(2, '0')}`;
}

function coerceTemplateCompliance(val: unknown): TemplateCompliance {
  if (val === 'Parcial' || val === 'No Cumple' || val === 'Cumple') return val;
  const s = String(val ?? '').toLowerCase();
  if (s.includes('parcial')) return 'Parcial';
  if (s.includes('no')) return 'No Cumple';
  return 'Cumple';
}

function coerceSpellingQuality(val: unknown): SpellingQuality {
  if (val === 'Cumple' || val === 'Con Observaciones' || val === 'No Cumple') return val;
  const s = String(val ?? '').toLowerCase();
  if (s.includes('observ')) return 'Con Observaciones';
  if (s.includes('no')) return 'No Cumple';
  return 'Cumple';
}

function coerceEvidenceStatus(val: unknown): EvidenceStatus {
  if (val === 'Sí' || val === 'No' || val === 'N/A') return val;
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'no') return 'No';
  if (s === 'n/a' || s === 'na') return 'N/A';
  return 'Sí';
}

function coerceTicketStatus(val: unknown): TicketStatus {
  if (val === 'Abierto' || val === 'En espera' || val === 'Cerrado') return val;
  const s = String(val ?? '').toLowerCase();
  if (s.includes('abierto')) return 'Abierto';
  if (s.includes('espera')) return 'En espera';
  return 'Cerrado';
}

function coerceSourceType(val: unknown): AuditSourceType {
  if (
    val === 'manual' ||
    val === 'csv_excel' ||
    val === 'report_ai' ||
    val === 'screenshot_ai' ||
    val === 'demo_seed'
  ) {
    return val;
  }
  return 'manual';
}

function coerceActionStatus(val: unknown): ActionStatus {
  if (val === 'Pendiente' || val === 'En Proceso' || val === 'Cerrada') return val;
  const s = String(val ?? '').toLowerCase();
  if (s.includes('proceso')) return 'En Proceso';
  if (s.includes('cerrad')) return 'Cerrada';
  return 'Pendiente';
}

function clampOptionalMinutes(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(1440, value));
}

function clampQualityScore(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, num));
}

function coerceReportFormat(
  value: unknown
): 'csv_excel' | 'ai_report' | 'ai_screenshot' {
  if (value === 'csv_excel' || value === 'ai_report' || value === 'ai_screenshot') {
    return value;
  }
  return 'ai_report';
}

function toTicketMutableFields(ticket: AuditTicket, docId: string) {
  const fecha = ensureDateStr(ticket.Fecha_Auditoria);
  const ticketIdClean = (ticket.Ticket_ID || '').trim().slice(0, 40);
  const sitioClean = (ticket.Sitio_Regional || '').trim().slice(0, 100);
  const frente = ticket.Frente === 'Soporte en Sitio' ? 'Soporte en Sitio' : 'Mesa de Ayuda';
  const analistaClean =
    frente === 'Mesa de Ayuda' ? canonicalizePersonName(ticket.Analista_MDA || '') : 'N/A';
  const tecnicoClean =
    frente === 'Soporte en Sitio' ? canonicalizePersonName(ticket.Tecnico_Sitio || '') : 'N/A';

  return {
    ID_Registro: docId,
    Fecha_Auditoria: fecha,
    Semana_Periodo: ensureWeekStr(ticket.Semana_Periodo, fecha),
    Ticket_ID: ticketIdClean.length >= 2 ? ticketIdClean : 'INC-000',
    Sitio_Regional: sitioClean.length >= 2 ? sitioClean : 'Sede Central',
    Frente: frente,
    Analista_MDA: analistaClean.slice(0, 100),
    Hora_Recepcion: (ticket.Hora_Recepcion || '').slice(0, 8),
    Hora_Escalamiento_MDA: (ticket.Hora_Escalamiento_MDA || '').slice(0, 8),
    Minutos_Escalamiento: clampOptionalMinutes(ticket.Minutos_Escalamiento),
    Cumple_MDA_15m:
      typeof ticket.Cumple_MDA_15m === 'boolean' ? ticket.Cumple_MDA_15m : null,
    Tecnico_Sitio: tecnicoClean.slice(0, 100),
    Hora_Primera_Nota_Sitio: (ticket.Hora_Primera_Nota_Sitio || '').slice(0, 8),
    Minutos_Respuesta_Sitio: clampOptionalMinutes(ticket.Minutos_Respuesta_Sitio),
    Cumple_Sitio_1h:
      typeof ticket.Cumple_Sitio_1h === 'boolean' ? ticket.Cumple_Sitio_1h : null,
    Uso_Plantilla: coerceTemplateCompliance(ticket.Uso_Plantilla),
    Ortografia_Coherencia: coerceSpellingQuality(ticket.Ortografia_Coherencia),
    Evidencia_Adjunta: coerceEvidenceStatus(ticket.Evidencia_Adjunta),
    Estado_Ticket: coerceTicketStatus(ticket.Estado_Ticket),
    Puntaje_Calidad: clampQualityScore(ticket.Puntaje_Calidad),
    Hallazgo_Detalle: (ticket.Hallazgo_Detalle || '').slice(0, 1500),
    Accion_Recomendada: (ticket.Accion_Recomendada || '').slice(0, 1500),
    sourceType: coerceSourceType(ticket.sourceType),
    generatedTemplate: (ticket.generatedTemplate || '').slice(0, 4000),
  };
}

function toTicketCreatePayload(ticket: AuditTicket, docId: string, uid: string) {
  return {
    ...toTicketMutableFields(ticket, docId),
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function toActionPlanMutableFields(plan: ActionPlan, docId: string) {
  const fechaCreacion = ensureDateStr(plan.Fecha_Creacion);
  const hallazgo = (plan.Hallazgo_Asociado || '').trim().slice(0, 1000);
  const accion = (plan.Accion_Correctiva || '').trim().slice(0, 1000);
  const responsable = canonicalizePersonName(plan.Responsable || '').trim().slice(0, 120);
  return {
    ID_Accion: docId,
    Fecha_Creacion: fechaCreacion,
    Semana_Periodo: ensureWeekStr(plan.Semana_Periodo, fechaCreacion),
    Frente: plan.Frente === 'Soporte en Sitio' ? 'Soporte en Sitio' : 'Mesa de Ayuda',
    Hallazgo_Asociado: hallazgo || 'Hallazgo operativo',
    Accion_Correctiva: accion || 'Acción correctiva',
    Responsable: responsable || 'Coordinador TI',
    Fecha_Compromiso: ensureDateStr(plan.Fecha_Compromiso),
    Estado_Accion: coerceActionStatus(plan.Estado_Accion),
  };
}

function toActionPlanCreatePayload(plan: ActionPlan, docId: string, uid: string) {
  return {
    ...toActionPlanMutableFields(plan, docId),
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

async function fetchExistingStatuses(
  collectionPath: string,
  uid: string,
  statusField: string,
  maxDocs: number
): Promise<Map<string, string>> {
  const isAdmin = isAdminEmail(auth.currentUser?.email);
  const colRef = collection(db, collectionPath);
  const q = isAdmin
    ? query(colRef, limit(maxDocs))
    : query(colRef, where('ownerId', '==', uid), limit(maxDocs));
  const snap = await getDocs(q);
  const map = new Map<string, string>();
  snap.docs.forEach((d) => {
    const val = d.data()?.[statusField];
    map.set(d.id, typeof val === 'string' ? val : '');
  });
  return map;
}

export function subscribeUserTickets(
  uid: string,
  onData: (rows: AuditTicket[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'audit_tickets';
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AuditTicket[] = snap.docs.map((d) => {
        const data = d.data();
        const frente = data.Frente === 'Soporte en Sitio' ? 'Soporte en Sitio' : 'Mesa de Ayuda';
        return {
          ID_Registro: String(data.ID_Registro || d.id),
          Fecha_Auditoria: String(data.Fecha_Auditoria || ''),
          Semana_Periodo: String(data.Semana_Periodo || ''),
          Ticket_ID: String(data.Ticket_ID || ''),
          Sitio_Regional: String(data.Sitio_Regional || ''),
          Frente: frente,
          Analista_MDA:
            frente === 'Mesa de Ayuda'
              ? canonicalizePersonName(String(data.Analista_MDA || ''))
              : 'N/A',
          Hora_Recepcion: String(data.Hora_Recepcion || ''),
          Hora_Escalamiento_MDA: String(data.Hora_Escalamiento_MDA || ''),
          Minutos_Escalamiento:
            typeof data.Minutos_Escalamiento === 'number' ? data.Minutos_Escalamiento : null,
          Cumple_MDA_15m:
            typeof data.Cumple_MDA_15m === 'boolean' ? data.Cumple_MDA_15m : null,
          Tecnico_Sitio:
            frente === 'Soporte en Sitio'
              ? canonicalizePersonName(String(data.Tecnico_Sitio || ''))
              : 'N/A',
          Hora_Primera_Nota_Sitio: String(data.Hora_Primera_Nota_Sitio || ''),
          Minutos_Respuesta_Sitio:
            typeof data.Minutos_Respuesta_Sitio === 'number' ? data.Minutos_Respuesta_Sitio : null,
          Cumple_Sitio_1h:
            typeof data.Cumple_Sitio_1h === 'boolean' ? data.Cumple_Sitio_1h : null,
          Uso_Plantilla: data.Uso_Plantilla || 'Cumple',
          Ortografia_Coherencia: data.Ortografia_Coherencia || 'Cumple',
          Evidencia_Adjunta: data.Evidencia_Adjunta || 'Sí',
          Estado_Ticket: data.Estado_Ticket || 'Cerrado',
          Puntaje_Calidad: Number(data.Puntaje_Calidad || 0),
          Hallazgo_Detalle: String(data.Hallazgo_Detalle || ''),
          Accion_Recomendada: String(data.Accion_Recomendada || ''),
          sourceType: data.sourceType || 'manual',
          generatedTemplate: String(data.generatedTemplate || ''),
        };
      });
      items.sort((a, b) => b.Fecha_Auditoria.localeCompare(a.Fecha_Auditoria));
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeUserActionPlans(
  uid: string,
  onData: (rows: ActionPlan[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'action_plans';
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: ActionPlan[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          ID_Accion: String(data.ID_Accion || d.id),
          Fecha_Creacion: String(data.Fecha_Creacion || ''),
          Semana_Periodo: String(data.Semana_Periodo || ''),
          Frente: data.Frente === 'Soporte en Sitio' ? 'Soporte en Sitio' : 'Mesa de Ayuda',
          Hallazgo_Asociado: String(data.Hallazgo_Asociado || ''),
          Accion_Correctiva: String(data.Accion_Correctiva || ''),
          Responsable: String(data.Responsable || ''),
          Fecha_Compromiso: String(data.Fecha_Compromiso || ''),
          Estado_Accion: data.Estado_Accion || 'Pendiente',
        };
      });
      items.sort((a, b) => b.Fecha_Creacion.localeCompare(a.Fecha_Creacion));
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeUserReports(
  uid: string,
  onData: (rows: IngestedReport[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'ingested_reports';
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: IngestedReport[] = snap.docs.map((d) => {
        const data = d.data();
        const ts = data.createdAt?.toDate ? data.createdAt.toDate().toISOString().slice(0, 10) : '';
        return {
          ID_Informe: String(data.ID_Informe || d.id),
          fileName: String(data.fileName || ''),
          sourceFormat: data.sourceFormat || 'ai_report',
          executiveSummary: String(data.executiveSummary || ''),
          ticketsCount: Number(data.ticketsCount || 0),
          plansCount: Number(data.plansCount || 0),
          createdAt: ts,
        };
      });
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveTicketsToFirestore(
  uid: string,
  tickets: AuditTicket[]
): Promise<void> {
  const path = 'audit_tickets';
  try {
    const deduped = new Map<string, AuditTicket>();
    for (const t of tickets) {
      const docId = sanitizeDocId(t.ID_Registro);
      deduped.set(docId, { ...t, ID_Registro: docId });
    }
    const entries = Array.from(deduped.entries());
    if (entries.length === 0) return;

    const existing = await fetchExistingStatuses(path, uid, 'Estado_Ticket', 500);
    const isAdmin = isAdminEmail(auth.currentUser?.email);

    for (let i = 0; i < entries.length; i += 400) {
      const slice = entries.slice(i, i + 400);
      const batch = writeBatch(db);
      let ops = 0;
      for (const [docId, t] of slice) {
        const ref = doc(db, path, docId);
        if (existing.has(docId)) {
          const mutable = toTicketMutableFields(t, docId);
          if (isAdmin) {
            batch.update(ref, {
              ...mutable,
              updatedAt: serverTimestamp(),
            });
            ops++;
          } else if (existing.get(docId) !== 'Cerrado') {
            batch.update(ref, {
              Estado_Ticket: mutable.Estado_Ticket,
              Hallazgo_Detalle: mutable.Hallazgo_Detalle,
              Accion_Recomendada: mutable.Accion_Recomendada,
              updatedAt: serverTimestamp(),
            });
            ops++;
          }
        } else {
          batch.set(ref, toTicketCreatePayload(t, docId, uid));
          ops++;
        }
      }
      if (ops > 0) await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveActionPlansToFirestore(
  uid: string,
  plans: ActionPlan[]
): Promise<void> {
  const path = 'action_plans';
  try {
    const deduped = new Map<string, ActionPlan>();
    for (const p of plans) {
      const docId = sanitizeDocId(p.ID_Accion);
      deduped.set(docId, { ...p, ID_Accion: docId });
    }
    const entries = Array.from(deduped.entries());
    if (entries.length === 0) return;

    const existing = await fetchExistingStatuses(path, uid, 'Estado_Accion', 500);
    const isAdmin = isAdminEmail(auth.currentUser?.email);

    for (let i = 0; i < entries.length; i += 400) {
      const slice = entries.slice(i, i + 400);
      const batch = writeBatch(db);
      let ops = 0;
      for (const [docId, p] of slice) {
        const ref = doc(db, path, docId);
        if (existing.has(docId)) {
          const mutable = toActionPlanMutableFields(p, docId);
          if (isAdmin) {
            batch.update(ref, {
              ...mutable,
              updatedAt: serverTimestamp(),
            });
            ops++;
          } else if (existing.get(docId) !== 'Cerrada') {
            batch.update(ref, {
              Estado_Accion: mutable.Estado_Accion,
              updatedAt: serverTimestamp(),
            });
            ops++;
          }
        } else {
          batch.set(ref, toActionPlanCreatePayload(p, docId, uid));
          ops++;
        }
      }
      if (ops > 0) await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveIngestedReportToFirestore(
  uid: string,
  report: IngestedReport
): Promise<void> {
  const path = 'ingested_reports';
  try {
    const docId = sanitizeDocId(report.ID_Informe);
    const existing = await fetchExistingStatuses(path, uid, 'ID_Informe', 100);
    if (existing.has(docId)) return;

    const ticketsCountNum = Number(report.ticketsCount);
    const plansCountNum = Number(report.plansCount);
    const batch = writeBatch(db);
    batch.set(doc(db, path, docId), {
      ID_Informe: docId,
      fileName: (report.fileName || '').trim().slice(0, 180) || 'Informe',
      sourceFormat: coerceReportFormat(report.sourceFormat),
      executiveSummary: (report.executiveSummary || '').slice(0, 3000),
      ticketsCount: Number.isFinite(ticketsCountNum)
        ? Math.max(0, Math.min(500, ticketsCountNum))
        : 0,
      plansCount: Number.isFinite(plansCountNum)
        ? Math.max(0, Math.min(500, plansCountNum))
        : 0,
      ownerId: uid,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTicketStatusInFirestore(
  idRegistro: string,
  status: TicketStatus
): Promise<void> {
  const docId = sanitizeDocId(idRegistro);
  const path = `audit_tickets/${docId}`;
  try {
    await updateDoc(doc(db, 'audit_tickets', docId), {
      Estado_Ticket: status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateActionStatusInFirestore(
  idAccion: string,
  status: ActionStatus
): Promise<void> {
  const docId = sanitizeDocId(idAccion);
  const path = `action_plans/${docId}`;
  try {
    await updateDoc(doc(db, 'action_plans', docId), {
      Estado_Accion: status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
