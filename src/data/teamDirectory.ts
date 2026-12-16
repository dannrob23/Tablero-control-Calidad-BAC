export interface TeamMember {
  name: string;
  role: string;
  front: 'Mesa de Ayuda' | 'Soporte en Sitio';
  defaultSite: string;
}

export const TEAM_DIRECTORY: TeamMember[] = [
  // Mesa de Ayuda (3)
  {
    name: 'Juan Carlos Montoya Hernandez',
    role: 'Técnico Mesa de Ayuda',
    front: 'Mesa de Ayuda',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'Heidy Yuliana Castro Lara',
    role: 'Técnico Mesa de Ayuda',
    front: 'Mesa de Ayuda',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'Carlos Andres Torres Gordillo',
    role: 'Técnico Mesa de Ayuda',
    front: 'Mesa de Ayuda',
    defaultSite: 'Bogotá - Sede Central',
  },
  // Soporte en Sitio - Bogotá (9)
  {
    name: 'Santiago Andres Noel Jimenez',
    role: 'Técnico de soporte Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'Jesus Alfredo Jimenez',
    role: 'Técnico de soporte Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'Jean Rafael Piñeros Garavito',
    role: 'Técnico de soporte Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'Johan Sebastian Moreno Valencia',
    role: 'Técnico de soporte Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'Jorge Alexander Guio Orozco',
    role: 'Técnico de soporte Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'David Dabinson Cardenas Amaris',
    role: 'Técnico de soporte Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'Brayan Duvan Alvarez Vega',
    role: 'Técnico de soporte Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'Jaider Alejandro Bonilla',
    role: 'Técnico de soporte Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Bogotá - Sede Central',
  },
  {
    name: 'Yeison Yamir Ibarguen Leudo',
    role: 'Técnico de soporte Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Bogotá - Sede Central',
  },
  // Soporte en Sitio - Regional (14)
  {
    name: 'Carlos Miguel Jimenez Serrato',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Carlos Andres Bravo Martinez',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Diego Alejandro Hernandez Orozco',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Victor Alfonso Ulloa Acosta',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Carlos Enrique Cuchivaguen Forero',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'William Fernando Aldana Niño',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Andrey Timothy Rodriguez Martinez',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Jose Luis Contreras Valera',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Mabel Botina Ibarra',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Cristian Vargas Rodriguez',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Harol Arley Betancur Martinez',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Jonathan Felipe Jaraba Chalarca',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Cristian Camilo Tobon Gonzalez',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Cesar Augusto Porras Moncayo',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  // Soporte en Sitio - Operadores Centro de Copiado (3)
  {
    name: 'Yury Elizabeth Rico Hernandez',
    role: 'Técnico Operador de Centro de Copiado',
    front: 'Soporte en Sitio',
    defaultSite: 'Centro de Copiado',
  },
  {
    name: 'Milthon Alejandro Hernandez Murcia',
    role: 'Técnico Operador de Centro de Copiado',
    front: 'Soporte en Sitio',
    defaultSite: 'Centro de Copiado',
  },
  {
    name: 'Nicolas Guarnizo Cáceres',
    role: 'Técnico Operador de Centro de Copiado',
    front: 'Soporte en Sitio',
    defaultSite: 'Centro de Copiado',
  },
  // Soporte en Sitio - Regional adicionales & Regional Bogotá (4)
  {
    name: 'Miguel Angel Vega Arrieta',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Daniel Andres Torres Oviedo',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Jimmy Fabien Erazo Cerón',
    role: 'Técnico de soporte Regional',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional',
  },
  {
    name: 'Wilmar Lisandro García Garzón',
    role: 'Técnico de soporte Regional Bogotá',
    front: 'Soporte en Sitio',
    defaultSite: 'Regional Bogotá',
  },
];

export const MESA_DE_AYUDA_STAFF = TEAM_DIRECTORY.filter(
  (m) => m.front === 'Mesa de Ayuda'
);

export const SOPORTE_EN_SITIO_STAFF = TEAM_DIRECTORY.filter(
  (m) => m.front === 'Soporte en Sitio'
);

export const SITE_REGIONAL_OPTIONS = [
  'Bogotá - Sede Central',
  'Regional',
  'Regional Bogotá',
  'Centro de Copiado',
];

const PERSON_TOKEN_ALIASES: Record<string, string> = {
  jhon: 'johan',
  duban: 'duvan',
  jeison: 'yeison',
};

const PLACEHOLDER_PERSON_KEYS = new Set([
  '',
  'n a',
  'na',
  'sin asignar',
  'mda colsof',
  'mesa de ayuda',
  'soporte en sitio',
  'colsof',
]);

export function normalizePersonKey(value: string): string {
  const base = (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.,;:/\\_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return '';
  return base
    .split(' ')
    .map((tok) => PERSON_TOKEN_ALIASES[tok] || tok)
    .join(' ');
}

export function isPlaceholderPersonName(rawName: string): boolean {
  return PLACEHOLDER_PERSON_KEYS.has(normalizePersonKey(rawName));
}

function getTokens(normalized: string): string[] {
  return normalized.split(' ').filter((t) => t.length >= 2);
}

function tokenMatchesCandidate(targetToken: string, candidateTokens: string[]): boolean {
  return candidateTokens.some((ct) => {
    if (ct === targetToken) return true;
    if (targetToken.length >= 4 && ct.length >= 4) {
      return ct.startsWith(targetToken) || targetToken.startsWith(ct);
    }
    return false;
  });
}

export function findTeamMemberByName(rawName: string): TeamMember | undefined {
  const target = normalizePersonKey(rawName);
  if (isPlaceholderPersonName(target)) {
    return undefined;
  }

  // 1. Exact normalized match
  const exact = TEAM_DIRECTORY.find((m) => normalizePersonKey(m.name) === target);
  if (exact) return exact;

  // 2. Clean substring match (e.g. missing last surname)
  if (target.length >= 5) {
    const substrMatches = TEAM_DIRECTORY.filter((m) => {
      const candidate = normalizePersonKey(m.name);
      return candidate.includes(target) || target.includes(candidate);
    });
    if (substrMatches.length === 1) return substrMatches[0];
  }

  // 3. Token-overlap matching (handles reordered names, missing middle names/surnames, accented vs unaccented)
  const targetTokens = getTokens(target);
  if (targetTokens.length === 0) return undefined;

  const scored = TEAM_DIRECTORY.map((member) => {
    const candidateTokens = getTokens(normalizePersonKey(member.name));
    const hits = targetTokens.filter((tt) => tokenMatchesCandidate(tt, candidateTokens)).length;
    return { member, hits, candidateLen: candidateTokens.length };
  }).filter((item) => item.hits > 0);

  if (scored.length === 0) return undefined;

  if (targetTokens.length >= 2) {
    // Prefer candidates matching all target tokens
    const fullMatches = scored.filter((s) => s.hits === targetTokens.length);
    if (fullMatches.length === 1) return fullMatches[0].member;
    if (fullMatches.length > 1) {
      fullMatches.sort((a, b) => a.candidateLen - b.candidateLen);
      return fullMatches[0].member;
    }

    // Otherwise require at least 2 matching tokens and a unique best score
    scored.sort((a, b) => b.hits - a.hits || a.candidateLen - b.candidateLen);
    if (scored[0].hits >= 2 && (scored.length === 1 || scored[0].hits > scored[1].hits)) {
      return scored[0].member;
    }
    return undefined;
  }

  // Single token >= 4 chars: match only if it uniquely identifies one team member (e.g. "Dabinson")
  if (targetTokens[0].length >= 4 && scored.length === 1) {
    return scored[0].member;
  }
  return undefined;
}

export function canonicalizePersonName(rawName: string): string {
  const cleaned = (rawName || '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.toUpperCase() === 'N/A' || cleaned === '-') {
    return cleaned ? (cleaned.toUpperCase() === 'N/A' ? 'N/A' : cleaned) : 'N/A';
  }
  const matched = findTeamMemberByName(cleaned);
  return matched ? matched.name : cleaned;
}

export function getPersonGroupingKey(rawName: string): string {
  const matched = findTeamMemberByName(rawName);
  return normalizePersonKey(matched ? matched.name : rawName);
}
