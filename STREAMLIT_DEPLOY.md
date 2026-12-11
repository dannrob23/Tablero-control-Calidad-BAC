# Guía de Despliegue: Dashboard de Calidad y ANS TI en Streamlit Community Cloud + Google Sheets

## 1. Crear Cuenta de Servicio (Service Account) en Google Cloud
1. Ingresa a [Google Cloud Console](https://console.cloud.google.com/) y crea o selecciona tu proyecto.
2. Habilita las dos APIs necesarias en **APIs y servicios > Biblioteca**:
   - **Google Sheets API**
   - **Google Drive API**
3. Ve a **APIs y servicios > Credenciales > Crear credenciales > Cuenta de servicio**.
4. Asígnale un nombre (ej. `streamlit-calidad-bot`) y crea la cuenta.
5. En la pestaña **Claves** de la cuenta creada, haz clic en **Agregar clave > Crear clave nueva > JSON** y descarga el archivo `.json`.

## 2. Preparar y Compartir la Hoja de Cálculo `BD_Monitoreo_Calidad`
1. Ingresa a Google Sheets y crea una hoja de cálculo llamada exactamente **`BD_Monitoreo_Calidad`**.
2. No necesitas crear los encabezados manualmente: al iniciar por primera vez, `app.py` creará o inicializará automáticamente las pestañas **`Auditoria_Tickets`** y **`Plan_Accion`** con todas sus columnas (incluyendo `Plantilla_Generada`).
3. Haz clic en el botón **Compartir** (esquina superior derecha del Google Sheet).
4. Copia el valor exacto de **`client_email`** dentro del JSON descargado (por ejemplo: `streamlit-calidad-bot@mi-proyecto.iam.gserviceaccount.com`).
5. Pega ese correo en el diálogo de compartir, selecciona el rol **Editor**, desmarca *Notificar a los usuarios* y confirma el acceso.

## 3. Subir a GitHub y Desplegar en Streamlit Community Cloud
1. Conecta este repositorio local con tu repositorio en GitHub (`https://github.com/dannrob23/Tablero-control-Calidad-BAC.git`) y sube la rama `main`:
   ```bash
   git push -u origin main
   ```
   *(Nunca subas `.streamlit/secrets.toml` ni archivos `.env` reales).*
2. Ingresa a [share.streamlit.io](https://share.streamlit.io/), haz clic en **New app**, selecciona `dannrob23/Tablero-control-Calidad-BAC`, rama `main` y archivo principal **`app.py`**.
3. Antes o después del primer arranque, ve a **App Settings > Secrets** y pega el contenido de `.streamlit/secrets.toml.example` reemplazando:
   - `GEMINI_API_KEY`: tu clave de Gemini API (necesaria para auditar PDFs consolidados, pantallazos e informes).
   - `[gcp_service_account]`: los valores de tu JSON de Service Account (manteniendo los `\n` dentro de `private_key`) para garantizar la persistencia en **`BD_Monitoreo_Calidad`** en Google Sheets.
4. Guarda los secretos y reinicia la aplicación (`Reboot app`). La aplicación persistirá todas las auditorías y planes de acción directamente en Google Sheets y generará los informes oficiales Colsof + Banco Agrario en **PDF (`.pdf`)**, **Word (`.docx`)** y **Excel (`.xlsx`)**.
