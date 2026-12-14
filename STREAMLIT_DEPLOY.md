# Guía Rápida de Despliegue: Streamlit Community Cloud + Persistencia en GitHub

Ya no necesitas configurar Google Cloud Console ni descargar archivos JSON. Toda la base operativa se guarda directamente en tu repositorio de GitHub (`data/auditoria_tickets.csv` y `data/plan_accion.csv`).

## 1. Crear o reutilizar un Token de GitHub (1 minuto)
1. Entra a GitHub → **Settings → Developer settings → Personal access tokens → Tokens (classic)** (`github.com/settings/tokens`).
2. Haz clic en **Generate new token (classic)**, dale un nombre (ej. `streamlit-calidad-bac`) y marca únicamente el permiso **`repo`**.
3. Copia el token generado (`ghp_...`).

## 2. Pegar los Secrets en Streamlit Community Cloud
1. Entra a tu app en Streamlit (`share.streamlit.io`), abre **Gestionar la aplicación** (abajo a la derecha) → **Settings → Secrets**.
2. Pega estas líneas reemplazando tus claves (`DEEPSEEK_API_KEY` para informes/PDFs de texto; opcionalmente `GEMINI_API_KEY` si además subirás pantallazos PNG/JPG):
   ```toml
   DEEPSEEK_API_KEY = "PEGA_AQUI_TU_DEEPSEEK_API_KEY"
   GITHUB_TOKEN = "TU_TOKEN_DE_GITHUB"
   GITHUB_REPO = "dannrob23/Tablero-control-Calidad-BAC"
   GITHUB_BRANCH = "main"
   ```
3. Haz clic en **Save** y luego en **Reboot app**.

¡Listo! Cada auditoría de PDF, informe, carga masiva o actualización de plan de acción se guardará automáticamente como un commit en `data/auditoria_tickets.csv` y `data/plan_accion.csv` dentro de tu repositorio de GitHub.
