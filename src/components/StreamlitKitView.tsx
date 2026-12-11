import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import appPyRaw from '../../app.py?raw';
import requirementsRaw from '../../requirements.txt?raw';
import secretsTomlRaw from '../../.streamlit/secrets.toml.example?raw';
import deployGuideRaw from '../../STREAMLIT_DEPLOY.md?raw';
import type { LinkedGoogleSheet } from '../services/googleSheetsClient';

type KitFileKey = 'app.py' | 'requirements.txt' | 'secrets.toml' | 'deploy.md';

const KIT_FILES: {
  key: KitFileKey;
  title: string;
  filename: string;
  description: string;
  content: string;
}[] = [
  {
    key: 'app.py',
    title: 'app.py',
    filename: 'app.py',
    description:
      'Código completo modular con gspread, @st.cache_data(ttl=60), conector interactivo Google Sheets en barra lateral y exportación PDF/Word/Excel.',
    content: appPyRaw,
  },
  {
    key: 'requirements.txt',
    title: 'requirements.txt',
    filename: 'requirements.txt',
    description: 'Dependencias compatibles para Streamlit Community Cloud.',
    content: requirementsRaw,
  },
  {
    key: 'secrets.toml',
    title: 'secrets.toml',
    filename: 'secrets.toml',
    description:
      'Plantilla exacta para configurar credenciales Service Account en Streamlit Cloud (App Settings > Secrets).',
    content: secretsTomlRaw,
  },
  {
    key: 'deploy.md',
    title: 'Guía Deploy',
    filename: 'STREAMLIT_DEPLOY.md',
    description:
      'Pasos para habilitar Google Sheets/Drive API, compartir BD_Monitoreo_Calidad con client_email y desplegar.',
    content: deployGuideRaw,
  },
];

interface StreamlitKitViewProps {
  linkedSheet: LinkedGoogleSheet | null;
  sheetBusy: boolean;
  sheetNotice: string | null;
  ticketsCount: number;
  plansCount: number;
  onConnectOrCreateSheet: (preferredIdOrUrl?: string) => Promise<void> | void;
  onRequestSyncToSheet: () => void;
  onPullFromSheet: () => Promise<void> | void;
}

export const StreamlitKitView: React.FC<StreamlitKitViewProps> = ({
  linkedSheet,
  sheetBusy,
  sheetNotice,
  ticketsCount,
  plansCount,
  onConnectOrCreateSheet,
  onRequestSyncToSheet,
  onPullFromSheet,
}) => {
  const [selected, setSelected] = useState<KitFileKey>('app.py');
  const [copied, setCopied] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [customSheetInput, setCustomSheetInput] = useState('');

  const activeFile = KIT_FILES.find((f) => f.key === selected) || KIT_FILES[0];

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleCopySheetIdBlock = async () => {
    if (!linkedSheet) return;
    await navigator.clipboard.writeText(
      `[google_sheets]\nspreadsheet_id = "${linkedSheet.spreadsheetId}"`
    );
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Live Google Sheets Provisioning & Sync Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-[#0f2942] flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-700 shrink-0" />
              Persistencia Real en Google Sheets (BD_Monitoreo_Calidad)
            </h2>
            <p className="text-xs text-slate-600">
              Crea o vincula directamente tu hoja <span className="font-semibold">BD_Monitoreo_Calidad</span> en Google Drive con las pestañas{' '}
              <span className="font-mono text-[#1e3a8a]">Auditoria_Tickets</span> y{' '}
              <span className="font-mono text-[#1e3a8a]">Plan_Accion</span> para compartir la base entre esta aplicación y tu tablero en Streamlit.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={sheetBusy}
              onClick={() => onConnectOrCreateSheet(customSheetInput.trim() || undefined)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50 shadow-xs disabled:opacity-50 whitespace-nowrap"
            >
              {sheetBusy ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#1d4ed8]" />
              ) : (
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
              )}
              <span>
                {linkedSheet ? 'Reconectar / Cambiar Hoja' : 'Conectar y Crear BD_Monitoreo_Calidad'}
              </span>
            </button>

            {linkedSheet && (
              <>
                <button
                  type="button"
                  disabled={sheetBusy}
                  onClick={onRequestSyncToSheet}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a] disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Guardar en Sheets ({ticketsCount} tk · {plansCount} pa)
                </button>
                <button
                  type="button"
                  disabled={sheetBusy}
                  onClick={onPullFromSheet}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Leer desde Sheets
                </button>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-7 flex items-center gap-2">
            <Link2 className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={customSheetInput}
              onChange={(e) => setCustomSheetInput(e.target.value)}
              placeholder="Opcional: pega aquí el enlace o ID de un Google Sheet existente..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
            />
          </div>

          {linkedSheet && (
            <div className="lg:col-span-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-emerald-900 truncate">
                  {linkedSheet.title}
                </div>
                <div className="font-mono text-[11px] text-emerald-800 truncate">
                  ID: {linkedSheet.spreadsheetId}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleCopySheetIdBlock}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100"
                >
                  {copiedSecret ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedSecret ? 'Copiado' : 'Copiar ID Secrets'}
                </button>
                <a
                  href={linkedSheet.spreadsheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 text-white hover:bg-emerald-800"
                >
                  <ExternalLink className="w-3 h-3" />
                  Abrir
                </a>
              </div>
            </div>
          )}
        </div>

        {sheetNotice && (
          <div
            role="status"
            className="text-xs text-[#1e3a8a] bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2"
          >
            {sheetNotice}
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Kit de Despliegue: GitHub + Streamlit Community Cloud + Google Sheets
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Repo destino:{' '}
            <span className="font-mono text-[#1e3a8a]">
              github.com/dannrob23/Tablero-control-Calidad-BAC
            </span>{' '}
            · Persistencia automática en Google Sheets (BD_Monitoreo_Calidad) + exportación PDF/Word
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Archivos del kit Streamlit"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
        >
          {KIT_FILES.map((file) => (
            <button
              key={file.key}
              type="button"
              role="tab"
              aria-selected={selected === file.key}
              onClick={() => setSelected(file.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                selected === file.key
                  ? 'bg-white text-[#1e3a8a] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {file.title}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-slate-50/60">
          <div className="text-xs text-slate-600">{activeFile.description}</div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiado' : 'Copiar código'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar {activeFile.filename}
            </button>
          </div>
        </div>

        <pre className="p-5 text-xs font-mono text-slate-800 bg-slate-50/40 overflow-x-auto max-h-[560px] leading-relaxed">
          <code>{activeFile.content}</code>
        </pre>
      </div>
    </div>
  );
};
