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

function stripAccents(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function findTeamMemberByName(rawName: string): TeamMember | undefined {
  const target = stripAccents(rawName);
  if (!target) return undefined;
  return TEAM_DIRECTORY.find((m) => {
    const candidate = stripAccents(m.name);
    return (
      candidate === target ||
      candidate.includes(target) ||
      target.includes(candidate)
    );
  });
}
