import type { ActionPlan, AuditTicket } from '../utils/itsmAnalytics';
import { canonicalizePersonName } from '../data/teamDirectory';

export class SheetsAuthError extends Error {
  constructor(message = 'La autorización de Google Sheets expiró. Vuelve a conectar para sincronizar.') {
    super(message);
    this.name = 'SheetsAuthError';
  }
}

export const SPREADSHEET_TITLE = 'BD_Monitoreo_Calidad';
export const WS_AUDITORIA = 'Auditoria_Tickets';
export const WS_PLAN_ACCION = 'Plan_Accion';

export const AUDITORIA_HEADERS = [
  'ID_Registro',
  'Fecha_Auditoria',
  'Semana_Periodo',
  'Ticket_ID',
  'Sitio_Regional',
  'Frente',
  'Analista_MDA',
  'Hora_Recepcion',
  'Hora_Escalamiento_MDA',
  'Minutos_Escalamiento',
  'Cumple_MDA_15m',
  'Tecnico_Sitio',
  'Hora_Primera_Nota_Sitio',
  'Minutos_Respuesta_Sitio',
  'Cumple_Sitio_1h',
  'Uso_Plantilla',
  'Ortografia_Coherencia',
  'Evidencia_Adjunta',
  'Estado_Ticket',
  'Puntaje_Calidad',
  'Hallazgo_Detalle',
  'Accion_Recomendada',
  'Plantilla_Generada',
] as const;

export const PLAN_ACCION_HEADERS = [
  'ID_Accion',
  'Fecha_Creacion',
  'Semana_Periodo',
  'Frente',
  'Hallazgo_Asociado',
  'Accion_Correctiva',
  'Responsable',
  'Fecha_Compromiso',
  'Estado_Accion',
] as const;

export interface LinkedGoogleSheet {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
}

function buildAuthHeaders(token: string, json = false): HeadersInit {
  return json
    ? {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      }
    : {
        Authorization: `Bearer ${token}`,
      };
}

export function extractSpreadsheetIdFromInput(rawInput: string): string | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match?.[1]) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

async function ensureRequiredTabs(token: string, spreadsheetId: string): Promise<string> {
  const metaResp = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,properties.title,sheets.properties(sheetId,title)`,
    { headers: buildAuthHeaders(token) }
  );
  if (metaResp.status === 401) {
    throw new SheetsAuthError();
  }
  if (!metaResp.ok) {
    const errBody = await metaResp.json().catch(() => ({}));
    throw new Error(
      errBody?.error?.message || `No se pudo acceder a la hoja (${metaResp.status}).`
    );
  }
  const meta = await metaResp.json();
  const title = meta?.properties?.title || SPREADSHEET_TITLE;
  const existingTitles = new Set<string>(
    (meta?.sheets || []).map((s: { properties?: { title?: string } }) => s.properties?.title || '')
  );

  const requests: Record<string, unknown>[] = [];
  if (!existingTitles.has(WS_AUDITORIA)) {
    requests.push({ addSheet: { properties: { title: WS_AUDITORIA } } });
  }
  if (!existingTitles.has(WS_PLAN_ACCION)) {
    requests.push({ addSheet: { properties: { title: WS_PLAN_ACCION } } });
  }

  if (requests.length > 0) {
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: buildAuthHeaders(token, true),
        body: JSON.stringify({ requests }),
      }
    );
  }

  // Ensure row 1 headers exist on both tabs
  const [audHResp, planHResp] = await Promise.all([
    fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_AUDITORIA}!A1:W1`)}`,
      { headers: buildAuthHeaders(token) }
    ),
    fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_PLAN_ACCION}!A1:I1`)}`,
      { headers: buildAuthHeaders(token) }
    ),
  ]);

  const audH = await audHResp.json().catch(() => ({}));
  if (!Array.isArray(audH?.values) || audH.values.length === 0) {
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_AUDITORIA}!A1:W1`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: buildAuthHeaders(token, true),
        body: JSON.stringify({ values: [Array.from(AUDITORIA_HEADERS)] }),
      }
    );
  }

  const planH = await planHResp.json().catch(() => ({}));
  if (!Array.isArray(planH?.values) || planH.values.length === 0) {
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_PLAN_ACCION}!A1:I1`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: buildAuthHeaders(token, true),
        body: JSON.stringify({ values: [Array.from(PLAN_ACCION_HEADERS)] }),
      }
    );
  }

  return title;
}

export async function findOrCreateBdMonitoreoSpreadsheet(
  token: string,
  preferredSpreadsheetIdOrUrl?: string
): Promise<LinkedGoogleSheet & { created: boolean }> {
  const preferredId = preferredSpreadsheetIdOrUrl
    ? extractSpreadsheetIdFromInput(preferredSpreadsheetIdOrUrl)
    : null;

  if (preferredId) {
    const title = await ensureRequiredTabs(token, preferredId);
    return {
      spreadsheetId: preferredId,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${preferredId}/edit`,
      title,
      created: false,
    };
  }

  // Search app-created spreadsheets named BD_Monitoreo_Calidad via Drive drive.file scope
  const searchQuery = encodeURIComponent(
    `name='${SPREADSHEET_TITLE}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`
  );
  const driveResp = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${searchQuery}&fields=files(id,name)&pageSize=5`,
    { headers: buildAuthHeaders(token) }
  );
  if (driveResp.ok) {
    const driveData = await driveResp.json();
    const match = driveData?.files?.[0];
    if (match?.id) {
      const title = await ensureRequiredTabs(token, match.id);
      return {
        spreadsheetId: match.id,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${match.id}/edit`,
        title,
        created: false,
      };
    }
  }

  // Create BD_Monitoreo_Calidad with both required tabs
  const createResp = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: buildAuthHeaders(token, true),
    body: JSON.stringify({
      properties: { title: SPREADSHEET_TITLE, locale: 'es_CO' },
      sheets: [
        { properties: { title: WS_AUDITORIA, gridProperties: { frozenRowCount: 1 } } },
        { properties: { title: WS_PLAN_ACCION, gridProperties: { frozenRowCount: 1 } } },
      ],
    }),
  });
  if (!createResp.ok) {
    const errBody = await createResp.json().catch(() => ({}));
    throw new Error(
      errBody?.error?.message || `Error al crear la hoja ${SPREADSHEET_TITLE} (${createResp.status}).`
    );
  }
  const created = await createResp.json();
  const spreadsheetId = String(created.spreadsheetId);
  await ensureRequiredTabs(token, spreadsheetId);

  return {
    spreadsheetId,
    spreadsheetUrl:
      created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    title: SPREADSHEET_TITLE,
    created: true,
  };
}

function ticketToSheetRow(t: AuditTicket): (string | number | boolean)[] {
  return [
    t.ID_Registro,
    t.Fecha_Auditoria,
    t.Semana_Periodo,
    t.Ticket_ID,
    t.Sitio_Regional,
    t.Frente,
    t.Analista_MDA,
    t.Hora_Recepcion,
    t.Hora_Escalamiento_MDA,
    t.Minutos_Escalamiento ?? '',
    t.Cumple_MDA_15m === null ? '' : t.Cumple_MDA_15m,
    t.Tecnico_Sitio,
    t.Hora_Primera_Nota_Sitio,
    t.Minutos_Respuesta_Sitio ?? '',
    t.Cumple_Sitio_1h === null ? '' : t.Cumple_Sitio_1h,
    t.Uso_Plantilla,
    t.Ortografia_Coherencia,
    t.Evidencia_Adjunta,
    t.Estado_Ticket,
    t.Puntaje_Calidad,
    t.Hallazgo_Detalle,
    t.Accion_Recomendada,
    t.generatedTemplate || '',
  ];
}

function planToSheetRow(p: ActionPlan): (string | number | boolean)[] {
  return [
    p.ID_Accion,
    p.Fecha_Creacion,
    p.Semana_Periodo,
    p.Frente,
    p.Hallazgo_Asociado,
    p.Accion_Correctiva,
    p.Responsable,
    p.Fecha_Compromiso,
    p.Estado_Accion,
  ];
}

export async function syncDataToGoogleSheet(
  token: string,
  spreadsheetId: string,
  tickets: AuditTicket[],
  actionPlans: ActionPlan[]
): Promise<{ ticketsSynced: number; plansSynced: number }> {
  await ensureRequiredTabs(token, spreadsheetId);

  const ticketValues = [
    Array.from(AUDITORIA_HEADERS),
    ...tickets.map(ticketToSheetRow),
  ];
  const planValues = [
    Array.from(PLAN_ACCION_HEADERS),
    ...actionPlans.map(planToSheetRow),
  ];

  // Clear existing ranges first so stale rows don't remain
  await Promise.all([
    fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_AUDITORIA}!A1:W2000`)}:clear`,
      { method: 'POST', headers: buildAuthHeaders(token, true) }
    ),
    fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_PLAN_ACCION}!A1:I1000`)}:clear`,
      { method: 'POST', headers: buildAuthHeaders(token, true) }
    ),
  ]);

  const [audPut, planPut] = await Promise.all([
    fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_AUDITORIA}!A1`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: buildAuthHeaders(token, true),
        body: JSON.stringify({ values: ticketValues }),
      }
    ),
    fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_PLAN_ACCION}!A1`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: buildAuthHeaders(token, true),
        body: JSON.stringify({ values: planValues }),
      }
    ),
  ]);

  if (audPut.status === 401 || planPut.status === 401) {
    throw new SheetsAuthError();
  }
  if (!audPut.ok || !planPut.ok) {
    throw new Error('No se pudieron escribir todos los registros en Google Sheets.');
  }

  return {
    ticketsSynced: tickets.length,
    plansSynced: actionPlans.length,
  };
}

function parseBoolCell(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'true' || s === 'verdadero' || s === 'sí' || s === 'si' || s === '1') return true;
  if (s === 'false' || s === 'falso' || s === 'no' || s === '0') return false;
  return null;
}

export async function readDataFromGoogleSheet(
  token: string,
  spreadsheetId: string
): Promise<{ tickets: AuditTicket[]; actionPlans: ActionPlan[] }> {
  await ensureRequiredTabs(token, spreadsheetId);

  const [audResp, planResp] = await Promise.all([
    fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_AUDITORIA}!A1:W1000`)}`,
      { headers: buildAuthHeaders(token) }
    ),
    fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(`${WS_PLAN_ACCION}!A1:I500`)}`,
      { headers: buildAuthHeaders(token) }
    ),
  ]);

  if (audResp.status === 401 || planResp.status === 401) {
    throw new SheetsAuthError();
  }
  if (!audResp.ok || !planResp.ok) {
    throw new Error('No se pudieron leer los datos desde Google Sheets.');
  }

  const audJson = await audResp.json();
  const planJson = await planResp.json();

  const audRows: string[][] = Array.isArray(audJson?.values) ? audJson.values : [];
  const planRows: string[][] = Array.isArray(planJson?.values) ? planJson.values : [];

  const tickets: AuditTicket[] = audRows.slice(1).filter((r) => r.length >= 4 && r[0]).map((r) => {
    const frente = String(r[5]) === 'Soporte en Sitio' ? 'Soporte en Sitio' : 'Mesa de Ayuda';
    const rawMda = String(r[6] || 'N/A');
    const rawSitio = String(r[11] || 'N/A');
    return {
      ID_Registro: String(r[0] || ''),
      Fecha_Auditoria: String(r[1] || ''),
      Semana_Periodo: String(r[2] || ''),
      Ticket_ID: String(r[3] || ''),
      Sitio_Regional: String(r[4] || ''),
      Frente: frente,
      Analista_MDA: frente === 'Mesa de Ayuda' ? canonicalizePersonName(rawMda) : 'N/A',
      Hora_Recepcion: String(r[7] || ''),
      Hora_Escalamiento_MDA: String(r[8] || ''),
      Minutos_Escalamiento: r[9] !== undefined && r[9] !== '' ? Number(r[9]) : null,
      Cumple_MDA_15m: parseBoolCell(r[10]),
      Tecnico_Sitio: frente === 'Soporte en Sitio' ? canonicalizePersonName(rawSitio) : 'N/A',
      Hora_Primera_Nota_Sitio: String(r[12] || ''),
      Minutos_Respuesta_Sitio: r[13] !== undefined && r[13] !== '' ? Number(r[13]) : null,
      Cumple_Sitio_1h: parseBoolCell(r[14]),
      Uso_Plantilla: (r[15] as AuditTicket['Uso_Plantilla']) || 'Cumple',
      Ortografia_Coherencia: (r[16] as AuditTicket['Ortografia_Coherencia']) || 'Cumple',
      Evidencia_Adjunta: (r[17] as AuditTicket['Evidencia_Adjunta']) || 'Sí',
      Estado_Ticket: (r[18] as AuditTicket['Estado_Ticket']) || 'Cerrado',
      Puntaje_Calidad: Number(r[19] || 0),
      Hallazgo_Detalle: String(r[20] || ''),
      Accion_Recomendada: String(r[21] || ''),
      generatedTemplate: String(r[22] || ''),
    };
  });

  const actionPlans: ActionPlan[] = planRows.slice(1).filter((r) => r.length >= 4 && r[0]).map((r) => ({
    ID_Accion: String(r[0] || ''),
    Fecha_Creacion: String(r[1] || ''),
    Semana_Periodo: String(r[2] || ''),
    Frente: String(r[3]) === 'Soporte en Sitio' ? 'Soporte en Sitio' : 'Mesa de Ayuda',
    Hallazgo_Asociado: String(r[4] || ''),
    Accion_Correctiva: String(r[5] || ''),
    Responsable: String(r[6] || ''),
    Fecha_Compromiso: String(r[7] || ''),
    Estado_Accion: (r[8] as ActionPlan['Estado_Accion']) || 'Pendiente',
  }));

  return { tickets, actionPlans };
}
