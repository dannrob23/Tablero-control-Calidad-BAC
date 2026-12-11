import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import appPyRaw from '../../app.py?raw';
import requirementsRaw from '../../requirements.txt?raw';
import secretsTomlRaw from '../../.streamlit/secrets.toml.example?raw';
import deployGuideRaw from '../../STREAMLIT_DEPLOY.md?raw';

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
      'Código completo modular con gspread, @st.cache_data(ttl=60), auto-creación de encabezados en BD_Monitoreo_Calidad, 4 vistas y exportación Excel.',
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

export const StreamlitKitView: React.FC = () => {
  const [selected, setSelected] = useState<KitFileKey>('app.py');
  const [copied, setCopied] = useState(false);

  const activeFile = KIT_FILES.find((f) => f.key === selected) || KIT_FILES[0];

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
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
