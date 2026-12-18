"""
Dashboard Ejecutivo de Monitoreo de Calidad y ANS (ITSM Mesa de Ayuda / Soporte en Sitio)
========================================================================================
Aplicación Streamlit conectada a Google Sheets ('BD_Monitoreo_Calidad')
para auditar la calidad operativa de Mesa de Ayuda y Soporte en Sitio.

Autor: Arquitectura TI & Analítica Operativa
Despliegue: GitHub + Streamlit Community Cloud
"""

from __future__ import annotations

import base64
import io
import json
import re
import time as _time
import unicodedata
import uuid
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import gspread
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import requests
import streamlit as st
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor
from fpdf import FPDF
from google import genai
from google.genai import types
from google.oauth2.service_account import Credentials
from gspread.exceptions import APIError, SpreadsheetNotFound, WorksheetNotFound
from PIL import Image

# ==============================================================================
# 1. CONFIGURACIÓN GENERAL Y CONSTANTES DEL SISTEMA
# ==============================================================================

st.set_page_config(
    page_title="Monitoreo de Calidad y ANS | Operaciones TI",
    page_icon="📊",
    layout="wide",
    initial_sidebar_state="expanded",
)

SPREADSHEET_NAME = "BD_Monitoreo_Calidad"
WS_AUDITORIA = "Auditoria_Tickets"
WS_PLAN_ACCION = "Plan_Accion"

GITHUB_DEFAULT_REPO = "dannrob23/Tablero-control-Calidad-BAC"
GITHUB_DEFAULT_BRANCH = "main"
GITHUB_PATH_AUDITORIA = "data/auditoria_tickets.csv"
GITHUB_PATH_PLAN = "data/plan_accion.csv"

BASE_DIR = Path(__file__).resolve().parent
COLSOF_LOGO_PATH = BASE_DIR / "public" / "assets" / "aistudio" / "COLSOF_LOGO_OFICIAL_ac311cd2.png"
AGRARIO_LOGO_PATH = BASE_DIR / "public" / "assets" / "aistudio" / "agrariobac_129000d5.png"

# Umbrales ANS (en minutos)
SLA_MDA_MAX_MIN = 15       # <= 15 minutos
SLA_SITIO_MAX_MIN = 60     # < 60 minutos (< 1 hora)
META_ANS_PCT = 90.0
META_CALIDAD_PTS = 85.0

COLUMNAS_AUDITORIA = [
    "ID_Registro",
    "Fecha_Auditoria",
    "Semana_Periodo",
    "Ticket_ID",
    "Sitio_Regional",
    "Frente",
    "Analista_MDA",
    "Hora_Recepcion",
    "Hora_Escalamiento_MDA",
    "Minutos_Escalamiento",
    "Cumple_MDA_15m",
    "Tecnico_Sitio",
    "Hora_Primera_Nota_Sitio",
    "Minutos_Respuesta_Sitio",
    "Cumple_Sitio_1h",
    "Uso_Plantilla",
    "Ortografia_Coherencia",
    "Evidencia_Adjunta",
    "Estado_Ticket",
    "Puntaje_Calidad",
    "Hallazgo_Detalle",
    "Accion_Recomendada",
    "Plantilla_Generada",
]

COLUMNAS_PLAN_ACCION = [
    "ID_Accion",
    "Fecha_Creacion",
    "Semana_Periodo",
    "Frente",
    "Hallazgo_Asociado",
    "Accion_Correctiva",
    "Responsable",
    "Fecha_Compromiso",
    "Estado_Accion",
]

OPCIONES_FRENTE = ["Mesa de Ayuda", "Soporte en Sitio"]
OPCIONES_PLANTILLA = ["Cumple", "Parcial", "No Cumple"]
OPCIONES_ORTOGRAFIA = ["Cumple", "Con Observaciones", "No Cumple"]
OPCIONES_EVIDENCIA = ["Sí", "No", "N/A"]
OPCIONES_ESTADO_TICKET = ["Abierto", "En espera", "Cerrado"]
OPCIONES_ESTADO_ACCION = ["Pendiente", "En Proceso", "Cerrada"]

PERSONAL_MESA_AYUDA = [
    "Juan Carlos Montoya Hernandez",
    "Heidy Yuliana Castro Lara",
    "Carlos Andres Torres Gordillo",
]

PERSONAL_SOPORTE_SITIO = [
    "Santiago Andres Noel Jimenez",
    "Jesus Alfredo Jimenez",
    "Jean Rafael Piñeros Garavito",
    "Johan Sebastian Moreno Valencia",
    "Jorge Alexander Guio Orozco",
    "David Dabinson Cardenas Amaris",
    "Brayan Duvan Alvarez Vega",
    "Jaider Alejandro Bonilla",
    "Yeison Yamir Ibarguen Leudo",
    "Carlos Miguel Jimenez Serrato",
    "Carlos Andres Bravo Martinez",
    "Diego Alejandro Hernandez Orozco",
    "Victor Alfonso Ulloa Acosta",
    "Carlos Enrique Cuchivaguen Forero",
    "William Fernando Aldana Niño",
    "Andrey Timothy Rodriguez Martinez",
    "Jose Luis Contreras Valera",
    "Mabel Botina Ibarra",
    "Cristian Vargas Rodriguez",
    "Harol Arley Betancur Martinez",
    "Jonathan Felipe Jaraba Chalarca",
    "Cristian Camilo Tobon Gonzalez",
    "Cesar Augusto Porras Moncayo",
    "Yury Elizabeth Rico Hernandez",
    "Milthon Alejandro Hernandez Murcia",
    "Nicolas Guarnizo Cáceres",
    "Miguel Angel Vega Arrieta",
    "Daniel Andres Torres Oviedo",
    "Jimmy Fabien Erazo Cerón",
    "Wilmar Lisandro García Garzón",
]

GUIA_NOMINA_IA = (
    "Mesa de Ayuda: " + ", ".join(PERSONAL_MESA_AYUDA) + ". "
    "Soporte en Sitio: " + ", ".join(PERSONAL_SOPORTE_SITIO) + "."
)

REGLA_DOBLE_FRENTE_IA = (
    "REGLA CRÍTICA DE DOBLE FRENTE: Si un mismo ticket, captura o fila de informe muestra TANTO "
    "el escalamiento/triaje de Mesa de Ayuda (analista MDA o 'MDA Colsof') COMO la primera nota/atención de Soporte en Sitio, "
    "emite DOS registros separados en la lista para ese mismo ticketId: uno con frente='Mesa de Ayuda' "
    "(responsable=Analista MDA y horaRecepcion -> horaAtencion de escalamiento, ANS <= 15 min) y otro con "
    "frente='Soporte en Sitio' (responsable=Técnico Sitio y horaRecepcion/asignación -> horaAtencion primera nota, ANS < 60 min)."
)


_ALIASES_PERSONA = {
    "jhon": "johan",
    "duban": "duvan",
    "jeison": "yeison",
}

_NOMBRES_PLACEHOLDER = {
    "",
    "n a",
    "na",
    "sin asignar",
    "mda colsof",
    "mesa de ayuda",
    "soporte en sitio",
    "colsof",
}


def _normalizar_clave_persona(valor: str) -> str:
    txt = unicodedata.normalize("NFD", str(valor or ""))
    txt = "".join(c for c in txt if unicodedata.category(c) != "Mn").lower()
    txt = re.sub(r"[.,;:/\\_-]+", " ", txt)
    base = re.sub(r"\s+", " ", txt).strip()
    if not base:
        return ""
    return " ".join(_ALIASES_PERSONA.get(tok, tok) for tok in base.split(" "))


def _es_nombre_placeholder(valor: Any) -> bool:
    return _normalizar_clave_persona(str(valor or "")) in _NOMBRES_PLACEHOLDER


def _canonicalizar_persona(nombre: Any, frente: str = "") -> str:
    limpio = re.sub(r"\s+", " ", str(nombre or "")).strip()
    if not limpio or limpio.upper() == "N/A" or limpio == "-":
        return "N/A" if limpio.upper() == "N/A" else (limpio or "N/A")

    clave = _normalizar_clave_persona(limpio)
    if not clave or clave in _NOMBRES_PLACEHOLDER:
        return limpio

    pool = (
        PERSONAL_MESA_AYUDA
        if frente == "Mesa de Ayuda"
        else (PERSONAL_SOPORTE_SITIO if frente == "Soporte en Sitio" else PERSONAL_MESA_AYUDA + PERSONAL_SOPORTE_SITIO)
    )
    if not pool:
        pool = PERSONAL_MESA_AYUDA + PERSONAL_SOPORTE_SITIO

    for cand in pool:
        if _normalizar_clave_persona(cand) == clave:
            return cand

    if len(clave) >= 5:
        sub_hits = [
            cand for cand in pool
            if clave in _normalizar_clave_persona(cand) or _normalizar_clave_persona(cand) in clave
        ]
        if len(sub_hits) == 1:
            return sub_hits[0]

    target_tokens = [t for t in clave.split(" ") if len(t) >= 2]
    if target_tokens:
        scored: List[Tuple[int, int, str]] = []
        for cand in pool:
            cand_tokens = [t for t in _normalizar_clave_persona(cand).split(" ") if len(t) >= 2]
            hits = 0
            for tt in target_tokens:
                if any(
                    ct == tt or (len(tt) >= 4 and len(ct) >= 4 and (ct.startswith(tt) or tt.startswith(ct)))
                    for ct in cand_tokens
                ):
                    hits += 1
            if hits > 0:
                scored.append((hits, -len(cand_tokens), cand))

        if scored:
            if len(target_tokens) >= 2:
                full = [s for s in scored if s[0] == len(target_tokens)]
                if full:
                    full.sort(reverse=True)
                    return full[0][2]
                scored.sort(reverse=True)
                if scored[0][0] >= 2 and (len(scored) == 1 or scored[0][0] > scored[1][0]):
                    return scored[0][2]
            elif len(target_tokens[0]) >= 4 and len(scored) == 1:
                return scored[0][2]

    return limpio


# ==============================================================================
# 2. ESTILOS CORPORATIVOS (PALETA INSTITUCIONAL AZUL)
# ==============================================================================

def aplicar_estilos_corporativos() -> None:
    """Inyecta CSS institucional (#1e3a8a primario, #1d4ed8 acento, #f8fafc fondo)."""
    st.markdown(
        """
        <style>
            :root {
                --brand-primary: #1e3a8a;
                --brand-accent: #1d4ed8;
                --bg-canvas: #f8fafc;
                --surface: #ffffff;
                --border-subtle: #e2e8f0;
                --text-main: #0f172a;
                --text-muted: #475569;
            }
            .stApp {
                background-color: var(--bg-canvas);
                color: var(--text-main);
            }
            /* Sidebar institucional */
            section[data-testid="stSidebar"] {
                background-color: #1e3a8a;
                color: #ffffff;
            }
            section[data-testid="stSidebar"] label,
            section[data-testid="stSidebar"] .stMarkdown p,
            section[data-testid="stSidebar"] .stMarkdown h1,
            section[data-testid="stSidebar"] .stMarkdown h2,
            section[data-testid="stSidebar"] .stMarkdown h3 {
                color: #f8fafc !important;
            }
            section[data-testid="stSidebar"] button,
            section[data-testid="stSidebar"] button p,
            section[data-testid="stSidebar"] button span {
                color: #0f172a !important;
                font-weight: 600 !important;
            }
            section[data-testid="stSidebar"] button[kind="primary"],
            section[data-testid="stSidebar"] button[kind="primary"] p,
            section[data-testid="stSidebar"] button[kind="primary"] span {
                color: #ffffff !important;
            }
            /* Tarjetas KPI */
            div[data-testid="stMetric"] {
                background-color: var(--surface);
                border: 1px solid var(--border-subtle);
                border-radius: 10px;
                padding: 16px 18px;
                box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
            }
            div[data-testid="stMetric"] label {
                color: var(--text-muted) !important;
                font-weight: 600 !important;
                font-size: 0.85rem !important;
            }
            div[data-testid="stMetric"] div[data-testid="stMetricValue"] {
                color: var(--brand-primary) !important;
                font-weight: 700 !important;
                font-variant-numeric: tabular-nums;
            }
            /* Encabezado ejecutivo */
            .exec-banner {
                background: linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 100%);
                color: #ffffff;
                padding: 20px 26px;
                border-radius: 12px;
                margin-bottom: 1.25rem;
                border: 1px solid #1e40af;
            }
            .exec-banner h1 {
                margin: 0;
                font-size: 1.55rem;
                font-weight: 700;
                color: #ffffff;
            }
            .exec-banner p {
                margin: 4px 0 0 0;
                font-size: 0.92rem;
                color: #dbeafe;
            }
            /* Botones primarios */
            .stButton > button[kind="primary"] {
                background-color: #1d4ed8;
                border-color: #1d4ed8;
            }
            .stButton > button[kind="primary"]:hover {
                background-color: #1e3a8a;
                border-color: #1e3a8a;
            }
        </style>
        """,
        unsafe_allow_html=True,
    )


# ==============================================================================
# 3. LÓGICA DE NEGOCIO Y CÁLCULO DE ANS / CALIDAD
# ==============================================================================

def parsear_hora(valor: Any) -> Optional[time]:
    """Convierte cadenas HH:MM o HH:MM:SS u objetos time en datetime.time."""
    if isinstance(valor, time):
        return valor
    if valor is None or str(valor).strip() == "":
        return None
    texto = str(valor).strip()
    for fmt in ("%H:%M:%S", "%H:%M"):
        try:
            return datetime.strptime(texto, fmt).time()
        except ValueError:
            continue
    return None


def calcular_minutos_transcurridos(hora_inicio: Any, hora_fin: Any) -> Optional[int]:
    """Calcula minutos entre dos horas (soporta cruce de medianoche)."""
    t_ini = parsear_hora(hora_inicio)
    t_fin = parsear_hora(hora_fin)
    if t_ini is None or t_fin is None:
        return None
    dt_ini = datetime.combine(date.today(), t_ini)
    dt_fin = datetime.combine(date.today(), t_fin)
    if dt_fin < dt_ini:
        dt_fin += timedelta(days=1)
    return int(round((dt_fin - dt_ini).total_seconds() / 60.0))


def calcular_puntaje_calidad(
    frente: str,
    cumple_mda: Optional[bool],
    cumple_sitio: Optional[bool],
    uso_plantilla: str,
    ortografia: str,
    evidencia: str,
) -> int:
    """
    Score Ponderado de Calidad (0 - 100 pts):
      - Cumplimiento ANS (40 pts): <=15 min MDA / <60 min Sitio
      - Uso de Plantilla Estándar (25 pts): Cumple=25, Parcial=12, No Cumple=0
      - Ortografía y Coherencia (20 pts): Cumple=20, Con Observaciones=10, No Cumple=0
      - Evidencia Adjunta (15 pts): Sí=15, N/A=15, No=0
    """
    puntos = 0
    if frente == "Mesa de Ayuda":
        puntos += 40 if cumple_mda else 0
    else:
        puntos += 40 if cumple_sitio else 0

    mapa_plantilla = {"Cumple": 25, "Parcial": 12, "No Cumple": 0}
    mapa_ortografia = {"Cumple": 20, "Con Observaciones": 10, "No Cumple": 0}
    mapa_evidencia = {"Sí": 15, "N/A": 15, "No": 0}

    puntos += mapa_plantilla.get(uso_plantilla, 0)
    puntos += mapa_ortografia.get(ortografia, 0)
    puntos += mapa_evidencia.get(evidencia, 0)
    return max(0, min(100, int(puntos)))


def obtener_semana_iso(fecha_dt: date) -> str:
    """Retorna periodo semanal estandarizado ej. '2026-S15'."""
    iso = fecha_dt.isocalendar()
    return f"{iso.year}-S{iso.week:02d}"


def a_booleano(valor: Any) -> Optional[bool]:
    """Normaliza valores booleanos provenientes de Google Sheets o CSV."""
    if isinstance(valor, bool):
        return valor
    if valor is None or pd.isna(valor):
        return None
    s = str(valor).strip().lower()
    if s in {"true", "verdadero", "sí", "si", "1", "yes", "cumple"}:
        return True
    if s in {"false", "falso", "no", "0", "no cumple"}:
        return False
    return None


def sanitizar_nomenclatura_frente(texto: Any) -> str:
    """Normaliza cualquier mención heredada de N1/N2 a Mesa de Ayuda / Soporte en Sitio."""
    s = "" if texto is None or (isinstance(texto, float) and pd.isna(texto)) else str(texto)
    s = re.sub(r"\(\s*N1\s*\)", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\(\s*N2\s*\)", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\bNivel\s*1\b", "Mesa de Ayuda", s, flags=re.IGNORECASE)
    s = re.sub(r"\bNivel\s*2\b", "Soporte en Sitio", s, flags=re.IGNORECASE)
    s = re.sub(r"\bN1\b", "Mesa de Ayuda", s)
    s = re.sub(r"\bN2\b", "Soporte en Sitio", s)
    s = re.sub(r"\s{2,}", " ", s)
    s = re.sub(r"\s+([,.;:])", r"\1", s)
    return s.strip()


# ==============================================================================
# 4. CAPA DE PERSISTENCIA EN GOOGLE SHEETS (GSPREAD + CACHE TTL=60s + FALLBACK)
# ==============================================================================

def extraer_spreadsheet_id(valor: Optional[str]) -> Optional[str]:
    """Extrae el spreadsheet_id desde una URL completa de Google Sheets o un ID directo."""
    if not valor:
        return None
    s = str(valor).strip()
    m = re.search(r"/spreadsheets/d/([a-zA-Z0-9-_]+)", s)
    if m:
        return m.group(1)
    if re.fullmatch(r"[a-zA-Z0-9-_]{20,}", s):
        return s
    return None


def _obtener_credenciales_sa() -> Optional[Dict[str, Any]]:
    """Obtiene la Cuenta de Servicio desde st.secrets o desde st.session_state."""
    if "runtime_sa_info" in st.session_state and st.session_state["runtime_sa_info"]:
        return dict(st.session_state["runtime_sa_info"])
    try:
        if "gcp_service_account" in st.secrets:
            return dict(st.secrets["gcp_service_account"])
    except Exception:
        pass
    return None


def _obtener_spreadsheet_id_config() -> Optional[str]:
    """Obtiene spreadsheet_id desde session_state o st.secrets (soporta URL o ID)."""
    if st.session_state.get("runtime_sheet_ref"):
        sid = extraer_spreadsheet_id(st.session_state["runtime_sheet_ref"])
        if sid:
            return sid
    try:
        gs_cfg = st.secrets.get("google_sheets", {})
        if isinstance(gs_cfg, dict) or hasattr(gs_cfg, "get"):
            return extraer_spreadsheet_id(
                gs_cfg.get("spreadsheet_id") or gs_cfg.get("spreadsheet_url")
            )
    except Exception:
        pass
    return None


def obtener_cliente_gspread() -> gspread.Client:
    """Autentica con Google Sheets API usando st.secrets o credenciales cargadas en sesión."""
    sa_info = _obtener_credenciales_sa()
    if not sa_info:
        raise KeyError(
            "No se encontró [gcp_service_account] en Secrets ni un JSON cargado en la barra lateral."
        )
    scopes = [
        "https://www.googleapis.com/auth/spreadsheets",
        "https://www.googleapis.com/auth/drive",
    ]
    creds = Credentials.from_service_account_info(sa_info, scopes=scopes)
    return gspread.authorize(creds)


def inicializar_hoja_si_vacia(
    spreadsheet: gspread.Spreadsheet, nombre_hoja: str, columnas: List[str]
) -> gspread.Worksheet:
    """Crea la pestaña o inserta encabezados si la pestaña está vacía."""
    try:
        ws = spreadsheet.worksheet(nombre_hoja)
    except WorksheetNotFound:
        ws = spreadsheet.add_worksheet(title=nombre_hoja, rows=1000, cols=len(columnas))
        ws.append_row(columnas, value_input_option="USER_ENTERED")
        return ws

    primera_fila = ws.row_values(1)
    if not primera_fila:
        ws.update("A1", [columnas], value_input_option="USER_ENTERED")
    return ws


def obtener_spreadsheet(crear_si_no_existe: bool = True) -> gspread.Spreadsheet:
    """Abre BD_Monitoreo_Calidad (o por ID/URL) y verifica sus dos pestañas obligatorias."""
    client = obtener_cliente_gspread()
    spreadsheet_id = _obtener_spreadsheet_id_config()
    if spreadsheet_id:
        sh = client.open_by_key(spreadsheet_id)
    else:
        try:
            sh = client.open(SPREADSHEET_NAME)
        except SpreadsheetNotFound:
            if not crear_si_no_existe:
                raise
            sh = client.create(SPREADSHEET_NAME)
    inicializar_hoja_si_vacia(sh, WS_AUDITORIA, COLUMNAS_AUDITORIA)
    inicializar_hoja_si_vacia(sh, WS_PLAN_ACCION, COLUMNAS_PLAN_ACCION)
    return sh


def sheets_configurado() -> bool:
    return _obtener_credenciales_sa() is not None


def _normalizar_dataframes(
    reg_aud: List[Dict[str, Any]], reg_plan: List[Dict[str, Any]]
) -> Tuple[pd.DataFrame, pd.DataFrame]:
    df_aud = pd.DataFrame(reg_aud).reindex(columns=COLUMNAS_AUDITORIA)
    df_plan = pd.DataFrame(reg_plan).reindex(columns=COLUMNAS_PLAN_ACCION)

    if not df_aud.empty:
        df_aud["Fecha_Auditoria"] = pd.to_datetime(
            df_aud["Fecha_Auditoria"], errors="coerce"
        ).dt.date
        for col_num in ["Minutos_Escalamiento", "Minutos_Respuesta_Sitio", "Puntaje_Calidad"]:
            df_aud[col_num] = pd.to_numeric(df_aud[col_num], errors="coerce")
        df_aud["Cumple_MDA_15m"] = df_aud["Cumple_MDA_15m"].apply(a_booleano)
        df_aud["Cumple_Sitio_1h"] = df_aud["Cumple_Sitio_1h"].apply(a_booleano)
        df_aud["Analista_MDA"] = df_aud.apply(
            lambda r: _canonicalizar_persona(r.get("Analista_MDA"), "Mesa de Ayuda")
            if r.get("Frente") == "Mesa de Ayuda"
            else "N/A",
            axis=1,
        )
        df_aud["Tecnico_Sitio"] = df_aud.apply(
            lambda r: _canonicalizar_persona(r.get("Tecnico_Sitio"), "Soporte en Sitio")
            if r.get("Frente") == "Soporte en Sitio"
            else "N/A",
            axis=1,
        )

    if not df_plan.empty:
        df_plan["Fecha_Creacion"] = pd.to_datetime(
            df_plan["Fecha_Creacion"], errors="coerce"
        ).dt.date
        df_plan["Fecha_Compromiso"] = pd.to_datetime(
            df_plan["Fecha_Compromiso"], errors="coerce"
        ).dt.date

    return df_aud, df_plan


@st.cache_data(ttl=60, show_spinner=False)
def cargar_datos_sheets(_cache_key: str = "default") -> Tuple[pd.DataFrame, pd.DataFrame]:
    """
    Lee ambas pestañas desde Google Sheets con caché de 60 segundos
    para evitar exceder las cuotas de lectura de la API.
    """
    sh = obtener_spreadsheet(crear_si_no_existe=True)
    ws_aud = sh.worksheet(WS_AUDITORIA)
    ws_plan = sh.worksheet(WS_PLAN_ACCION)

    reg_aud = ws_aud.get_all_records()
    reg_plan = ws_plan.get_all_records()
    return _normalizar_dataframes(reg_aud, reg_plan)


def _obtener_github_config() -> Tuple[Optional[str], str, str]:
    """Obtiene token, repo y rama de GitHub desde st.secrets."""
    token: Optional[str] = None
    repo = GITHUB_DEFAULT_REPO
    branch = GITHUB_DEFAULT_BRANCH
    try:
        token = st.secrets.get("GITHUB_TOKEN") or None
        repo = str(st.secrets.get("GITHUB_REPO") or repo)
        branch = str(st.secrets.get("GITHUB_BRANCH") or branch)
        gh_sec = st.secrets.get("github")
        if gh_sec and (isinstance(gh_sec, dict) or hasattr(gh_sec, "get")):
            token = token or gh_sec.get("token")
            repo = str(gh_sec.get("repo") or repo)
            branch = str(gh_sec.get("branch") or branch)
    except Exception:
        pass
    token_clean = str(token).strip().strip('"').strip("'").strip() if token else None
    if token_clean and (
        token_clean.startswith("TU_TOKEN") or token_clean.startswith("PEGA_AQUI")
    ):
        token_clean = None
    return (token_clean or None), repo.strip(), branch.strip()


def github_configurado() -> bool:
    token, _, _ = _obtener_github_config()
    return bool(token)


def destino_activo_label() -> str:
    if github_configurado():
        return "GitHub"
    if sheets_configurado():
        return "Google Sheets"
    return "sesión actual"


def _github_headers(token: Optional[str] = None) -> Dict[str, str]:
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _leer_csv_local(path_rel: str, columnas: List[str]) -> List[Dict[str, Any]]:
    ruta = BASE_DIR / path_rel
    if not ruta.exists():
        return []
    df = pd.read_csv(ruta, dtype=str).fillna("")
    return df.reindex(columns=columnas).fillna("").to_dict("records")


def _leer_csv_github(
    repo: str, branch: str, path_rel: str, token: Optional[str], columnas: List[str]
) -> Tuple[List[Dict[str, Any]], Optional[str]]:
    url = f"https://api.github.com/repos/{repo}/contents/{path_rel}"
    resp = requests.get(
        url,
        headers=_github_headers(token),
        params={"ref": branch},
        timeout=15,
    )
    if resp.status_code == 404:
        return [], None
    if resp.status_code == 401:
        raise RuntimeError(
            "GITHUB_TOKEN inválido, revocado o con espacios en Streamlit Secrets (401). Verifica que pegaste tu token vigente completo, guarda en Settings → Secrets y haz Reboot app."
        )
    resp.raise_for_status()
    payload = resp.json()
    contenido_b64 = payload.get("content", "")
    texto_csv = base64.b64decode(contenido_b64).decode("utf-8") if contenido_b64 else ""
    if not texto_csv.strip():
        return [], payload.get("sha")
    df = pd.read_csv(io.StringIO(texto_csv), dtype=str).fillna("")
    registros = df.reindex(columns=columnas).fillna("").to_dict("records")
    return registros, payload.get("sha")


def _escribir_csv_github(
    repo: str,
    branch: str,
    path_rel: str,
    token: str,
    registros: List[Dict[str, Any]],
    columnas: List[str],
    mensaje_commit: str,
) -> None:
    url = f"https://api.github.com/repos/{repo}/contents/{path_rel}"
    resp_get = requests.get(
        url,
        headers=_github_headers(token),
        params={"ref": branch},
        timeout=15,
    )
    sha: Optional[str] = None
    if resp_get.status_code == 200:
        sha = resp_get.json().get("sha")
    elif resp_get.status_code != 404:
        resp_get.raise_for_status()

    df_out = pd.DataFrame(registros).reindex(columns=columnas).fillna("")
    csv_str = df_out.to_csv(index=False)
    body: Dict[str, Any] = {
        "message": mensaje_commit,
        "content": base64.b64encode(csv_str.encode("utf-8")).decode("ascii"),
        "branch": branch,
    }
    if sha:
        body["sha"] = sha
    resp_put = requests.put(url, headers=_github_headers(token), json=body, timeout=20)
    resp_put.raise_for_status()


@st.cache_data(ttl=30, show_spinner=False)
def cargar_datos_github(
    repo: str, branch: str, tiene_token: bool
) -> Tuple[pd.DataFrame, pd.DataFrame]:
    token, _, _ = _obtener_github_config()
    reg_aud, _ = _leer_csv_github(
        repo, branch, GITHUB_PATH_AUDITORIA, token if tiene_token else None, COLUMNAS_AUDITORIA
    )
    reg_plan, _ = _leer_csv_github(
        repo, branch, GITHUB_PATH_PLAN, token if tiene_token else None, COLUMNAS_PLAN_ACCION
    )
    return _normalizar_dataframes(reg_aud, reg_plan)


def cargar_datos_sesion_local() -> Tuple[pd.DataFrame, pd.DataFrame]:
    """Carga los CSV base del repositorio en GitHub más los cambios en sesión local."""
    if "local_aud" not in st.session_state:
        st.session_state["local_aud"] = _leer_csv_local(GITHUB_PATH_AUDITORIA, COLUMNAS_AUDITORIA)
    if "local_plan" not in st.session_state:
        st.session_state["local_plan"] = _leer_csv_local(GITHUB_PATH_PLAN, COLUMNAS_PLAN_ACCION)
    return _normalizar_dataframes(
        st.session_state["local_aud"], st.session_state["local_plan"]
    )


def registrar_filas_auditoria(filas: List[Dict[str, Any]]) -> None:
    """Agrega filas en GitHub (principal), Google Sheets (opcional) o sesión local."""
    if not filas:
        return
    if github_configurado():
        token, repo, branch = _obtener_github_config()
        if token:
            actuales, _ = _leer_csv_github(repo, branch, GITHUB_PATH_AUDITORIA, token, COLUMNAS_AUDITORIA)
            actuales.extend(filas)
            _escribir_csv_github(
                repo,
                branch,
                GITHUB_PATH_AUDITORIA,
                token,
                actuales,
                COLUMNAS_AUDITORIA,
                f"chore(data): registrar {len(filas)} auditoria(s) de calidad",
            )
            cargar_datos_github.clear()
            return
    if sheets_configurado():
        sh = obtener_spreadsheet()
        ws = sh.worksheet(WS_AUDITORIA)
        matriz = [[fila.get(col, "") for col in COLUMNAS_AUDITORIA] for fila in filas]
        ws.append_rows(matriz, value_input_option="USER_ENTERED")
        cargar_datos_sheets.clear()
        return
    st.session_state.setdefault("local_aud", _leer_csv_local(GITHUB_PATH_AUDITORIA, COLUMNAS_AUDITORIA))
    st.session_state["local_aud"].extend(filas)


def registrar_plan_accion(fila: Dict[str, Any]) -> None:
    """Agrega un plan de acción en GitHub, Google Sheets o sesión local."""
    registrar_planes_accion_lote([fila])


def registrar_planes_accion_lote(filas: List[Dict[str, Any]]) -> None:
    """Agrega múltiples planes de acción en GitHub, Google Sheets o sesión local."""
    if not filas:
        return
    if github_configurado():
        token, repo, branch = _obtener_github_config()
        if token:
            actuales, _ = _leer_csv_github(repo, branch, GITHUB_PATH_PLAN, token, COLUMNAS_PLAN_ACCION)
            actuales.extend(filas)
            _escribir_csv_github(
                repo,
                branch,
                GITHUB_PATH_PLAN,
                token,
                actuales,
                COLUMNAS_PLAN_ACCION,
                f"chore(data): registrar {len(filas)} plan(es) de accion",
            )
            cargar_datos_github.clear()
            return
    if sheets_configurado():
        sh = obtener_spreadsheet()
        ws = sh.worksheet(WS_PLAN_ACCION)
        matriz = [[fila.get(col, "") for col in COLUMNAS_PLAN_ACCION] for fila in filas]
        ws.append_rows(matriz, value_input_option="USER_ENTERED")
        cargar_datos_sheets.clear()
        return
    st.session_state.setdefault("local_plan", _leer_csv_local(GITHUB_PATH_PLAN, COLUMNAS_PLAN_ACCION))
    st.session_state["local_plan"].extend(filas)


def _limpiar_secreto(valor: Any) -> Optional[str]:
    if not valor:
        return None
    s = str(valor).strip().strip('"').strip("'").strip()
    if not s or s.startswith("PEGA_AQUI") or s.startswith("TU_CLAVE") or s.startswith("TU_TOKEN"):
        return None
    return s


def _obtener_gemini_key() -> Optional[str]:
    try:
        return _limpiar_secreto(st.secrets.get("GEMINI_API_KEY"))
    except Exception:
        return None


def _obtener_deepseek_key() -> Optional[str]:
    try:
        key = _limpiar_secreto(st.secrets.get("DEEPSEEK_API_KEY"))
        if key:
            return key
        ds_sec = st.secrets.get("deepseek")
        if ds_sec and (isinstance(ds_sec, dict) or hasattr(ds_sec, "get")):
            return _limpiar_secreto(ds_sec.get("api_key") or ds_sec.get("DEEPSEEK_API_KEY"))
    except Exception:
        pass
    return None


def _preferir_deepseek() -> bool:
    try:
        prov = str(st.secrets.get("AI_PROVIDER") or "").strip().lower()
        if prov == "deepseek":
            return bool(_obtener_deepseek_key())
        if prov == "gemini":
            return False
    except Exception:
        pass
    return bool(_obtener_deepseek_key()) and not bool(_obtener_gemini_key())


def obtener_cliente_gemini() -> genai.Client:
    """Inicializa el cliente de Gemini usando GEMINI_API_KEY de st.secrets."""
    api_key = _obtener_gemini_key()
    if not api_key:
        raise KeyError("Agrega DEEPSEEK_API_KEY o GEMINI_API_KEY en Settings → Secrets para usar evaluación IA.")
    return genai.Client(api_key=api_key)


def _parse_json_ia(raw_text: Optional[str]) -> Dict[str, Any]:
    """Limpia bloques markdown y extrae un JSON válido de respuestas Gemini/DeepSeek."""
    limpio = (raw_text or "{}").strip()
    limpio = re.sub(r"^```(?:json)?\s*", "", limpio, flags=re.IGNORECASE)
    limpio = re.sub(r"\s*```$", "", limpio).strip()
    if not limpio:
        return {}
    try:
        return json.loads(limpio)
    except Exception:
        ini = limpio.find("{")
        fin = limpio.rfind("}")
        if ini >= 0 and fin > ini:
            return json.loads(limpio[ini : fin + 1])
        raise RuntimeError(f"La respuesta de IA no tuvo JSON válido: {limpio[:160]}")


def _llamar_deepseek_json(prompt: str, system_prompt: str = "") -> Dict[str, Any]:
    """Llama a la API de DeepSeek (OpenAI-compatible) forzando salida JSON."""
    api_key = _obtener_deepseek_key()
    if not api_key:
        raise KeyError("Agrega DEEPSEEK_API_KEY en Settings → Secrets para usar DeepSeek.")
    base_url = "https://api.deepseek.com/chat/completions"
    modelo = "deepseek-chat"
    try:
        base_url = str(st.secrets.get("DEEPSEEK_BASE_URL") or base_url).strip()
        modelo = str(st.secrets.get("DEEPSEEK_MODEL") or modelo).strip()
    except Exception:
        pass

    messages = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})

    resp = requests.post(
        base_url,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={
            "model": modelo,
            "messages": messages,
            "response_format": {"type": "json_object"},
            "temperature": 0.1,
        },
        timeout=60,
    )
    if resp.status_code == 401:
        raise RuntimeError("DEEPSEEK_API_KEY inválida o expirada (401 Unauthorized). Verifica tu clave en Settings → Secrets.")
    resp.raise_for_status()
    try:
        data = resp.json()
    except Exception:
        raise RuntimeError(f"DeepSeek devolvió una respuesta no JSON (HTTP {resp.status_code}): {resp.text[:160]}")
    contenido = data["choices"][0]["message"]["content"]
    return _parse_json_ia(contenido)


def _extraer_texto_pdf(pdf_bytes: bytes) -> str:
    """Extrae texto seleccionable de un PDF usando pypdf."""
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(pdf_bytes))
    paginas = []
    for idx, page in enumerate(reader.pages, start=1):
        txt = (page.extract_text() or "").strip()
        if txt:
            paginas.append(f"--- Página {idx} ---\n{txt}")
    return "\n\n".join(paginas)


def _optimizar_pil_a_jpeg_bytes(pil_img: Image.Image, max_dim: int = 1450, quality: int = 85) -> bytes:
    """Convierte y redimensiona capturas a JPEG nítido y ligero (max 1450px) para acelerar IA multimodal."""
    img = pil_img
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        fondo = Image.new("RGB", img.size, (255, 255, 255))
        rgba = img.convert("RGBA")
        fondo.paste(rgba, mask=rgba.split()[-1])
        img = fondo
    elif img.mode != "RGB":
        img = img.convert("RGB")
    else:
        img = img.copy()

    if max(img.size) > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue()


def _error_reintentable_gemini(exc: Exception) -> bool:
    msg = str(exc)
    return any(tok in msg for tok in ("503", "UNAVAILABLE", "429", "404", "400"))


def evaluar_pantallazo_gemini(
    imagen_bytes: bytes, frente_sugerido: str = "", notas_auditor: str = ""
) -> Dict[str, Any]:
    """Evalúa un pantallazo de ticket con Gemini Vision y genera la plantilla ITSM estandarizada."""
    if not _obtener_gemini_key() and _obtener_deepseek_key():
        raise RuntimeError(
            "La API de DeepSeek solo procesa texto (no imágenes PNG/JPG). Usa un PDF con texto, la pestaña 'Alimentar desde Informe', o agrega también GEMINI_API_KEY en Secrets para leer pantallazos."
        )
    client = obtener_cliente_gemini()
    img = Image.open(io.BytesIO(imagen_bytes))
    img_part = types.Part.from_bytes(
        data=_optimizar_pil_a_jpeg_bytes(img),
        mime_type="image/jpeg",
    )
    prompt = f"""Analiza este pantallazo de un caso de soporte técnico TI (Mesa de Ayuda o Soporte en Sitio).
Evalúa cumplimiento de ANS (Mesa de Ayuda <= 15 min, Soporte en Sitio < 60 min), adherencia a plantilla ('Cumple', 'Parcial', 'No Cumple'),
ortografía/coherencia ('Cumple', 'Con Observaciones', 'No Cumple'), evidencia adjunta ('Sí', 'No', 'N/A') y estado.
Sé concreto: 'hallazgoDetalle', 'accionRecomendada' y 'resumenEvaluacion' en 1-2 frases; 'plantillaGenerada' compacta (6-8 líneas ITSM estándar listas para copiar).
Frente sugerido: {frente_sugerido or 'Detección automática'}.
Notas auditor: {notas_auditor or 'Ninguna'}.
Nómina oficial: {GUIA_NOMINA_IA}
{REGLA_DOBLE_FRENTE_IA}
Responde SOLO en JSON con: resumenMuestra (string) y cases (lista de 1 o 2 objetos con ticketId, fechaAuditoria (YYYY-MM-DD),
sitioRegional, frente, responsable, horaRecepcion (HH:MM), horaAtencion (HH:MM), usoPlantilla, ortografiaCoherencia,
evidenciaAdjunta, estadoTicket, hallazgoDetalle, accionRecomendada, resumenEvaluacion, plantillaGenerada)."""
    resp = None
    last_err: Optional[Exception] = None
    for intento, modelo in enumerate(("gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "gemini-4-hydrogen")):
        if intento > 0:
            _time.sleep(1.5 * intento)
        try:
            resp = client.models.generate_content(
                model=modelo,
                contents=[img_part, prompt],
                config=types.GenerateContentConfig(response_mime_type="application/json"),
            )
            break
        except Exception as exc:
            last_err = exc
            if not _error_reintentable_gemini(exc):
                raise
    if resp is None:
        raise last_err or RuntimeError("No se pudo obtener respuesta de Gemini.")
    return _parse_json_ia(resp.text)


def evaluar_pdf_casos_gemini(
    pdf_bytes: bytes, nombre_archivo: str = "muestra.pdf", frente_sugerido: str = "", notas_auditor: str = ""
) -> Dict[str, Any]:
    """Evalúa un PDF consolidado (con Gemini multimodal o DeepSeek sobre texto extraído)."""
    prompt = f"""Eres un Auditor Senior de Calidad ITSM/ANS.
El usuario consolidó en el PDF ({nombre_archivo}) una muestra aleatoria de varios casos (típicamente 3 a 4 casos).
Analiza todas las páginas, separa cada caso/ticket y audita cada uno independientemente:
- Mesa de Ayuda: escalamiento <= 15 min. Soporte en Sitio: 1.ª nota < 60 min.
- Evalúa uso de plantilla ('Cumple', 'Parcial', 'No Cumple'), ortografía ('Cumple', 'Con Observaciones', 'No Cumple'), evidencia ('Sí', 'No', 'N/A') y estado ('Abierto', 'En espera', 'Cerrado').
- Fecha por defecto si falta: {date.today().isoformat()}.
- Sé concreto: hallazgos/acciones en 1-2 frases y 'plantillaGenerada' compacta (6-8 líneas).
- Frente sugerido: {frente_sugerido or 'Detección automática'}.
- Notas auditor: {notas_auditor or 'Ninguna'}.
- Nómina oficial: {GUIA_NOMINA_IA}
- {REGLA_DOBLE_FRENTE_IA}
Responde SOLO en JSON con: resumenMuestra (string) y cases (lista de objetos con caseNumber, paginaReferencia,
ticketId, fechaAuditoria, sitioRegional, frente, responsable, horaRecepcion, horaAtencion, usoPlantilla,
ortografiaCoherencia, evidenciaAdjunta, estadoTicket, hallazgoDetalle, accionRecomendada, resumenEvaluacion, plantillaGenerada)."""

    if _obtener_deepseek_key() and (_preferir_deepseek() or not _obtener_gemini_key()):
        texto_pdf = _extraer_texto_pdf(pdf_bytes)
        if len(texto_pdf.strip()) >= 40:
            return _llamar_deepseek_json(
                f"{prompt}\n\nCONTENIDO EXTRAÍDO DEL PDF:\n{texto_pdf[:28000]}",
                "Eres un Auditor Senior de Calidad ITSM/ANS. Devuelve estrictamente un JSON válido.",
            )
        if not _obtener_gemini_key():
            raise RuntimeError(
                "Este PDF contiene solo imágenes/pantallazos sin texto seleccionable. La API de DeepSeek solo analiza texto; sube un PDF con texto, pega los casos en 'Alimentar desde Informe', o agrega GEMINI_API_KEY en Secrets."
            )

    client = obtener_cliente_gemini()
    pdf_part = types.Part.from_bytes(data=pdf_bytes, mime_type="application/pdf")
    resp = None
    last_err: Optional[Exception] = None
    for intento, modelo in enumerate(("gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "gemini-4-hydrogen")):
        if intento > 0:
            _time.sleep(1.5 * intento)
        try:
            resp = client.models.generate_content(
                model=modelo,
                contents=[pdf_part, prompt],
                config=types.GenerateContentConfig(response_mime_type="application/json"),
            )
            break
        except Exception as exc:
            last_err = exc
            if not _error_reintentable_gemini(exc):
                raise
    if resp is None:
        raise last_err or RuntimeError("No se pudo obtener respuesta de Gemini.")
    return _parse_json_ia(resp.text)


def _orden_natural(clave: str) -> List[Any]:
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", clave)]


def extraer_contenido_docx(docx_bytes: bytes) -> Dict[str, Any]:
    """Extrae texto ordenado e imágenes originales intactas (sin compresión PDF) desde un .docx."""
    textos: List[str] = []
    try:
        doc = Document(io.BytesIO(docx_bytes))
        for p in doc.paragraphs:
            if p.text.strip():
                textos.append(p.text.strip())
        for tbl in doc.tables:
            for row in tbl.rows:
                celdas = [c.text.strip().replace("\n", " ") for c in row.cells if c.text.strip()]
                if celdas:
                    textos.append(" | ".join(celdas))
    except Exception:
        pass

    imagenes: List[Dict[str, Any]] = []
    omitidas_vector: List[str] = []
    ext_validas = {"png", "jpg", "jpeg", "webp", "gif", "bmp"}

    with zipfile.ZipFile(io.BytesIO(docx_bytes)) as zf:
        rels_map: Dict[str, str] = {}
        if "word/_rels/document.xml.rels" in zf.namelist():
            rels_xml = zf.read("word/_rels/document.xml.rels")
            root_rels = ET.fromstring(rels_xml)
            for rel in root_rels:
                r_id = rel.attrib.get("Id", "")
                target = rel.attrib.get("Target", "").lstrip("/")
                if target and not target.startswith("word/"):
                    target = f"word/{target.lstrip('../')}"
                if r_id and target:
                    rels_map[r_id] = target

        rutas_ordenadas: List[str] = []
        vistas = set()
        if "word/document.xml" in zf.namelist():
            doc_xml = zf.read("word/document.xml").decode("utf-8", errors="ignore")
            for r_id in re.findall(r'r:(?:embed|link)="([^"]+)"', doc_xml):
                ruta = rels_map.get(r_id, "")
                if ruta.startswith("word/media/") and ruta not in vistas:
                    vistas.add(ruta)
                    rutas_ordenadas.append(ruta)

        restantes = sorted(
            [
                n
                for n in zf.namelist()
                if n.startswith("word/media/") and not n.endswith("/") and n not in vistas
            ],
            key=_orden_natural,
        )
        rutas_ordenadas.extend(restantes)

        for media_path in rutas_ordenadas:
            nombre = media_path.split("/")[-1]
            ext = nombre.rsplit(".", 1)[-1].lower() if "." in nombre else ""
            if ext not in ext_validas:
                omitidas_vector.append(nombre)
                continue
            raw_img = zf.read(media_path)
            if not raw_img:
                continue
            try:
                pil_img = Image.open(io.BytesIO(raw_img))
                jpeg_bytes = _optimizar_pil_a_jpeg_bytes(pil_img)
                imagenes.append({"name": nombre, "jpeg_bytes": jpeg_bytes})
            except Exception:
                omitidas_vector.append(nombre)

    return {
        "text": "\n".join(textos).strip(),
        "images": imagenes,
        "skipped_non_raster": omitidas_vector,
    }


def extraer_texto_doc_binario(doc_bytes: bytes) -> str:
    """Extracción mejor esfuerzo de texto legible en archivos .doc antiguos binarios."""
    fragmentos: List[str] = []
    try:
        utf16_txt = doc_bytes.decode("utf-16le", errors="ignore")
        for m in re.findall(r"[A-Za-zÁÉÍÓÚáéíóúÑñ0-9][A-Za-zÁÉÍÓÚáéíóúÑñ0-9\s\.,;:/\-_@#\(\)%]{12,}", utf16_txt):
            fragmentos.append(m.strip())
    except Exception:
        pass
    if len("\n".join(fragmentos)) < 80:
        latin_txt = doc_bytes.decode("latin-1", errors="ignore")
        for m in re.findall(r"[A-Za-zÁÉÍÓÚáéíóúÑñ0-9][A-Za-zÁÉÍÓÚáéíóúÑñ0-9\s\.,;:/\-_@#\(\)%]{16,}", latin_txt):
            fragmentos.append(m.strip())
    limpio = "\n".join(dict.fromkeys(fragmentos))
    return re.sub(r"\s{3,}", " ", limpio).strip()


def _llamar_gemini_lote_imagenes(
    lote_imgs: List[Dict[str, Any]],
    origen_label: str,
    start_idx: int,
    frente_sugerido: str = "",
    notas_auditor: str = "",
    texto_complementario: str = "",
    client: Optional[genai.Client] = None,
) -> Dict[str, Any]:
    cli = client or obtener_cliente_gemini()
    manifiesto = "\n".join(
        f"- Captura {start_idx + i + 1}: {item['name']}" for i, item in enumerate(lote_imgs)
    )
    extra_txt = (
        f"\nTexto complementario del Word:\n{texto_complementario[:6000]}"
        if texto_complementario
        else ""
    )
    prompt = f"""Eres un Auditor Senior de Calidad ITSM/ANS.
Analiza TODAS las capturas adjuntas correspondientes a {origen_label}.
Identifica cada ticket por separado en orden de aparición y audítalo:
- Mesa de Ayuda: escalamiento <= 15 min desde recepción.
- Soporte en Sitio: primera nota/respuesta < 60 min desde recepción.
- Evalúa uso de plantilla ('Cumple', 'Parcial', 'No Cumple'), ortografía ('Cumple', 'Con Observaciones', 'No Cumple'), evidencia ('Sí', 'No', 'N/A') y estado ('Abierto', 'En espera', 'Cerrado').
- Fecha por defecto si falta: {date.today().isoformat()}.
- En 'paginaReferencia' indica el nombre de la captura correspondiente.
- Sé concreto: 'hallazgoDetalle', 'accionRecomendada' y 'resumenEvaluacion' en 1-2 frases; 'plantillaGenerada' compacta (6-8 líneas estándar ITSM); 'resumenMuestra' en 2 líneas.
Capturas en este bloque:
{manifiesto}{extra_txt}
Frente sugerido: {frente_sugerido or 'Detección automática'}.
Notas auditor: {notas_auditor or 'Ninguna'}.
Nómina oficial: {GUIA_NOMINA_IA}
{REGLA_DOBLE_FRENTE_IA}
Responde SOLO en JSON con: resumenMuestra (string) y cases (lista de objetos con caseNumber, paginaReferencia,
ticketId, fechaAuditoria, sitioRegional, frente, responsable, horaRecepcion, horaAtencion, usoPlantilla,
ortografiaCoherencia, evidenciaAdjunta, estadoTicket, hallazgoDetalle, accionRecomendada, resumenEvaluacion, plantillaGenerada)."""

    partes_img = [
        types.Part.from_bytes(
            data=item["jpeg_bytes"]
            if "jpeg_bytes" in item
            else _optimizar_pil_a_jpeg_bytes(item["image"]),
            mime_type="image/jpeg",
        )
        for item in lote_imgs
    ]
    contents: List[Any] = partes_img + [prompt]
    resp = None
    last_err: Optional[Exception] = None
    for intento, modelo in enumerate(("gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "gemini-4-hydrogen")):
        if intento > 0:
            _time.sleep(1.5 * intento)
        try:
            resp = cli.models.generate_content(
                model=modelo,
                contents=contents,
                config=types.GenerateContentConfig(response_mime_type="application/json"),
            )
            break
        except Exception as exc:
            last_err = exc
            if not _error_reintentable_gemini(exc):
                raise
    if resp is None:
        raise last_err or RuntimeError("No se pudo obtener respuesta de Gemini.")
    return _parse_json_ia(resp.text)


def evaluar_imagenes_lote_gemini(
    imagenes_info: List[Dict[str, Any]],
    frente_sugerido: str = "",
    notas_auditor: str = "",
    origen_label: str = "lote de pantallazos",
    texto_complementario: str = "",
    progress_cb: Optional[Callable[[int, int, str], None]] = None,
) -> Dict[str, Any]:
    """Evalúa un lote ilimitado de capturas (15, 20, 30+ fotos) en bloques de 4 imágenes en paralelo."""
    if not _obtener_gemini_key():
        raise RuntimeError(
            "El análisis visual de pantallazos requiere GEMINI_API_KEY en Settings → Secrets (DeepSeek solo analiza texto)."
        )
    client = obtener_cliente_gemini()
    chunk_size = 4
    total_imgs = len(imagenes_info)
    total_bloques = max(1, (total_imgs + chunk_size - 1) // chunk_size)

    bloques: List[Tuple[int, int, List[Dict[str, Any]]]] = []
    for b_idx in range(total_bloques):
        ini = b_idx * chunk_size
        fin = min(ini + chunk_size, total_imgs)
        bloques.append((b_idx, ini, imagenes_info[ini:fin]))

    if progress_cb:
        progress_cb(
            0,
            total_bloques,
            f"Analizando {total_imgs} capturas en paralelo ({total_bloques} bloques)...",
        )

    resultados_por_bloque: List[Optional[Dict[str, Any]]] = [None] * total_bloques
    max_workers = min(2, total_bloques)
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futuros = {
            pool.submit(
                _llamar_gemini_lote_imagenes,
                lote,
                origen_label=f"{origen_label} (bloque {b_idx + 1}/{total_bloques})",
                start_idx=ini,
                frente_sugerido=frente_sugerido,
                notas_auditor=notas_auditor,
                texto_complementario=texto_complementario if b_idx == 0 else "",
                client=client,
            ): b_idx
            for b_idx, ini, lote in bloques
        }
        completados = 0
        for fut in as_completed(futuros):
            b_idx = futuros[fut]
            resultados_por_bloque[b_idx] = fut.result()
            completados += 1
            if progress_cb:
                progress_cb(
                    completados,
                    total_bloques,
                    f"Analizando en paralelo ({completados}/{total_bloques} bloques listos · {total_imgs} capturas)...",
                )

    todos_casos: List[Dict[str, Any]] = []
    resumenes: List[str] = []
    for res in resultados_por_bloque:
        if not res:
            continue
        res_txt = str(res.get("resumenMuestra") or "").strip()
        if res_txt:
            resumenes.append(res_txt)
        for item in res.get("cases", []):
            item_copy = dict(item)
            item_copy["caseNumber"] = len(todos_casos) + 1
            if not item_copy.get("paginaReferencia"):
                ref_i = min(len(todos_casos), total_imgs - 1)
                item_copy["paginaReferencia"] = imagenes_info[ref_i]["name"]
            todos_casos.append(item_copy)

    return {
        "resumenMuestra": resumenes[0]
        if resumenes
        else f"Lote de {total_imgs} capturas auditado ({len(todos_casos)} casos detectados).",
        "cases": todos_casos,
    }


def _evaluar_texto_word_ia(
    texto_word: str,
    nombre_archivo: str,
    frente_sugerido: str = "",
    notas_auditor: str = "",
) -> Dict[str, Any]:
    prompt = f"""Eres un Auditor Senior de Calidad ITSM/ANS.
Analiza el texto extraído del documento Word ({nombre_archivo}), separa cada caso/ticket y audita cada uno:
- Mesa de Ayuda: escalamiento <= 15 min. Soporte en Sitio: 1.ª nota < 60 min.
- Evalúa uso de plantilla ('Cumple', 'Parcial', 'No Cumple'), ortografía ('Cumple', 'Con Observaciones', 'No Cumple'), evidencia ('Sí', 'No', 'N/A') y estado ('Abierto', 'En espera', 'Cerrado').
- Fecha por defecto si falta: {date.today().isoformat()}.
- Frente sugerido: {frente_sugerido or 'Detección automática'}.
- Notas auditor: {notas_auditor or 'Ninguna'}.
- Nómina oficial: {GUIA_NOMINA_IA}
- {REGLA_DOBLE_FRENTE_IA}
Responde SOLO en JSON con: resumenMuestra (string) y cases (lista de objetos con caseNumber, paginaReferencia,
ticketId, fechaAuditoria, sitioRegional, frente, responsable, horaRecepcion, horaAtencion, usoPlantilla,
ortografiaCoherencia, evidenciaAdjunta, estadoTicket, hallazgoDetalle, accionRecomendada, resumenEvaluacion, plantillaGenerada).

TEXTO DEL DOCUMENTO WORD:
{texto_word[:28000]}"""

    if _obtener_deepseek_key() and (_preferir_deepseek() or not _obtener_gemini_key()):
        return _llamar_deepseek_json(
            prompt,
            "Eres un Auditor Senior de Calidad ITSM/ANS. Devuelve estrictamente un JSON válido.",
        )

    client = obtener_cliente_gemini()
    resp = None
    last_err: Optional[Exception] = None
    for modelo in ("gemini-3.5-flash-lite", "gemini-4-hydrogen"):
        try:
            resp = client.models.generate_content(
                model=modelo,
                contents=prompt,
                config=types.GenerateContentConfig(response_mime_type="application/json"),
            )
            break
        except Exception as exc:
            last_err = exc
            if not _error_reintentable_gemini(exc):
                raise
    if resp is None:
        raise last_err or RuntimeError("No se pudo obtener respuesta de Gemini.")
    return _parse_json_ia(resp.text)


def evaluar_word_casos_ia(
    word_bytes: bytes,
    nombre_archivo: str = "muestra.docx",
    frente_sugerido: str = "",
    notas_auditor: str = "",
    progress_cb: Optional[Callable[[int, int, str], None]] = None,
) -> Dict[str, Any]:
    """Audita documentos .docx (extrayendo imágenes originales sin distorsión + texto) o .doc (texto)."""
    es_docx = nombre_archivo.lower().endswith(".docx")
    if not es_docx:
        texto_doc = extraer_texto_doc_binario(word_bytes)
        if len(texto_doc) < 35:
            raise RuntimeError(
                "Este archivo .doc antiguo contiene capturas en formato binario que no pueden extraerse sin conversión. "
                "Guárdalo en Word como '.docx' o sube las fotos directamente en lote para analizarlas sin distorsión."
            )
        return _evaluar_texto_word_ia(texto_doc, nombre_archivo, frente_sugerido, notas_auditor)

    contenido = extraer_contenido_docx(word_bytes)
    imgs = contenido["images"]
    texto = contenido["text"]
    omitidas = contenido["skipped_non_raster"]

    if imgs:
        if _obtener_gemini_key():
            res = evaluar_imagenes_lote_gemini(
                imgs,
                frente_sugerido=frente_sugerido,
                notas_auditor=notas_auditor,
                origen_label=f"documento Word '{nombre_archivo}' (imágenes originales sin pérdida PDF)",
                texto_complementario=texto,
                progress_cb=progress_cb,
            )
            if omitidas:
                res["resumenMuestra"] = (
                    f"{res.get('resumenMuestra', '')} (Se omitieron objetos vectoriales: {', '.join(omitidas)})."
                ).strip()
            return res
        if len(texto) >= 40:
            return _evaluar_texto_word_ia(texto, nombre_archivo, frente_sugerido, notas_auditor)
        raise RuntimeError(
            f"El archivo .docx contiene {len(imgs)} captura(s) incrustada(s) sin texto suficiente. Agrega GEMINI_API_KEY en Settings → Secrets para evaluar imágenes de Word."
        )

    if len(texto) >= 25:
        return _evaluar_texto_word_ia(texto, nombre_archivo, frente_sugerido, notas_auditor)

    if omitidas:
        raise RuntimeError(
            f"El archivo Word solo contiene objetos vectoriales ({', '.join(omitidas)}) sin imágenes PNG/JPG ni texto legible. Pega capturas como imagen en el .docx o sube las fotos directamente."
        )
    raise RuntimeError("El archivo .docx está vacío o no contiene casos auditables.")


def extraer_informe_gemini(texto_informe: str, nombre_archivo: str) -> Dict[str, Any]:
    """Extrae tickets auditables, planes de acción y resumen ejecutivo usando DeepSeek o Gemini."""
    prompt = f"""Analiza el siguiente informe operativo TI ({nombre_archivo}) y extrae los tickets auditables
(evaluando tiempos Mesa de Ayuda <= 15 min / Soporte en Sitio < 60 min, plantilla, ortografía, evidencia, estado) y planes de acción.
Fecha por defecto si falta: {date.today().isoformat()}.
Nómina oficial: {GUIA_NOMINA_IA}
{REGLA_DOBLE_FRENTE_IA}
Responde SOLO en JSON con las claves: executiveSummary (string), tickets (lista de objetos con ticketId,
fechaAuditoria, sitioRegional, frente, responsable, horaRecepcion, horaAtencion, usoPlantilla, ortografiaCoherencia,
evidenciaAdjunta, estadoTicket, hallazgoDetalle, accionRecomendada, plantillaGenerada) y actionPlans (lista con frente,
hallazgoAsociado, accionCorrectiva, responsable, fechaCompromiso).

INFORME:
{texto_informe[:28000]}"""

    if _obtener_deepseek_key() and (not _obtener_gemini_key() or _preferir_deepseek()):
        return _llamar_deepseek_json(
            prompt,
            "Eres un analista senior de calidad ITSM/ANS. Devuelve estrictamente un JSON válido.",
        )

    client = obtener_cliente_gemini()
    resp = None
    last_err: Optional[Exception] = None
    for modelo in ("gemini-4-hydrogen", "gemini-3.5-flash-lite"):
        try:
            resp = client.models.generate_content(
                model=modelo,
                contents=prompt,
                config=types.GenerateContentConfig(response_mime_type="application/json"),
            )
            break
        except Exception as exc:
            last_err = exc
            if "503" not in str(exc) and "UNAVAILABLE" not in str(exc):
                raise
    if resp is None:
        raise last_err or RuntimeError("No se pudo obtener respuesta de Gemini.")
    return _parse_json_ia(resp.text)


def actualizar_celda_por_id(
    nombre_hoja: str, col_id: str, valor_id: str, actualizaciones: Dict[str, Any]
) -> bool:
    """Actualiza columnas específicas de un registro en GitHub, Google Sheets o sesión local."""
    if github_configurado():
        token, repo, branch = _obtener_github_config()
        if token:
            es_plan = nombre_hoja == WS_PLAN_ACCION
            path_rel = GITHUB_PATH_PLAN if es_plan else GITHUB_PATH_AUDITORIA
            cols = COLUMNAS_PLAN_ACCION if es_plan else COLUMNAS_AUDITORIA
            registros, _ = _leer_csv_github(repo, branch, path_rel, token, cols)
            actualizado = False
            for fila in registros:
                if str(fila.get(col_id, "")) == str(valor_id):
                    fila.update(actualizaciones)
                    actualizado = True
            if actualizado:
                _escribir_csv_github(
                    repo,
                    branch,
                    path_rel,
                    token,
                    registros,
                    cols,
                    f"chore(data): actualizar {valor_id}",
                )
                cargar_datos_github.clear()
            return actualizado
    if not sheets_configurado():
        clave_local = "local_plan" if nombre_hoja == WS_PLAN_ACCION else "local_aud"
        filas_local = st.session_state.get(clave_local, [])
        actualizado = False
        for fila in filas_local:
            if str(fila.get(col_id, "")) == str(valor_id):
                fila.update(actualizaciones)
                actualizado = True
        return actualizado
    sh = obtener_spreadsheet()
    ws = sh.worksheet(nombre_hoja)
    encabezados = ws.row_values(1)
    if col_id not in encabezados:
        return False
    idx_col_id = encabezados.index(col_id) + 1
    celda = ws.find(valor_id, in_column=idx_col_id)
    if celda is None:
        return False
    for campo, nuevo_valor in actualizaciones.items():
        if campo in encabezados:
            col_idx = encabezados.index(campo) + 1
            ws.update_cell(celda.row, col_idx, nuevo_valor)
    cargar_datos_sheets.clear()
    return True


# ==============================================================================
# 5. FILTROS GLOBALES Y CÁLCULO DE MÉTRICAS
# ==============================================================================

def aplicar_filtros_globales(df: pd.DataFrame) -> Tuple[pd.DataFrame, pd.DataFrame]:
    """Renderiza filtros globales en st.sidebar y devuelve df_filtrado y df_semana_anterior."""
    st.sidebar.markdown("---")
    st.sidebar.subheader("Filtros Globales")

    if df.empty or df["Fecha_Auditoria"].dropna().empty:
        st.sidebar.info("Sin registros para filtrar.")
        return df.copy(), pd.DataFrame(columns=df.columns)

    min_f = df["Fecha_Auditoria"].dropna().min()
    max_f = df["Fecha_Auditoria"].dropna().max()
    rango = st.sidebar.date_input(
        "Rango de Fechas",
        value=(min_f, max_f),
        min_value=min_f,
        max_value=max_f,
    )

    semanas = ["Todas"] + sorted(df["Semana_Periodo"].dropna().astype(str).unique().tolist(), reverse=True)
    semana_sel = st.sidebar.selectbox("Semana / Periodo", semanas)

    sitios = ["Todos"] + sorted(df["Sitio_Regional"].dropna().astype(str).unique().tolist())
    sitio_sel = st.sidebar.selectbox("Regional / Sitio", sitios)

    frente_sel = st.sidebar.selectbox("Frente Operativo", ["Todos"] + OPCIONES_FRENTE)

    personal = sorted(
        set(df["Analista_MDA"].dropna().astype(str).tolist())
        | set(df["Tecnico_Sitio"].dropna().astype(str).tolist())
    )
    personal = [p for p in personal if not _es_nombre_placeholder(p)]
    persona_sel = st.sidebar.selectbox("Analista / Técnico", ["Todos"] + personal)

    df_f = df.copy()
    if isinstance(rango, tuple) and len(rango) == 2:
        f_ini, f_fin = rango
        df_f = df_f[(df_f["Fecha_Auditoria"] >= f_ini) & (df_f["Fecha_Auditoria"] <= f_fin)]

    if semana_sel != "Todas":
        df_f = df_f[df_f["Semana_Periodo"].astype(str) == semana_sel]
    if sitio_sel != "Todos":
        df_f = df_f[df_f["Sitio_Regional"].astype(str) == sitio_sel]
    if frente_sel != "Todos":
        df_f = df_f[df_f["Frente"] == frente_sel]
    if persona_sel != "Todos":
        df_f = df_f[
            (df_f["Analista_MDA"] == persona_sel) | (df_f["Tecnico_Sitio"] == persona_sel)
        ]

    # Cálculo de semana anterior para deltas históricos
    semanas_ord = sorted(df["Semana_Periodo"].dropna().astype(str).unique().tolist())
    df_prev = pd.DataFrame(columns=df.columns)
    if semana_sel != "Todas" and semana_sel in semanas_ord:
        idx = semanas_ord.index(semana_sel)
        if idx > 0:
            df_prev = df[df["Semana_Periodo"].astype(str) == semanas_ord[idx - 1]]
    elif len(semanas_ord) >= 2:
        df_prev = df[df["Semana_Periodo"].astype(str) == semanas_ord[-2]]

    return df_f, df_prev


def _clave_ticket_unico(df: pd.DataFrame) -> pd.Series:
    tk = df["Ticket_ID"].fillna("").astype(str).str.lstrip("#").str.strip().str.upper()
    fb = df["ID_Registro"].fillna("").astype(str).str.strip()
    return tk.where(tk != "", fb)


def resumir_kpis(df: pd.DataFrame) -> Dict[str, Any]:
    """Calcula los 6 KPIs ejecutivos sobre un DataFrame dado (deduplicando tickets duales MDA+Sitio)."""
    if df.empty:
        return {
            "total": 0,
            "mda_pct": 0.0,
            "sitio_pct": 0.0,
            "plantilla_pct": 0.0,
            "ortografia_pct": 0.0,
            "alertas": 0,
        }

    df_mda = df[df["Frente"] == "Mesa de Ayuda"]
    df_sitio = df[df["Frente"] == "Soporte en Sitio"]

    mda_pct = (
        float(df_mda["Cumple_MDA_15m"].fillna(False).mean() * 100.0)
        if not df_mda.empty
        else 0.0
    )
    sitio_pct = (
        float(df_sitio["Cumple_Sitio_1h"].fillna(False).mean() * 100.0)
        if not df_sitio.empty
        else 0.0
    )
    plantilla_pct = float((df["Uso_Plantilla"] == "Cumple").mean() * 100.0)
    ortografia_pct = float((df["Ortografia_Coherencia"] == "Cumple").mean() * 100.0)

    claves_ticket = _clave_ticket_unico(df)
    total_unicos = int(claves_ticket.nunique())
    mask_alertas = (df["Estado_Ticket"] != "Cerrado") | (df["Evidencia_Adjunta"] == "No")
    alertas = int(claves_ticket[mask_alertas].nunique())

    return {
        "total": total_unicos,
        "mda_pct": round(mda_pct, 1),
        "sitio_pct": round(sitio_pct, 1),
        "plantilla_pct": round(plantilla_pct, 1),
        "ortografia_pct": round(ortografia_pct, 1),
        "alertas": alertas,
    }


# ==============================================================================
# 6. MÓDULOS / VISTAS DE LA APLICACIÓN
# ==============================================================================

def vista_tablero_ejecutivo(df: pd.DataFrame, df_prev: pd.DataFrame) -> None:
    """Vista 1: KPIs principales con deltas históricos y gráficos Plotly."""
    st.markdown(
        """
        <div class="exec-banner">
            <h1>Tablero Ejecutivo de Calidad y Cumplimiento ANS</h1>
            <p>Monitoreo integral de Mesa de Ayuda (≤ 15 min) y Soporte en Sitio (&lt; 60 min)</p>
        </div>
        """,
        unsafe_allow_html=True,
    )

    if df.empty:
        st.warning("No hay tickets auditados que coincidan con los filtros seleccionados.")
        return

    actual = resumir_kpis(df)
    previo = resumir_kpis(df_prev)
    hay_prev = not df_prev.empty

    c1, c2, c3, c4, c5, c6 = st.columns(6)
    c1.metric(
        "Muestra Auditada",
        f"{actual['total']}",
        f"{actual['total'] - previo['total']:+d} vs sem. ant." if hay_prev else None,
    )
    c2.metric(
        "Escalamiento MDA ≤15m",
        f"{actual['mda_pct']:.1f}%",
        f"{actual['mda_pct'] - previo['mda_pct']:+.1f} pp" if hay_prev else None,
    )
    c3.metric(
        "1.ª Resp. Sitio <1h",
        f"{actual['sitio_pct']:.1f}%",
        f"{actual['sitio_pct'] - previo['sitio_pct']:+.1f} pp" if hay_prev else None,
    )
    c4.metric(
        "Adherencia Plantillas",
        f"{actual['plantilla_pct']:.1f}%",
        f"{actual['plantilla_pct'] - previo['plantilla_pct']:+.1f} pp" if hay_prev else None,
    )
    c5.metric(
        "Calidad Redacción",
        f"{actual['ortografia_pct']:.1f}%",
        f"{actual['ortografia_pct'] - previo['ortografia_pct']:+.1f} pp" if hay_prev else None,
    )
    c6.metric(
        "Alertas Activas",
        f"{actual['alertas']}",
        f"{actual['alertas'] - previo['alertas']:+d}" if hay_prev else None,
        delta_color="inverse",
    )

    st.markdown("### Evolución Semanal de Cumplimiento ANS y Calidad")
    col_izq, col_der = st.columns([3, 2])

    with col_izq:
        serie_sem = []
        for sem, grp in df.groupby("Semana_Periodo"):
            k = resumir_kpis(grp)
            serie_sem.append(
                {
                    "Semana": str(sem),
                    "ANS MDA (≤15m)": k["mda_pct"],
                    "ANS Sitio (<1h)": k["sitio_pct"],
                    "Puntaje Calidad": round(float(grp["Puntaje_Calidad"].mean()), 1),
                }
            )
        df_sem = pd.DataFrame(serie_sem).sort_values("Semana")
        fig_trend = go.Figure()
        fig_trend.add_trace(
            go.Scatter(
                x=df_sem["Semana"],
                y=df_sem["ANS MDA (≤15m)"],
                mode="lines+markers",
                name="MDA ≤ 15 min",
                line=dict(color="#1e3a8a", width=3),
            )
        )
        fig_trend.add_trace(
            go.Scatter(
                x=df_sem["Semana"],
                y=df_sem["ANS Sitio (<1h)"],
                mode="lines+markers",
                name="Sitio < 1 hora",
                line=dict(color="#1d4ed8", width=3),
            )
        )
        fig_trend.add_trace(
            go.Scatter(
                x=df_sem["Semana"],
                y=df_sem["Puntaje Calidad"],
                mode="lines+markers",
                name="Score Calidad Prom.",
                line=dict(color="#0ea5e9", width=2, dash="dot"),
            )
        )
        fig_trend.add_hline(
            y=META_ANS_PCT,
            line_dash="dash",
            line_color="#16a34a",
            annotation_text=f"Meta ANS ({META_ANS_PCT:.0f}%)",
        )
        fig_trend.update_layout(
            height=360,
            margin=dict(l=20, r=20, t=30, b=20),
            yaxis=dict(range=[0, 105], title="Porcentaje / Puntaje"),
            legend=dict(orientation="h", yanchor="bottom", y=1.02, x=0),
            plot_bgcolor="#ffffff",
            paper_bgcolor="#ffffff",
        )
        st.plotly_chart(fig_trend, use_container_width=True)

    with col_der:
        comp = (
            df.groupby("Frente", as_index=False)
            .agg(
                Tickets=("ID_Registro", "count"),
                Score_Promedio=("Puntaje_Calidad", "mean"),
                Plantilla_OK=("Uso_Plantilla", lambda s: (s == "Cumple").mean() * 100),
                Ortografia_OK=("Ortografia_Coherencia", lambda s: (s == "Cumple").mean() * 100),
            )
            .round(1)
        )
        fig_comp = px.bar(
            comp.melt(
                id_vars="Frente",
                value_vars=["Score_Promedio", "Plantilla_OK", "Ortografia_OK"],
                var_name="Dimensión",
                value_name="Porcentaje",
            ),
            x="Dimensión",
            y="Porcentaje",
            color="Frente",
            barmode="group",
            color_discrete_map={
                "Mesa de Ayuda": "#1e3a8a",
                "Soporte en Sitio": "#3b82f6",
            },
            title="Comparativa Mesa de Ayuda vs. Soporte en Sitio",
        )
        fig_comp.update_layout(
            height=360,
            margin=dict(l=20, r=20, t=40, b=20),
            yaxis=dict(range=[0, 105]),
            plot_bgcolor="#ffffff",
            paper_bgcolor="#ffffff",
        )
        st.plotly_chart(fig_comp, use_container_width=True)

    st.markdown("### Distribución de Hallazgos por Categoría")
    hallazgos = {
        "Fuera de ANS (Tiempo)": int(
            (
                ((df["Frente"] == "Mesa de Ayuda") & (df["Cumple_MDA_15m"] == False))
                | ((df["Frente"] == "Soporte en Sitio") & (df["Cumple_Sitio_1h"] == False))
            ).sum()
        ),
        "Plantilla Parcial / No Cumple": int((df["Uso_Plantilla"] != "Cumple").sum()),
        "Ortografía / Coherencia": int((df["Ortografia_Coherencia"] != "Cumple").sum()),
        "Sin Evidencia Adjunta": int((df["Evidencia_Adjunta"] == "No").sum()),
        "Ticket Sin Cierre": int((df["Estado_Ticket"] != "Cerrado").sum()),
    }
    df_hal = pd.DataFrame(
        {"Categoría": list(hallazgos.keys()), "Incidencias": list(hallazgos.values())}
    ).sort_values("Incidencias", ascending=True)
    fig_hal = px.bar(
        df_hal,
        x="Incidencias",
        y="Categoría",
        orientation="h",
        text="Incidencias",
        color_discrete_sequence=["#1d4ed8"],
    )
    fig_hal.update_layout(
        height=280,
        margin=dict(l=20, r=20, t=10, b=20),
        plot_bgcolor="#ffffff",
        paper_bgcolor="#ffffff",
    )
    st.plotly_chart(fig_hal, use_container_width=True)


def construir_ranking(df: pd.DataFrame, col_persona: str, col_ans: str, col_min: str) -> pd.DataFrame:
    """Genera tabla de ranking con Score Ponderado de Calidad y clasificación."""
    sub = df[df[col_persona].notna() & (~df[col_persona].apply(_es_nombre_placeholder))].copy()
    if sub.empty:
        return pd.DataFrame()
    frente_hint = "Mesa de Ayuda" if col_persona == "Analista_MDA" else "Soporte en Sitio"
    sub[col_persona] = sub[col_persona].apply(lambda x: _canonicalizar_persona(x, frente_hint))
    sub["_key_persona"] = sub[col_persona].apply(_normalizar_clave_persona)
    tabla = (
        sub.groupby("_key_persona", as_index=False)
        .agg(
            **{
                col_persona: (col_persona, "first"),
                "Tickets": ("ID_Registro", "count"),
                "Tiempo_Prom_Min": (col_min, "mean"),
                "Cumplimiento_ANS_Pct": (col_ans, lambda s: float(s.fillna(False).mean() * 100)),
                "Plantilla_Pct": ("Uso_Plantilla", lambda s: float((s == "Cumple").mean() * 100)),
                "Ortografia_Pct": ("Ortografia_Coherencia", lambda s: float((s == "Cumple").mean() * 100)),
                "Score_Calidad": ("Puntaje_Calidad", "mean"),
            }
        )
        .drop(columns=["_key_persona"])
        .sort_values(["Score_Calidad", "Cumplimiento_ANS_Pct"], ascending=False)
        .round(1)
    )
    tabla["Nivel_Desempeno"] = tabla["Score_Calidad"].apply(
        lambda x: "Destacado" if x >= 90 else ("Estándar" if x >= 75 else "Retroalimentación")
    )
    return tabla.reset_index(drop=True)


def vista_rankings(df: pd.DataFrame) -> None:
    """Vista 2: Leaderboards separados para Mesa de Ayuda y Soporte en Sitio."""
    st.markdown(
        """
        <div class="exec-banner">
            <h1>Rankings y Desempeño Individual</h1>
            <p>Score Ponderado: ANS (40%) · Plantilla (25%) · Redacción (20%) · Evidencia (15%)</p>
        </div>
        """,
        unsafe_allow_html=True,
    )
    if df.empty:
        st.warning("No hay datos disponibles para calcular rankings.")
        return

    tab_n1, tab_n2 = st.tabs(["Analistas Mesa de Ayuda", "Técnicos Soporte en Sitio"])

    with tab_n1:
        df_n1 = construir_ranking(
            df[df["Frente"] == "Mesa de Ayuda"],
            "Analista_MDA",
            "Cumple_MDA_15m",
            "Minutos_Escalamiento",
        )
        if df_n1.empty:
            st.info("Sin registros de Mesa de Ayuda en el rango filtrado.")
        else:
            st.dataframe(df_n1, use_container_width=True, hide_index=True)

    with tab_n2:
        df_n2 = construir_ranking(
            df[df["Frente"] == "Soporte en Sitio"],
            "Tecnico_Sitio",
            "Cumple_Sitio_1h",
            "Minutos_Respuesta_Sitio",
        )
        if df_n2.empty:
            st.info("Sin registros de Soporte en Sitio en el rango filtrado.")
        else:
            st.dataframe(df_n2, use_container_width=True, hide_index=True)


def vista_registro_auditoria(df_aud: pd.DataFrame, df_plan: pd.DataFrame) -> None:
    """Vista 3: Registro manual en tiempo real, carga masiva CSV/Excel y Plan de Acción."""
    st.markdown(
        """
        <div class="exec-banner">
            <h1>Registro de Auditoría y Plan de Acción</h1>
            <p>Cálculo automático de tiempos ANS y persistencia directa en GitHub (data/*.csv)</p>
        </div>
        """,
        unsafe_allow_html=True,
    )

    t_shot, t_report, t_manual, t_masiva, t_plan = st.tabs(
        [
            "Evaluar Fotos / Word / PDF (IA)",
            "Alimentar desde Informe",
            "Registro Manual",
            "Carga Masiva (Excel / CSV)",
            "Gestión de Hallazgos y Plan de Acción",
        ]
    )

    with t_shot:
        st.subheader("Auditoría de Muestra en Word (.docx/.doc), PDF o Lote de Fotos (Sin Límite)")
        st.caption(
            "Evita la distorsión al convertir de Word a PDF: sube tu .docx/.doc directamente o selecciona 15, 20 o más pantallazos en lote sin límite."
        )
        uploaded_files = st.file_uploader(
            "Subir Word (.docx, .doc), PDF (.pdf) o múltiples fotos (.png, .jpg, .webp)",
            type=["pdf", "docx", "doc", "png", "jpg", "jpeg", "webp"],
            accept_multiple_files=True,
            key="shot_uploader",
        )
        c_s1, c_s2 = st.columns(2)
        shot_frente = c_s1.selectbox(
            "Frente sugerido (opcional)",
            ["Detección automática"] + OPCIONES_FRENTE,
            key="shot_frente_sel",
        )
        shot_notas = c_s2.text_input("Notas adicionales del auditor", key="shot_notes")

        if uploaded_files:
            primer_archivo = uploaded_files[0]
            nombre_low = primer_archivo.name.lower()
            es_pdf = len(uploaded_files) == 1 and (
                nombre_low.endswith(".pdf") or primer_archivo.type == "application/pdf"
            )
            es_word = len(uploaded_files) == 1 and (
                nombre_low.endswith(".docx") or nombre_low.endswith(".doc")
            )
            archivos_img = [
                f
                for f in uploaded_files
                if f.name.lower().endswith((".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"))
                or (f.type or "").startswith("image/")
            ]

            if es_pdf:
                st.info(
                    f"PDF cargado: {primer_archivo.name} ({max(1, len(primer_archivo.getvalue()) // 1024)} KB)"
                )
                btn_txt = "Auditar Casos del PDF y Generar Plantillas"
            elif es_word:
                st.info(
                    f"Word cargado ({primer_archivo.name} · {max(1, len(primer_archivo.getvalue()) // 1024)} KB) — extracción de imágenes originales sin distorsión PDF."
                )
                btn_txt = "Auditar Word Sin Distorsión y Generar Plantillas"
            elif len(archivos_img) == 1:
                st.image(archivos_img[0], caption=f"Pantallazo cargado: {archivos_img[0].name}", width=420)
                btn_txt = "Evaluar Pantallazo y Generar Plantilla"
            elif len(archivos_img) > 1:
                st.info(f"Lote listo: {len(archivos_img)} pantallazos cargados (sin límite de cantidad).")
                cols_prev = st.columns(5)
                for idx_p, f_img in enumerate(archivos_img[:15]):
                    with cols_prev[idx_p % 5]:
                        st.image(f_img, caption=f"#{idx_p + 1}", use_container_width=True)
                if len(archivos_img) > 15:
                    st.caption(f"+ {len(archivos_img) - 15} capturas adicionales en el lote.")
                btn_txt = f"Auditar Lote Completo ({len(archivos_img)} Fotos)"
            else:
                st.warning("Si subes PDF o Word, adjunta 1 documento a la vez; para fotos puedes seleccionar 15+ juntas.")
                btn_txt = ""

            if btn_txt and st.button(btn_txt, type="primary", key="btn_eval_shot"):
                try:
                    barra_prog = st.progress(0, text="Preparando análisis con IA...")
                    frente_hint_val = "" if shot_frente == "Detección automática" else shot_frente

                    def _actualizar_prog(bloque: int, total: int, msg: str) -> None:
                        pct = min(95, max(10, int((bloque / max(1, total)) * 90)))
                        barra_prog.progress(pct, text=msg)

                    with st.spinner("Analizando muestra con IA..."):
                        if es_pdf:
                            barra_prog.progress(30, text="Analizando páginas del PDF...")
                            ev_res_multi = evaluar_pdf_casos_gemini(
                                primer_archivo.getvalue(),
                                primer_archivo.name,
                                frente_hint_val,
                                shot_notas,
                            )
                            nombre_fuente = primer_archivo.name
                        elif es_word:
                            barra_prog.progress(15, text="Extrayendo capturas originales y texto del Word...")
                            ev_res_multi = evaluar_word_casos_ia(
                                primer_archivo.getvalue(),
                                primer_archivo.name,
                                frente_hint_val,
                                shot_notas,
                                progress_cb=_actualizar_prog,
                            )
                            nombre_fuente = primer_archivo.name
                        elif len(archivos_img) == 1:
                            barra_prog.progress(40, text="Evaluando pantallazo individual...")
                            ev = evaluar_pantallazo_gemini(
                                archivos_img[0].getvalue(),
                                frente_hint_val,
                                shot_notas,
                            )
                            casos_ev = ev.get("cases") if isinstance(ev.get("cases"), list) and ev.get("cases") else [ev]
                            for idx_c, item_c in enumerate(casos_ev, start=1):
                                item_c["caseNumber"] = idx_c
                                item_c["paginaReferencia"] = archivos_img[0].name
                            ev_res_multi = {
                                "resumenMuestra": ev.get("resumenMuestra") or casos_ev[0].get("resumenEvaluacion", ""),
                                "cases": casos_ev,
                            }
                            nombre_fuente = archivos_img[0].name
                        else:
                            imgs_payload: List[Dict[str, Any]] = []
                            for f_img in archivos_img:
                                pil_i = Image.open(io.BytesIO(f_img.getvalue()))
                                imgs_payload.append({
                                    "name": f_img.name,
                                    "jpeg_bytes": _optimizar_pil_a_jpeg_bytes(pil_i),
                                })
                            ev_res_multi = evaluar_imagenes_lote_gemini(
                                imgs_payload,
                                frente_sugerido=frente_hint_val,
                                notas_auditor=shot_notas,
                                origen_label=f"lote de {len(imgs_payload)} pantallazos semanales",
                                progress_cb=_actualizar_prog,
                            )
                            nombre_fuente = f"Lote_{len(imgs_payload)}_Pantallazos"

                        casos_limpios = []
                        for c_raw in ev_res_multi.get("cases", []):
                            c_copy = dict(c_raw)
                            for campo_txt in (
                                "hallazgoDetalle",
                                "accionRecomendada",
                                "resumenEvaluacion",
                                "plantillaGenerada",
                            ):
                                c_copy[campo_txt] = sanitizar_nomenclatura_frente(c_copy.get(campo_txt, ""))
                            casos_limpios.append(c_copy)
                        resumen_limpio = sanitizar_nomenclatura_frente(ev_res_multi.get("resumenMuestra", ""))
                        st.session_state["shot_eval_cases"] = casos_limpios
                        st.session_state["shot_eval_summary"] = resumen_limpio
                        st.session_state["shot_eval_filename"] = nombre_fuente
                        barra_prog.progress(100, text=f"Completado: {len(casos_limpios)} caso(s) listo(s) para revisión.")
                except Exception as exc:
                    st.error(f"Error al evaluar la muestra: {exc}")

        casos_rev = st.session_state.get("shot_eval_cases", [])
        if casos_rev:
            st.markdown("#### Bandeja de Revisión Previa al Comité")
            resumen_ed = st.text_area(
                "Resumen Ejecutivo de la Muestra (editable)",
                value=str(st.session_state.get("shot_eval_summary", "")),
                height=80,
                key="shot_summary_edit",
            )
            filas_a_guardar: List[Dict[str, Any]] = []
            for idx_c, ev_res in enumerate(casos_rev):
                f_ev = "Soporte en Sitio" if "sitio" in str(ev_res.get("frente", "")).lower() else "Mesa de Ayuda"
                h_ini_ev = str(ev_res.get("horaRecepcion") or "08:00")[:5]
                h_fin_ev = str(ev_res.get("horaAtencion") or ("08:12" if f_ev == "Mesa de Ayuda" else "08:45"))[:5]
                mins_ev = calcular_minutos_transcurridos(h_ini_ev, h_fin_ev) or 0
                c_mda_ev = mins_ev <= SLA_MDA_MAX_MIN if f_ev == "Mesa de Ayuda" else False
                c_sit_ev = mins_ev < SLA_SITIO_MAX_MIN if f_ev == "Soporte en Sitio" else False
                u_pla_ev = ev_res.get("usoPlantilla") if ev_res.get("usoPlantilla") in OPCIONES_PLANTILLA else "Cumple"
                ort_ev = ev_res.get("ortografiaCoherencia") if ev_res.get("ortografiaCoherencia") in OPCIONES_ORTOGRAFIA else "Cumple"
                evi_ev = ev_res.get("evidenciaAdjunta") if ev_res.get("evidenciaAdjunta") in OPCIONES_EVIDENCIA else "Sí"
                est_ev = ev_res.get("estadoTicket") if ev_res.get("estadoTicket") in OPCIONES_ESTADO_TICKET else "Cerrado"
                score_ev = calcular_puntaje_calidad(f_ev, c_mda_ev, c_sit_ev, u_pla_ev, ort_ev, evi_ev)

                with st.expander(
                    f"Caso {idx_c + 1} · {ev_res.get('ticketId', 'INC-SCR')} · Score {score_ev}/100 ({mins_ev} min)",
                    expanded=(idx_c == 0),
                ):
                    incluir_c = st.checkbox("Incluir este caso en el tablero", value=True, key=f"inc_case_{idx_c}")
                    st.info(ev_res.get("resumenEvaluacion", "Evaluación completada."))
                    hallazgo_edit = st.text_area(
                        "Hallazgo Detectado (editable)",
                        value=str(ev_res.get("hallazgoDetalle") or ""),
                        height=75,
                        key=f"hall_case_{idx_c}",
                    )
                    accion_edit = st.text_area(
                        "Acción Recomendada (editable)",
                        value=str(ev_res.get("accionRecomendada") or ""),
                        height=75,
                        key=f"acc_case_{idx_c}",
                    )
                    plantilla_edit = st.text_area(
                        "Plantilla Estándar ITSM Generada (editable)",
                        value=str(ev_res.get("plantillaGenerada", "")),
                        height=160,
                        key=f"shot_tpl_edit_{idx_c}",
                    )
                    if incluir_c:
                        f_str_ev = str(ev_res.get("fechaAuditoria") or date.today().isoformat())[:10]
                        f_dt_ev = pd.to_datetime(f_str_ev, errors="coerce")
                        f_date_ev = f_dt_ev.date() if pd.notna(f_dt_ev) else date.today()
                        resp_ev = _canonicalizar_persona(ev_res.get("responsable") or "Sin Asignar", f_ev)
                        filas_a_guardar.append({
                            "ID_Registro": f"AUD-SCR-{uuid.uuid4().hex[:6].upper()}",
                            "Fecha_Auditoria": f_date_ev.isoformat(),
                            "Semana_Periodo": obtener_semana_iso(f_date_ev),
                            "Ticket_ID": str(ev_res.get("ticketId") or f"INC-SCR-{idx_c+1}"),
                            "Sitio_Regional": str(ev_res.get("sitioRegional") or "Bogotá - Sede Central"),
                            "Frente": f_ev,
                            "Analista_MDA": resp_ev if f_ev == "Mesa de Ayuda" else "N/A",
                            "Hora_Recepcion": h_ini_ev,
                            "Hora_Escalamiento_MDA": h_fin_ev if f_ev == "Mesa de Ayuda" else "",
                            "Minutos_Escalamiento": mins_ev if f_ev == "Mesa de Ayuda" else "",
                            "Cumple_MDA_15m": bool(c_mda_ev) if f_ev == "Mesa de Ayuda" else "",
                            "Tecnico_Sitio": resp_ev if f_ev == "Soporte en Sitio" else "N/A",
                            "Hora_Primera_Nota_Sitio": h_fin_ev if f_ev == "Soporte en Sitio" else "",
                            "Minutos_Respuesta_Sitio": mins_ev if f_ev == "Soporte en Sitio" else "",
                            "Cumple_Sitio_1h": bool(c_sit_ev) if f_ev == "Soporte en Sitio" else "",
                            "Uso_Plantilla": u_pla_ev,
                            "Ortografia_Coherencia": ort_ev,
                            "Evidencia_Adjunta": evi_ev,
                            "Estado_Ticket": est_ev,
                            "Puntaje_Calidad": score_ev,
                            "Hallazgo_Detalle": hallazgo_edit,
                            "Accion_Recomendada": accion_edit,
                            "Plantilla_Generada": plantilla_edit,
                        })

            if filas_a_guardar:
                df_muestra = pd.DataFrame(filas_a_guardar).reindex(columns=COLUMNAS_AUDITORIA)
                df_muestra["Fecha_Auditoria"] = pd.to_datetime(df_muestra["Fecha_Auditoria"], errors="coerce").dt.date
                for col_num in ["Minutos_Escalamiento", "Minutos_Respuesta_Sitio", "Puntaje_Calidad"]:
                    df_muestra[col_num] = pd.to_numeric(df_muestra[col_num], errors="coerce")
                df_muestra["Cumple_MDA_15m"] = df_muestra["Cumple_MDA_15m"].apply(a_booleano)
                df_muestra["Cumple_Sitio_1h"] = df_muestra["Cumple_Sitio_1h"].apply(a_booleano)

                planes_auto = derivar_planes_muestra(filas_a_guardar)
                df_planes_auto = pd.DataFrame(planes_auto).reindex(columns=COLUMNAS_PLAN_ACCION) if planes_auto else pd.DataFrame(columns=COLUMNAS_PLAN_ACCION)
                pdf_muestra_bytes = exportar_informe_oficial_pdf(df_muestra, df_planes_auto, resumen_ed)
                docx_muestra_bytes = exportar_informe_oficial_docx(df_muestra, df_planes_auto, resumen_ed)

                st.success(
                    "Informes ejecutivos listos para Gerencia y Coordinación (PDF y Word .docx generados con la plantilla oficial Colsof + Banco Agrario)."
                )
                c_exp1, c_exp2, c_exp3 = st.columns(3)
                c_exp1.download_button(
                    label="Descargar Informe PDF (.pdf)",
                    data=pdf_muestra_bytes,
                    file_name=f"Informe_Calidad_ANS_Colsof_{date.today().isoformat()}.pdf",
                    mime="application/pdf",
                    type="primary",
                    key="dl_shot_pdf",
                )
                c_exp2.download_button(
                    label="Descargar Informe Word (.docx)",
                    data=docx_muestra_bytes,
                    file_name=f"Informe_Calidad_ANS_Colsof_{date.today().isoformat()}.docx",
                    mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    key="dl_shot_docx",
                )
                if c_exp3.button(f"Guardar en {destino_activo_label()} ({len(filas_a_guardar)})", key="btn_save_shot"):
                    registrar_filas_auditoria(filas_a_guardar)
                    if planes_auto:
                        registrar_planes_accion_lote(planes_auto)
                    st.session_state.pop("shot_eval_cases", None)
                    st.session_state.pop("shot_eval_summary", None)
                    st.success(f"{len(filas_a_guardar)} casos guardados en {destino_activo_label()}.")
                    st.rerun()

    with t_report:
        st.subheader("Alimentar Reporte desde Informes Operativos")
        st.caption("Carga un informe semanal (.docx, .txt, .md, .csv) o pega el texto operativo para extraer tickets y planes hacia la base de datos.")
        rep_file = st.file_uploader("Subir informe (.docx, .txt, .md, .csv)", type=["docx", "txt", "md", "csv"], key="rep_file_up")
        if rep_file is not None and rep_file.name.lower().endswith(".docx"):
            rep_txt_default = extraer_contenido_docx(rep_file.getvalue()).get("text", "")
        elif rep_file is not None:
            rep_txt_default = rep_file.getvalue().decode("utf-8", errors="ignore")
        else:
            rep_txt_default = ""
        rep_texto = st.text_area("Contenido del informe", value=rep_txt_default, height=180, key="rep_txt_area")
        if st.button("Extraer Casos e Incorporar a la Base", type="primary", key="btn_ingest_rep"):
            if len(rep_texto.strip()) < 15:
                st.error("Ingresa o carga un informe válido antes de procesar.")
            else:
                try:
                    with st.spinner("Extrayendo tickets y planes de acción..."):
                        ext = extraer_informe_gemini(rep_texto, rep_file.name if rep_file else "Informe_Manual")
                    filas_inf: List[Dict[str, Any]] = []
                    for item in ext.get("tickets", []):
                        f_r = "Soporte en Sitio" if "sitio" in str(item.get("frente", "")).lower() else "Mesa de Ayuda"
                        h_r = str(item.get("horaRecepcion") or "08:00")[:5]
                        h_a = str(item.get("horaAtencion") or ("08:12" if f_r == "Mesa de Ayuda" else "08:45"))[:5]
                        m_r = calcular_minutos_transcurridos(h_r, h_a) or 0
                        cm = m_r <= SLA_MDA_MAX_MIN if f_r == "Mesa de Ayuda" else False
                        cs = m_r < SLA_SITIO_MAX_MIN if f_r == "Soporte en Sitio" else False
                        up = item.get("usoPlantilla") if item.get("usoPlantilla") in OPCIONES_PLANTILLA else "Cumple"
                        oc = item.get("ortografiaCoherencia") if item.get("ortografiaCoherencia") in OPCIONES_ORTOGRAFIA else "Cumple"
                        ev = item.get("evidenciaAdjunta") if item.get("evidenciaAdjunta") in OPCIONES_EVIDENCIA else "Sí"
                        et = item.get("estadoTicket") if item.get("estadoTicket") in OPCIONES_ESTADO_TICKET else "Cerrado"
                        sc = calcular_puntaje_calidad(f_r, cm, cs, up, oc, ev)
                        resp_r = _canonicalizar_persona(item.get("responsable") or "Sin Asignar", f_r)
                        filas_inf.append({
                            "ID_Registro": f"AUD-INF-{uuid.uuid4().hex[:6].upper()}",
                            "Fecha_Auditoria": str(item.get("fechaAuditoria") or date.today().isoformat())[:10],
                            "Semana_Periodo": obtener_semana_iso(date.today()),
                            "Ticket_ID": str(item.get("ticketId") or "INC-INF"),
                            "Sitio_Regional": str(item.get("sitioRegional") or "Bogotá - Sede Central"),
                            "Frente": f_r,
                            "Analista_MDA": resp_r if f_r == "Mesa de Ayuda" else "N/A",
                            "Hora_Recepcion": h_r,
                            "Hora_Escalamiento_MDA": h_a if f_r == "Mesa de Ayuda" else "",
                            "Minutos_Escalamiento": m_r if f_r == "Mesa de Ayuda" else "",
                            "Cumple_MDA_15m": bool(cm) if f_r == "Mesa de Ayuda" else "",
                            "Tecnico_Sitio": resp_r if f_r == "Soporte en Sitio" else "N/A",
                            "Hora_Primera_Nota_Sitio": h_a if f_r == "Soporte en Sitio" else "",
                            "Minutos_Respuesta_Sitio": m_r if f_r == "Soporte en Sitio" else "",
                            "Cumple_Sitio_1h": bool(cs) if f_r == "Soporte en Sitio" else "",
                            "Uso_Plantilla": up,
                            "Ortografia_Coherencia": oc,
                            "Evidencia_Adjunta": ev,
                            "Estado_Ticket": et,
                            "Puntaje_Calidad": sc,
                            "Hallazgo_Detalle": sanitizar_nomenclatura_frente(item.get("hallazgoDetalle") or ""),
                            "Accion_Recomendada": sanitizar_nomenclatura_frente(item.get("accionRecomendada") or ""),
                            "Plantilla_Generada": sanitizar_nomenclatura_frente(item.get("plantillaGenerada") or ""),
                        })
                    planes_inf: List[Dict[str, Any]] = []
                    for pl in ext.get("actionPlans", []):
                        planes_inf.append({
                            "ID_Accion": f"PA-{uuid.uuid4().hex[:6].upper()}",
                            "Fecha_Creacion": date.today().isoformat(),
                            "Semana_Periodo": obtener_semana_iso(date.today()),
                            "Frente": "Soporte en Sitio" if "sitio" in str(pl.get("frente", "")).lower() else "Mesa de Ayuda",
                            "Hallazgo_Asociado": sanitizar_nomenclatura_frente(pl.get("hallazgoAsociado") or "Hallazgo de informe"),
                            "Accion_Correctiva": sanitizar_nomenclatura_frente(pl.get("accionCorrectiva") or "Seguimiento correctivo"),
                            "Responsable": str(pl.get("responsable") or "Coordinador TI"),
                            "Fecha_Compromiso": str(pl.get("fechaCompromiso") or (date.today() + timedelta(days=7)).isoformat())[:10],
                            "Estado_Accion": "Pendiente",
                        })
                    if filas_inf:
                        registrar_filas_auditoria(filas_inf)
                    if planes_inf:
                        registrar_planes_accion_lote(planes_inf)
                    destino = destino_activo_label()
                    st.success(f"Informe incorporado: {len(filas_inf)} tickets y {len(planes_inf)} planes guardados en {destino}.")
                    st.info(sanitizar_nomenclatura_frente(ext.get("executiveSummary", "")))
                except Exception as exc:
                    st.error(f"Error al procesar el informe: {exc}")

    with t_manual:
        col_f1, col_f2 = st.columns(2)
        with col_f1:
            fecha_aud = st.date_input("Fecha de Auditoría", value=date.today())
            semana_per = st.text_input("Semana / Periodo", value=obtener_semana_iso(fecha_aud))
            ticket_id = st.text_input("Ticket ID (ej. INC-45821)")
            sitio = st.text_input("Sitio / Regional (ej. Bogotá - Sede Central)")
            frente = st.selectbox("Frente Operativo", OPCIONES_FRENTE)
        with col_f2:
            if frente == "Mesa de Ayuda":
                analista_mda = st.selectbox("Analista Mesa de Ayuda", PERSONAL_MESA_AYUDA)
                tecnico_sitio = "N/A"
            else:
                analista_mda = "N/A"
                tecnico_sitio = st.selectbox("Técnico Soporte en Sitio", PERSONAL_SOPORTE_SITIO)
            hora_rec = st.time_input("Hora de Recepción", value=time(8, 0))
            hora_esc = st.time_input("Hora Escalamiento MDA", value=time(8, 12))
            hora_sitio = st.time_input("Hora 1.ª Nota Sitio", value=time(8, 45))

        min_esc = calcular_minutos_transcurridos(hora_rec, hora_esc) if frente == "Mesa de Ayuda" else 0
        cumple_mda = (min_esc <= SLA_MDA_MAX_MIN) if frente == "Mesa de Ayuda" and min_esc is not None else False
        min_sitio = calcular_minutos_transcurridos(hora_rec, hora_sitio) if frente == "Soporte en Sitio" else 0
        cumple_sitio = (min_sitio < SLA_SITIO_MAX_MIN) if frente == "Soporte en Sitio" and min_sitio is not None else False

        c_q1, c_q2, c_q3, c_q4 = st.columns(4)
        uso_plantilla = c_q1.selectbox("Uso de Plantilla", OPCIONES_PLANTILLA)
        ortografia = c_q2.selectbox("Ortografía y Coherencia", OPCIONES_ORTOGRAFIA)
        evidencia = c_q3.selectbox("Evidencia Adjunta", OPCIONES_EVIDENCIA)
        estado_ticket = c_q4.selectbox("Estado del Ticket", OPCIONES_ESTADO_TICKET)

        puntaje_calc = calcular_puntaje_calidad(
            frente, cumple_mda, cumple_sitio, uso_plantilla, ortografia, evidencia
        )

        # Vista previa en tiempo real de cálculo ANS
        st.info(
            f"Cálculo en Tiempo Real → "
            f"{'Escalamiento MDA: ' + str(min_esc) + ' min (' + ('CUMPLE ≤15m' if cumple_mda else 'INCUMPLE >15m') + ')' if frente == 'Mesa de Ayuda' else 'Respuesta Sitio: ' + str(min_sitio) + ' min (' + ('CUMPLE <60m' if cumple_sitio else 'INCUMPLE ≥60m') + ')'} "
            f"| Puntaje Calidad Estimado: {puntaje_calc}/100"
        )

        hallazgo = st.text_area("Detalle del Hallazgo")
        accion_rec = st.text_input("Acción Recomendada")

        if st.button(f"Guardar Auditoría en {destino_activo_label()}", type="primary"):
            if not ticket_id.strip() or not sitio.strip():
                st.error("Por favor completa el Ticket ID y la Regional/Sitio antes de guardar.")
            else:
                nueva_fila = {
                    "ID_Registro": f"AUD-{uuid.uuid4().hex[:8].upper()}",
                    "Fecha_Auditoria": fecha_aud.isoformat(),
                    "Semana_Periodo": semana_per.strip(),
                    "Ticket_ID": ticket_id.strip(),
                    "Sitio_Regional": sitio.strip(),
                    "Frente": frente,
                    "Analista_MDA": analista_mda.strip() or "N/A",
                    "Hora_Recepcion": hora_rec.strftime("%H:%M"),
                    "Hora_Escalamiento_MDA": hora_esc.strftime("%H:%M") if frente == "Mesa de Ayuda" else "",
                    "Minutos_Escalamiento": min_esc if frente == "Mesa de Ayuda" else "",
                    "Cumple_MDA_15m": bool(cumple_mda) if frente == "Mesa de Ayuda" else "",
                    "Tecnico_Sitio": tecnico_sitio.strip() or "N/A",
                    "Hora_Primera_Nota_Sitio": hora_sitio.strftime("%H:%M") if frente == "Soporte en Sitio" else "",
                    "Minutos_Respuesta_Sitio": min_sitio if frente == "Soporte en Sitio" else "",
                    "Cumple_Sitio_1h": bool(cumple_sitio) if frente == "Soporte en Sitio" else "",
                    "Uso_Plantilla": uso_plantilla,
                    "Ortografia_Coherencia": ortografia,
                    "Evidencia_Adjunta": evidencia,
                    "Estado_Ticket": estado_ticket,
                    "Puntaje_Calidad": puntaje_calc,
                    "Hallazgo_Detalle": hallazgo.strip(),
                    "Accion_Recomendada": accion_rec.strip(),
                    "Plantilla_Generada": "",
                }
                registrar_filas_auditoria([nueva_fila])
                st.success(f"Ticket {ticket_id} registrado exitosamente en {destino_activo_label()}.")
                st.rerun()

    with t_masiva:
        st.write(
            "Carga un archivo `.csv` o `.xlsx` con las columnas base: "
            "`Fecha_Auditoria`, `Ticket_ID`, `Sitio_Regional`, `Frente`, `Analista_MDA`, "
            "`Hora_Recepcion`, `Hora_Escalamiento_MDA`, `Tecnico_Sitio`, `Hora_Primera_Nota_Sitio`, "
            "`Uso_Plantilla`, `Ortografia_Coherencia`, `Evidencia_Adjunta`, `Estado_Ticket`."
        )
        archivo = st.file_uploader("Seleccionar archivo Excel o CSV", type=["xlsx", "csv"])
        if archivo is not None:
            df_up = pd.read_csv(archivo) if archivo.name.endswith(".csv") else pd.read_excel(archivo)
            st.dataframe(df_up.head(10), use_container_width=True)
            if st.button(f"Procesar e Importar Lote a {destino_activo_label()}", type="primary"):
                filas_batch: List[Dict[str, Any]] = []
                for _, row in df_up.iterrows():
                    f_str = str(row.get("Fecha_Auditoria", date.today().isoformat()))[:10]
                    f_dt = pd.to_datetime(f_str, errors="coerce")
                    f_date = f_dt.date() if pd.notna(f_dt) else date.today()
                    frente_r = str(row.get("Frente", "Mesa de Ayuda"))
                    h_rec = str(row.get("Hora_Recepcion", "08:00"))
                    h_esc = str(row.get("Hora_Escalamiento_MDA", ""))
                    h_sit = str(row.get("Hora_Primera_Nota_Sitio", ""))

                    m_esc = calcular_minutos_transcurridos(h_rec, h_esc) if frente_r == "Mesa de Ayuda" else None
                    c_mda = (m_esc <= SLA_MDA_MAX_MIN) if m_esc is not None else False
                    m_sit = calcular_minutos_transcurridos(h_rec, h_sit) if frente_r == "Soporte en Sitio" else None
                    c_sit = (m_sit < SLA_SITIO_MAX_MIN) if m_sit is not None else False

                    u_plan = str(row.get("Uso_Plantilla", "Cumple"))
                    ort = str(row.get("Ortografia_Coherencia", "Cumple"))
                    evid = str(row.get("Evidencia_Adjunta", "Sí"))
                    score = calcular_puntaje_calidad(frente_r, c_mda, c_sit, u_plan, ort, evid)

                    filas_batch.append(
                        {
                            "ID_Registro": f"AUD-{uuid.uuid4().hex[:8].upper()}",
                            "Fecha_Auditoria": f_date.isoformat(),
                            "Semana_Periodo": str(row.get("Semana_Periodo") or obtener_semana_iso(f_date)),
                            "Ticket_ID": str(row.get("Ticket_ID", "")),
                            "Sitio_Regional": str(row.get("Sitio_Regional", "")),
                            "Frente": frente_r,
                            "Analista_MDA": str(row.get("Analista_MDA", "N/A")),
                            "Hora_Recepcion": h_rec,
                            "Hora_Escalamiento_MDA": h_esc if frente_r == "Mesa de Ayuda" else "",
                            "Minutos_Escalamiento": m_esc if m_esc is not None else "",
                            "Cumple_MDA_15m": c_mda if frente_r == "Mesa de Ayuda" else "",
                            "Tecnico_Sitio": str(row.get("Tecnico_Sitio", "N/A")),
                            "Hora_Primera_Nota_Sitio": h_sit if frente_r == "Soporte en Sitio" else "",
                            "Minutos_Respuesta_Sitio": m_sit if m_sit is not None else "",
                            "Cumple_Sitio_1h": c_sit if frente_r == "Soporte en Sitio" else "",
                            "Uso_Plantilla": u_plan,
                            "Ortografia_Coherencia": ort,
                            "Evidencia_Adjunta": evid,
                            "Estado_Ticket": str(row.get("Estado_Ticket", "Cerrado")),
                            "Puntaje_Calidad": score,
                            "Hallazgo_Detalle": str(row.get("Hallazgo_Detalle", "")),
                            "Accion_Recomendada": str(row.get("Accion_Recomendada", "")),
                            "Plantilla_Generada": str(row.get("Plantilla_Generada", "")),
                        }
                    )
                registrar_filas_auditoria(filas_batch)
                st.success(f"{len(filas_batch)} registros importados correctamente.")
                st.rerun()

    with t_plan:
        st.subheader("Planes de Acción Correctivos")
        if not df_plan.empty:
            st.dataframe(df_plan, use_container_width=True, hide_index=True)
            ids_plan = df_plan["ID_Accion"].astype(str).tolist()
            col_p1, col_p2, col_p3 = st.columns([2, 2, 1])
            id_edit = col_p1.selectbox("ID Acción a Actualizar", ids_plan)
            nuevo_est = col_p2.selectbox("Nuevo Estado", OPCIONES_ESTADO_ACCION)
            if col_p3.button("Actualizar Estado"):
                if actualizar_celda_por_id(WS_PLAN_ACCION, "ID_Accion", id_edit, {"Estado_Accion": nuevo_est}):
                    st.success(f"Estado actualizado en {destino_activo_label()}.")
                    st.rerun()

        with st.expander("Crear Nuevo Plan de Acción"):
            p_frente = st.selectbox("Frente", OPCIONES_FRENTE, key="plan_frente")
            p_hallazgo = st.text_input("Hallazgo Asociado")
            p_accion = st.text_area("Acción Correctiva")
            p_resp = st.text_input("Responsable")
            p_fecha = st.date_input("Fecha Compromiso", value=date.today() + timedelta(days=7))
            if st.button("Crear Plan de Acción"):
                registrar_plan_accion(
                    {
                        "ID_Accion": f"PA-{uuid.uuid4().hex[:6].upper()}",
                        "Fecha_Creacion": date.today().isoformat(),
                        "Semana_Periodo": obtener_semana_iso(date.today()),
                        "Frente": p_frente,
                        "Hallazgo_Asociado": p_hallazgo,
                        "Accion_Correctiva": p_accion,
                        "Responsable": p_resp,
                        "Fecha_Compromiso": p_fecha.isoformat(),
                        "Estado_Accion": "Pendiente",
                    }
                )
                st.success("Plan de acción registrado.")
                st.rerun()


def _texto_pdf_seguro(texto: Any) -> str:
    """Convierte caracteres Unicode fuera de Latin-1 a equivalentes ASCII seguros para FPDF."""
    s = sanitizar_nomenclatura_frente(texto)
    reemplazos = {
        "≤": "<=",
        "≥": ">=",
        "→": "->",
        "—": "-",
        "–": "-",
        "•": "-",
        "ª": ".a",
        "º": ".",
        "“": '"',
        "”": '"',
        "‘": "'",
        "’": "'",
    }
    for k, v in reemplazos.items():
        s = s.replace(k, v)
    return s.encode("latin-1", "replace").decode("latin-1")


def derivar_planes_muestra(filas: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Deriva compromisos correctivos para casos con puntaje < 90."""
    planes: List[Dict[str, Any]] = []
    for idx, f in enumerate(filas):
        score = float(f.get("Puntaje_Calidad") or 0)
        if score < 90:
            frente = str(f.get("Frente") or "Mesa de Ayuda")
            resp = (
                str(f.get("Analista_MDA") or "Coordinación Mesa de Ayuda")
                if frente == "Mesa de Ayuda"
                else str(f.get("Tecnico_Sitio") or "Coordinación Soporte en Sitio")
            )
            if resp in ("N/A", "-", ""):
                resp = "Coordinación Operativa TI"
            planes.append({
                "ID_Accion": f"PA-{uuid.uuid4().hex[:6].upper()}",
                "Fecha_Creacion": date.today().isoformat(),
                "Semana_Periodo": str(f.get("Semana_Periodo") or obtener_semana_iso(date.today())),
                "Frente": frente,
                "Hallazgo_Asociado": f"{f.get('Ticket_ID', '')}: {sanitizar_nomenclatura_frente(f.get('Hallazgo_Detalle') or 'Brecha ANS / Calidad')}",
                "Accion_Correctiva": sanitizar_nomenclatura_frente(f.get("Accion_Recomendada") or "Aplicar retroalimentación y plantilla estándar ITSM"),
                "Responsable": resp,
                "Fecha_Compromiso": (date.today() + timedelta(days=5)).isoformat(),
                "Estado_Accion": "Pendiente",
            })
    return planes


def _construir_modelo_reporte(
    df_aud: pd.DataFrame, df_plan: pd.DataFrame, resumen_narrativo: str = ""
) -> Dict[str, Any]:
    """Prepara las 4 secciones del Informe Oficial Colsof S.A.S. + Banco Agrario."""
    k = resumir_kpis(df_aud)
    fechas = df_aud["Fecha_Auditoria"].dropna() if not df_aud.empty else pd.Series(dtype=object)
    periodo = (
        f"{fechas.min()} al {fechas.max()}"
        if not fechas.empty
        else date.today().isoformat()
    )
    narrativa = sanitizar_nomenclatura_frente(resumen_narrativo) or (
        f"Durante el periodo analizado se auditó una muestra de {k['total']} casos correspondientes a "
        f"Mesa de Ayuda y Soporte en Sitio. Se registra un cumplimiento ANS de {k['mda_pct']:.1f}% en "
        f"escalamiento de Mesa de Ayuda (<= 15 min) y de {k['sitio_pct']:.1f}% en primera respuesta de "
        f"Soporte en Sitio (< 1 h), con {k['plantilla_pct']:.1f}% de adherencia a plantillas estándar y "
        f"{k['alertas']} alerta(s) activa(s) por cierre o evidencia pendiente."
    )

    filas_matriz: List[Dict[str, str]] = []
    for _, row in df_aud.iterrows():
        frente = str(row.get("Frente") or "Mesa de Ayuda")
        t_mda = row.get("Minutos_Escalamiento")
        t_sit = row.get("Minutos_Respuesta_Sitio")
        t_mda_str = f"{int(t_mda)} min" if frente == "Mesa de Ayuda" and pd.notna(t_mda) else "-"
        t_sit_str = f"{int(t_sit)} min" if frente == "Soporte en Sitio" and pd.notna(t_sit) else "-"
        hallazgo = sanitizar_nomenclatura_frente(
            row.get("Hallazgo_Detalle") or row.get("Accion_Recomendada") or "Gestión conforme a estándar."
        )
        filas_matriz.append({
            "ticket": str(row.get("Ticket_ID") or ""),
            "sitio": str(row.get("Sitio_Regional") or ""),
            "mda": str(row.get("Analista_MDA") or "N/A") if frente == "Mesa de Ayuda" else "MDA Colsof",
            "t_mda": t_mda_str,
            "sitio_tec": str(row.get("Tecnico_Sitio") or "N/A") if frente == "Soporte en Sitio" else "N/A",
            "t_sitio": t_sit_str,
            "estado": f"{row.get('Estado_Ticket', '')} | Evid: {row.get('Evidencia_Adjunta', '')}",
            "hallazgo": hallazgo,
        })

    compromisos: List[Dict[str, str]] = []
    if df_plan is not None and not df_plan.empty:
        for _, p in df_plan.iterrows():
            compromisos.append({
                "frente": sanitizar_nomenclatura_frente(p.get("Frente") or ""),
                "accion": sanitizar_nomenclatura_frente(p.get("Accion_Correctiva") or ""),
                "responsable": str(p.get("Responsable") or ""),
                "plazo": f"{p.get('Fecha_Compromiso', '')} ({p.get('Estado_Accion', '')})",
            })
    else:
        compromisos.append({
            "frente": "Mesa de Ayuda y Soporte en Sitio",
            "accion": "Reforzar escalamiento <= 15 min, registro oportuno en sitio (< 60 min) y uso completo de plantillas ITSM con evidencia.",
            "responsable": "Coordinación Operativa TI",
            "plazo": "Inmediato / Semanal",
        })

    return {
        "k": k,
        "periodo": periodo,
        "narrativa": narrativa,
        "filas_matriz": filas_matriz,
        "compromisos": compromisos,
    }


def exportar_informe_oficial_pdf(
    df_aud: pd.DataFrame, df_plan: pd.DataFrame, resumen_narrativo: str = ""
) -> bytes:
    """Genera el Informe Semanal Oficial Colsof S.A.S. + Banco Agrario en PDF (.pdf)."""
    modelo = _construir_modelo_reporte(df_aud, df_plan, resumen_narrativo)
    k = modelo["k"]

    class _InformePDF(FPDF):
        def footer(self) -> None:
            self.set_y(-12)
            self.set_font("Helvetica", size=8)
            self.set_text_color(100, 116, 139)
            self.cell(
                0,
                6,
                _texto_pdf_seguro("COLSOF S.A.S. · Informe Semanal de Monitoreo de Calidad y ANS (Banco Agrario de Colombia)"),
                align="L",
            )
            self.cell(0, 6, f"Pagina {self.page_no()}/{{nb}}", align="R")

    pdf = _InformePDF(orientation="L", unit="mm", format="Letter")
    pdf.alias_nb_pages()
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()

    # Encabezado con logos institucionales
    pdf.set_font("Helvetica", "B", 8)
    pdf.set_text_color(29, 78, 216)
    pdf.cell(160, 5, _texto_pdf_seguro("COLSOF S.A.S. · GESTION DOCUMENTAL Y DE CALIDAD"), ln=1)
    pdf.set_font("Helvetica", "B", 15)
    pdf.set_text_color(15, 41, 66)
    pdf.cell(160, 8, _texto_pdf_seguro("Informe Semanal de Monitoreo de Calidad y ANS"), ln=1)

    if COLSOF_LOGO_PATH.exists():
        pdf.image(str(COLSOF_LOGO_PATH), x=192, y=10, w=34)
    if AGRARIO_LOGO_PATH.exists():
        pdf.image(str(AGRARIO_LOGO_PATH), x=230, y=10, w=34)

    pdf.set_font("Helvetica", size=8.5)
    pdf.set_text_color(51, 65, 85)
    pdf.cell(90, 5, _texto_pdf_seguro("Cliente: Banco Agrario de Colombia (DaaS / Mantenimiento)"))
    pdf.cell(85, 5, _texto_pdf_seguro("Frentes: Mesa de Ayuda y Soporte en Sitio"))
    pdf.cell(80, 5, _texto_pdf_seguro(f"Periodo: {modelo['periodo']}"), ln=1)
    pdf.set_draw_color(15, 41, 66)
    pdf.set_line_width(0.6)
    pdf.line(10, pdf.get_y() + 1, 269, pdf.get_y() + 1)
    pdf.ln(4)

    # Sección 1: Resumen Ejecutivo y KPIs
    pdf.set_font("Helvetica", "B", 10.5)
    pdf.set_text_color(15, 41, 66)
    pdf.cell(0, 6, _texto_pdf_seguro("1. RESUMEN EJECUTIVO E INDICADORES CLAVE (KPIS)"), ln=1)
    pdf.set_font("Helvetica", size=8.5)
    pdf.set_text_color(51, 65, 85)
    pdf.multi_cell(0, 4.5, _texto_pdf_seguro(modelo["narrativa"]))
    pdf.ln(2)

    kpi_widths = [48, 52, 52, 52, 55]
    kpi_headers = ["Muestra Auditada", "Escalamiento MDA <= 15m", "1.a Resp. Sitio < 1h", "Uso de Plantillas", "Alertas Activas"]
    kpi_vals = [
        f"{k['total']} casos",
        f"{k['mda_pct']:.1f}%",
        f"{k['sitio_pct']:.1f}%",
        f"{k['plantilla_pct']:.1f}%",
        f"{k['alertas']} casos",
    ]
    pdf.set_fill_color(241, 245, 249)
    pdf.set_font("Helvetica", "B", 8)
    for w, h in zip(kpi_widths, kpi_headers):
        pdf.cell(w, 6, _texto_pdf_seguro(h), border=1, fill=True, align="C")
    pdf.ln()
    pdf.set_font("Helvetica", "B", 10)
    for w, v in zip(kpi_widths, kpi_vals):
        pdf.cell(w, 8, _texto_pdf_seguro(v), border=1, align="C")
    pdf.ln(10)

    # Sección 2: Matriz de Auditoría
    pdf.set_font("Helvetica", "B", 10.5)
    pdf.set_text_color(15, 41, 66)
    pdf.cell(0, 6, _texto_pdf_seguro("2. MATRIZ DE AUDITORIA DE CASOS (DETALLE OPERATIVO)"), ln=1)
    m_widths = [24, 34, 32, 22, 32, 22, 33, 60]
    m_headers = ["Ticket", "Sitio / Regional", "Analista MDA", "T. Asig.", "Tecnico Sitio", "T. Sitio", "Estado / Evid.", "Hallazgo de Calidad"]
    pdf.set_fill_color(15, 41, 66)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 7.5)
    for w, h in zip(m_widths, m_headers):
        pdf.cell(w, 6, _texto_pdf_seguro(h), border=1, fill=True)
    pdf.ln()

    pdf.set_text_color(30, 41, 59)
    pdf.set_font("Helvetica", size=7.2)
    for r in modelo["filas_matriz"]:
        vals = [r["ticket"], r["sitio"], r["mda"], r["t_mda"], r["sitio_tec"], r["t_sitio"], r["estado"], r["hallazgo"]]
        lineas_max = max(max(1, len(_texto_pdf_seguro(v)) // max(8, int(w * 0.48)) + 1) for w, v in zip(m_widths, vals))
        row_h = min(22, max(6, lineas_max * 4))
        if pdf.get_y() + row_h > 192:
            pdf.add_page()
        y_ini = pdf.get_y()
        x_cur = 10.0
        for w, v in zip(m_widths, vals):
            pdf.set_xy(x_cur, y_ini)
            pdf.rect(x_cur, y_ini, w, row_h)
            pdf.multi_cell(w, 3.8, _texto_pdf_seguro(v)[:140])
            x_cur += w
        pdf.set_y(y_ini + row_h)
    pdf.ln(4)

    # Sección 3 y 4: Hallazgos por Frente y Plan de Acción
    if pdf.get_y() > 155:
        pdf.add_page()
    pdf.set_font("Helvetica", "B", 10.5)
    pdf.set_text_color(15, 41, 66)
    pdf.cell(0, 6, _texto_pdf_seguro("3. HALLAZGOS POR FRENTE OPERATIVO (MESA DE AYUDA Y SOPORTE EN SITIO)"), ln=1)
    pdf.set_font("Helvetica", size=8)
    pdf.set_text_color(51, 65, 85)
    pdf.multi_cell(
        0,
        4.5,
        _texto_pdf_seguro(
            f"- Mesa de Ayuda: Cumplimiento ANS <= 15 min de {k['mda_pct']:.1f}%. Se refuerza priorización de cola de entrada y uso completo de plantillas.\n"
            f"- Soporte en Sitio: Primera respuesta < 1 h de {k['sitio_pct']:.1f}%. Se exige nota de contacto inicial dentro de la primera hora y evidencia de cierre."
        ),
    )
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 10.5)
    pdf.set_text_color(15, 41, 66)
    pdf.cell(0, 6, _texto_pdf_seguro("4. PLAN DE ACCION Y COMPROMISOS SEMANALES"), ln=1)
    p_widths = [45, 118, 52, 44]
    p_headers = ["Frente", "Accion Correctiva / Preventiva", "Responsable", "Plazo / Estado"]
    pdf.set_fill_color(15, 41, 66)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 7.8)
    for w, h in zip(p_widths, p_headers):
        pdf.cell(w, 6, _texto_pdf_seguro(h), border=1, fill=True)
    pdf.ln()
    pdf.set_text_color(30, 41, 59)
    pdf.set_font("Helvetica", size=7.5)
    for c in modelo["compromisos"]:
        vals = [c["frente"], c["accion"], c["responsable"], c["plazo"]]
        row_h = 10
        if pdf.get_y() + row_h > 192:
            pdf.add_page()
        y_ini = pdf.get_y()
        x_cur = 10.0
        for w, v in zip(p_widths, vals):
            pdf.set_xy(x_cur, y_ini)
            pdf.rect(x_cur, y_ini, w, row_h)
            pdf.multi_cell(w, 3.8, _texto_pdf_seguro(v)[:160])
            x_cur += w
        pdf.set_y(y_ini + row_h)

    out = pdf.output()
    return bytes(out) if isinstance(out, (bytes, bytearray)) else out.encode("latin-1")


def _set_cell_shading(cell: Any, fill_hex: str) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill_hex)
    tcPr.append(shd)


def exportar_informe_oficial_docx(
    df_aud: pd.DataFrame, df_plan: pd.DataFrame, resumen_narrativo: str = ""
) -> bytes:
    """Genera el Informe Semanal Oficial Colsof S.A.S. + Banco Agrario en Word (.docx)."""
    modelo = _construir_modelo_reporte(df_aud, df_plan, resumen_narrativo)
    k = modelo["k"]

    doc = Document()
    sec = doc.sections[0]
    sec.orientation = WD_ORIENT.LANDSCAPE
    sec.page_width = Inches(11.0)
    sec.page_height = Inches(8.5)
    sec.top_margin = Inches(0.55)
    sec.bottom_margin = Inches(0.55)
    sec.left_margin = Inches(0.55)
    sec.right_margin = Inches(0.55)

    # Encabezado con logos
    hdr_tbl = doc.add_table(rows=1, cols=2)
    hdr_tbl.autofit = False
    c_left, c_right = hdr_tbl.rows[0].cells
    c_left.width = Inches(6.2)
    c_right.width = Inches(3.7)

    p_eyebrow = c_left.paragraphs[0]
    r_eye = p_eyebrow.add_run("COLSOF S.A.S. · GESTIÓN DOCUMENTAL Y DE CALIDAD")
    r_eye.bold = True
    r_eye.font.size = Pt(8.5)
    r_eye.font.color.rgb = RGBColor(29, 78, 216)

    p_title = c_left.add_paragraph()
    r_title = p_title.add_run("Informe Semanal de Monitoreo de Calidad y ANS")
    r_title.bold = True
    r_title.font.size = Pt(17)
    r_title.font.color.rgb = RGBColor(15, 41, 66)

    p_logos = c_right.paragraphs[0]
    p_logos.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    if COLSOF_LOGO_PATH.exists():
        p_logos.add_run().add_picture(str(COLSOF_LOGO_PATH), width=Inches(1.55))
    p_logos.add_run("   ")
    if AGRARIO_LOGO_PATH.exists():
        p_logos.add_run().add_picture(str(AGRARIO_LOGO_PATH), width=Inches(1.55))

    p_meta = doc.add_paragraph()
    p_meta.add_run("Cliente / Contrato: ").bold = True
    p_meta.add_run("Banco Agrario de Colombia (DaaS / Mantenimiento)   |   ")
    p_meta.add_run("Frentes Evaluados: ").bold = True
    p_meta.add_run("Mesa de Ayuda y Soporte en Sitio   |   ")
    p_meta.add_run("Periodo Evaluado: ").bold = True
    p_meta.add_run(modelo["periodo"])

    # Sección 1
    p_s1 = doc.add_paragraph()
    r_s1 = p_s1.add_run("1. RESUMEN EJECUTIVO E INDICADORES CLAVE (KPIS)")
    r_s1.bold = True
    r_s1.font.size = Pt(11)
    r_s1.font.color.rgb = RGBColor(15, 41, 66)
    doc.add_paragraph(modelo["narrativa"])

    kpi_tbl = doc.add_table(rows=2, cols=5)
    kpi_tbl.style = "Table Grid"
    kpi_headers = ["Muestra Auditada", "Escalamiento MDA (≤ 15 min)", "1.ª Respuesta Sitio (< 1 h)", "Uso de Plantillas", "Alertas Activas en Sitio"]
    kpi_vals = [f"{k['total']} casos", f"{k['mda_pct']:.1f}%", f"{k['sitio_pct']:.1f}%", f"{k['plantilla_pct']:.1f}%", f"{k['alertas']} casos"]
    for idx_c, (h, v) in enumerate(zip(kpi_headers, kpi_vals)):
        ch = kpi_tbl.rows[0].cells[idx_c]
        _set_cell_shading(ch, "F1F5F9")
        rh = ch.paragraphs[0].add_run(h)
        rh.bold = True
        rh.font.size = Pt(8.5)
        cv = kpi_tbl.rows[1].cells[idx_c]
        rv = cv.paragraphs[0].add_run(v)
        rv.bold = True
        rv.font.size = Pt(11)
        rv.font.color.rgb = RGBColor(15, 41, 66)

    # Sección 2
    p_s2 = doc.add_paragraph()
    r_s2 = p_s2.add_run("\n2. MATRIZ DE AUDITORÍA DE CASOS (DETALLE OPERATIVO)")
    r_s2.bold = True
    r_s2.font.size = Pt(11)
    r_s2.font.color.rgb = RGBColor(15, 41, 66)

    m_headers = ["Ticket", "Sitio / Regional", "Analista MDA", "Tiempo Asignación", "Técnico Sitio", "Tiempo Resp. Sitio", "Estado / Evidencia", "Hallazgo de Calidad"]
    m_tbl = doc.add_table(rows=1, cols=8)
    m_tbl.style = "Table Grid"
    for idx_c, h in enumerate(m_headers):
        c = m_tbl.rows[0].cells[idx_c]
        _set_cell_shading(c, "0F2942")
        r = c.paragraphs[0].add_run(h)
        r.bold = True
        r.font.size = Pt(8)
        r.font.color.rgb = RGBColor(255, 255, 255)
    for r_data in modelo["filas_matriz"]:
        row_cells = m_tbl.add_row().cells
        vals = [r_data["ticket"], r_data["sitio"], r_data["mda"], r_data["t_mda"], r_data["sitio_tec"], r_data["t_sitio"], r_data["estado"], r_data["hallazgo"]]
        for idx_c, val in enumerate(vals):
            run = row_cells[idx_c].paragraphs[0].add_run(val)
            run.font.size = Pt(8)

    # Sección 3
    p_s3 = doc.add_paragraph()
    r_s3 = p_s3.add_run("\n3. HALLAZGOS POR FRENTE OPERATIVO")
    r_s3.bold = True
    r_s3.font.size = Pt(11)
    r_s3.font.color.rgb = RGBColor(15, 41, 66)
    doc.add_paragraph(f"A. Mesa de Ayuda: Cumplimiento ANS <= 15 min del {k['mda_pct']:.1f}%.", style="List Bullet")
    doc.add_paragraph(f"B. Soporte en Sitio: Primera respuesta < 1 h del {k['sitio_pct']:.1f}%.", style="List Bullet")

    # Sección 4
    p_s4 = doc.add_paragraph()
    r_s4 = p_s4.add_run("\n4. PLAN DE ACCIÓN Y COMPROMISOS SEMANALES")
    r_s4.bold = True
    r_s4.font.size = Pt(11)
    r_s4.font.color.rgb = RGBColor(15, 41, 66)
    p_tbl = doc.add_table(rows=1, cols=4)
    p_tbl.style = "Table Grid"
    for idx_c, h in enumerate(["Frente", "Acción Correctiva / Preventiva", "Responsable", "Plazo / Estado"]):
        c = p_tbl.rows[0].cells[idx_c]
        _set_cell_shading(c, "0F2942")
        r = c.paragraphs[0].add_run(h)
        r.bold = True
        r.font.size = Pt(8)
        r.font.color.rgb = RGBColor(255, 255, 255)
    for c_data in modelo["compromisos"]:
        rc = p_tbl.add_row().cells
        for idx_c, val in enumerate([c_data["frente"], c_data["accion"], c_data["responsable"], c_data["plazo"]]):
            run = rc[idx_c].paragraphs[0].add_run(val)
            run.font.size = Pt(8)

    sec.footer.paragraphs[0].text = "COLSOF S.A.S. · Informe Semanal de Monitoreo de Calidad y ANS (Banco Agrario de Colombia)"
    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.getvalue()


def exportar_excel_consolidado(df_aud: pd.DataFrame, df_plan: pd.DataFrame) -> bytes:
    """Genera un archivo .xlsx con múltiples hojas usando openpyxl."""
    buffer = io.BytesIO()
    resumen = pd.DataFrame([resumir_kpis(df_aud)])
    with pd.ExcelWriter(buffer, engine="openpyxl") as writer:
        df_aud.to_excel(writer, sheet_name="Auditoria_Tickets", index=False)
        df_plan.to_excel(writer, sheet_name="Plan_Accion", index=False)
        resumen.to_excel(writer, sheet_name="Resumen_Comite", index=False)
    buffer.seek(0)
    return buffer.getvalue()


def vista_matriz_y_reportes(df_aud: pd.DataFrame, df_plan: pd.DataFrame) -> None:
    """Vista 4: Matriz filtrable con semáforo visual, vista comité y exportación Excel/PDF/Word."""
    st.markdown(
        """
        <div class="exec-banner">
            <h1>Matriz Operativa y Reporte Exportable</h1>
            <p>Consolidado auditable con semáforo de cumplimiento y descarga directa en PDF, Word (.docx) y Excel (.xlsx)</p>
        </div>
        """,
        unsafe_allow_html=True,
    )
    if df_aud.empty:
        st.warning("No hay tickets para mostrar en la matriz operativa.")
        return

    busqueda = st.text_input("Buscar por Ticket ID, Analista, Técnico o Hallazgo")
    df_m = df_aud.copy()
    if busqueda.strip():
        q = busqueda.strip().lower()
        mask = df_m.apply(lambda r: q in " ".join(r.astype(str)).lower(), axis=1)
        df_m = df_m[mask]

    def estilo_puntaje(val: Any) -> str:
        if pd.isna(val):
            return ""
        v = float(val)
        if v >= 90:
            return "background-color: #dcfce7; color: #166534; font-weight: 600;"
        if v >= 75:
            return "background-color: #fef3c7; color: #92400e; font-weight: 600;"
        return "background-color: #fee2e2; color: #991b1b; font-weight: 600;"

    cols_visibles = [
        "Fecha_Auditoria",
        "Semana_Periodo",
        "Ticket_ID",
        "Sitio_Regional",
        "Frente",
        "Analista_MDA",
        "Minutos_Escalamiento",
        "Tecnico_Sitio",
        "Minutos_Respuesta_Sitio",
        "Uso_Plantilla",
        "Ortografia_Coherencia",
        "Evidencia_Adjunta",
        "Estado_Ticket",
        "Puntaje_Calidad",
        "Hallazgo_Detalle",
    ]
    st.dataframe(
        df_m[cols_visibles].style.map(estilo_puntaje, subset=["Puntaje_Calidad"]),
        use_container_width=True,
        hide_index=True,
    )

    col_d1, col_d2, col_d3 = st.columns(3)
    excel_bytes = exportar_excel_consolidado(df_m, df_plan)
    pdf_bytes = exportar_informe_oficial_pdf(df_m, df_plan)
    docx_bytes = exportar_informe_oficial_docx(df_m, df_plan)
    col_d1.download_button(
        label="Descargar Informe Oficial PDF (.pdf)",
        data=pdf_bytes,
        file_name=f"Informe_Calidad_ANS_Colsof_{date.today().isoformat()}.pdf",
        mime="application/pdf",
        type="primary",
    )
    col_d2.download_button(
        label="Descargar Informe Oficial Word (.docx)",
        data=docx_bytes,
        file_name=f"Informe_Calidad_ANS_Colsof_{date.today().isoformat()}.docx",
        mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    col_d3.download_button(
        label="Descargar Consolidado Excel (.xlsx)",
        data=excel_bytes,
        file_name=f"Consolidado_Calidad_ANS_{date.today().isoformat()}.xlsx",
        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )

    with st.expander("Vista Resumen para Comité Semanal de Calidad", expanded=True):
        k = resumir_kpis(df_m)
        st.markdown(
            f"""
            **Resumen Ejecutivo del Periodo Filtrado**
            - **Tickets Auditados:** {k['total']} registros
            - **Cumplimiento Escalamiento MDA (≤ 15 min):** {k['mda_pct']:.1f}% *(Meta: {META_ANS_PCT:.0f}%)*
            - **Cumplimiento 1.ª Respuesta en Sitio (< 1 hora):** {k['sitio_pct']:.1f}% *(Meta: {META_ANS_PCT:.0f}%)*
            - **Adherencia a Plantillas Estándar:** {k['plantilla_pct']:.1f}%
            - **Calidad de Redacción (Ortografía y Coherencia):** {k['ortografia_pct']:.1f}%
            - **Alertas Operativas Activas (Abiertos / Sin Evidencia):** {k['alertas']}
            """
        )


# ==============================================================================
# 7. ORQUESTADOR PRINCIPAL
# ==============================================================================

def _render_conector_persistencia_sidebar(
    df_aud: pd.DataFrame, df_plan: pd.DataFrame
) -> None:
    """Muestra estado de persistencia en GitHub y respaldos CSV descargables."""
    _, repo, branch = _obtener_github_config()
    with st.sidebar.expander("Persistencia en GitHub", expanded=not github_configurado()):
        st.caption(f"Repo: `{repo}` ({branch})")
        if github_configurado():
            st.success("Guardado automático activo en data/*.csv")
        else:
            st.caption(
                "Para guardar cambios permanentes desde Streamlit, agrega `GITHUB_TOKEN` en **Settings → Secrets**."
            )
        if not df_aud.empty:
            st.download_button(
                "Descargar auditoria_tickets.csv",
                data=df_aud.reindex(columns=COLUMNAS_AUDITORIA).fillna("").to_csv(index=False).encode("utf-8"),
                file_name="auditoria_tickets.csv",
                mime="text/csv",
                key="dl_gh_aud_csv",
            )
        if not df_plan.empty:
            st.download_button(
                "Descargar plan_accion.csv",
                data=df_plan.reindex(columns=COLUMNAS_PLAN_ACCION).fillna("").to_csv(index=False).encode("utf-8"),
                file_name="plan_accion.csv",
                mime="text/csv",
                key="dl_gh_plan_csv",
            )


def main() -> None:
    aplicar_estilos_corporativos()

    if COLSOF_LOGO_PATH.exists() and AGRARIO_LOGO_PATH.exists():
        c_logo1, c_logo2 = st.sidebar.columns(2)
        c_logo1.image(str(COLSOF_LOGO_PATH), use_container_width=True)
        c_logo2.image(str(AGRARIO_LOGO_PATH), use_container_width=True)
    st.sidebar.title("Calidad & ANS TI")
    st.sidebar.caption("Colsof S.A.S. · Banco Agrario de Colombia")

    modulo = st.sidebar.radio(
        "Navegación",
        [
            "Tablero Ejecutivo",
            "Rankings y Desempeño",
            "Registro de Auditoría",
            "Matriz Operativa y Reportes",
        ],
    )

    if st.sidebar.button("Actualizar Datos (Limpiar Caché)"):
        cargar_datos_github.clear()
        cargar_datos_sheets.clear()
        st.rerun()

    persistencia_error: Optional[str] = None
    conectado_remoto = False
    df_aud, df_plan = pd.DataFrame(columns=COLUMNAS_AUDITORIA), pd.DataFrame(columns=COLUMNAS_PLAN_ACCION)

    if github_configurado():
        _, repo, branch = _obtener_github_config()
        try:
            with st.spinner(f"Sincronizando base de datos en GitHub ({repo})..."):
                df_aud, df_plan = cargar_datos_github(repo, branch, True)
            conectado_remoto = True
            st.sidebar.success(f"GitHub conectado ({repo.split('/')[-1]})")
        except Exception as exc:
            persistencia_error = f"No se pudo sincronizar con GitHub ({repo}): {exc}"
    elif sheets_configurado():
        try:
            cache_sig = f"{(_obtener_credenciales_sa() or {}).get('client_email', '')}:{_obtener_spreadsheet_id_config() or SPREADSHEET_NAME}"
            with st.spinner("Sincronizando con Google Sheets (BD_Monitoreo_Calidad)..."):
                df_aud, df_plan = cargar_datos_sheets(cache_sig)
            conectado_remoto = True
            st.sidebar.success("Google Sheets conectado")
        except Exception as exc:
            persistencia_error = f"No se pudo sincronizar Google Sheets: {exc}"
    else:
        st.sidebar.info("Base del repo + sesión actual")

    if not conectado_remoto:
        df_aud, df_plan = cargar_datos_sesion_local()
        if persistencia_error:
            st.warning(f"⚠️ {persistencia_error} — Trabajando temporalmente con la copia local del repositorio.")
        else:
            st.info(
                "💡 **Persistencia automática en GitHub:** El tablero ya lee los datos de `data/` en tu repositorio. Para que cada auditoría nueva haga commit directo en GitHub, agrega únicamente `GITHUB_TOKEN = \"tu_token\"` en **Gestionar la aplicación → Settings → Secrets**."
            )

    _render_conector_persistencia_sidebar(df_aud, df_plan)

    df_filtrado, df_prev = aplicar_filtros_globales(df_aud)

    if modulo == "Tablero Ejecutivo":
        vista_tablero_ejecutivo(df_filtrado, df_prev)
    elif modulo == "Rankings y Desempeño":
        vista_rankings(df_filtrado)
    elif modulo == "Registro de Auditoría":
        vista_registro_auditoria(df_aud, df_plan)
    else:
        vista_matriz_y_reportes(df_filtrado, df_plan)


if __name__ == "__main__":
    main()
