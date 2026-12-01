/**
 * Datos de la demo: zonas, lugares, personas y autos de la Ciudad de Buenos
 * Aires. Todo se genera de forma determinista a partir de listas fijas, así
 * cada corrida de la demo produce exactamente los mismos datos.
 */

export const CONTRASENA_DEMO = 'Demo2026!';

/**
 * Polígonos rectangulares (lat, lng) que no se superponen. Los ids son fijos:
 * el servicio Python guarda los reportes por zona en su propia base, y con ids
 * nuevos en cada preparación se acumularían reportes de zonas que ya no existen.
 */
export const ZONAS = Object.freeze({
  microcentro: {
    id: '1b6f2c3e-5a4d-4e7b-9c1a-0d2e3f4a5b01',
    nombre: 'Microcentro',
    sur: -34.615,
    norte: -34.595,
    oeste: -58.39,
    este: -58.365,
  },
  palermo: {
    id: '1b6f2c3e-5a4d-4e7b-9c1a-0d2e3f4a5b02',
    nombre: 'Palermo',
    sur: -34.595,
    norte: -34.575,
    oeste: -58.44,
    este: -58.41,
  },
  belgrano: {
    id: '1b6f2c3e-5a4d-4e7b-9c1a-0d2e3f4a5b03',
    nombre: 'Belgrano',
    sur: -34.57,
    norte: -34.55,
    oeste: -58.47,
    este: -58.445,
  },
});

export function poligonoWkt({ sur, norte, oeste, este }) {
  return `POLYGON((${oeste} ${sur}, ${este} ${sur}, ${este} ${norte}, ${oeste} ${norte}, ${oeste} ${sur}))`;
}

export const LUGARES = Object.freeze({
  obelisco: { lat: -34.6037, lng: -58.3816 },
  plazaDeMayo: { lat: -34.6083, lng: -58.3712 },
  galeriasPacifico: { lat: -34.5991, lng: -58.3748 },
  floridaYCorrientes: { lat: -34.6033, lng: -58.3772 },
  plazaSerrano: { lat: -34.5886, lng: -58.4304 },
  plazaItalia: { lat: -34.581, lng: -58.421 },
  palermoHollywood: { lat: -34.5843, lng: -58.4373 },
  barrancasDeBelgrano: { lat: -34.5615, lng: -58.4519 },
  juramentoYCabildo: { lat: -34.5625, lng: -58.456 },
});

const NOMBRES = [
  'Martina',
  'Sofía',
  'Valentina',
  'Camila',
  'Lucía',
  'Julieta',
  'Florencia',
  'Agustina',
  'Micaela',
  'Rocío',
  'Mateo',
  'Santiago',
  'Tomás',
  'Joaquín',
  'Facundo',
  'Nicolás',
  'Matías',
  'Franco',
  'Gonzalo',
  'Ezequiel',
  'Lautaro',
  'Federico',
  'Leandro',
  'Sebastián',
  'Mariano',
  'Gustavo',
  'Claudio',
  'Marcela',
  'Silvina',
  'Graciela',
  'Héctor',
  'Raúl',
  'Walter',
  'Daniel',
  'Cristian',
  'Paula',
  'Romina',
  'Natalia',
  'Diego',
  'Pablo',
];

const APELLIDOS = [
  'González',
  'Rodríguez',
  'Gómez',
  'Fernández',
  'López',
  'Díaz',
  'Martínez',
  'Pérez',
  'García',
  'Sánchez',
  'Romero',
  'Sosa',
  'Álvarez',
  'Torres',
  'Ruiz',
  'Ramírez',
  'Flores',
  'Acosta',
  'Benítez',
  'Medina',
  'Herrera',
  'Suárez',
  'Aguirre',
  'Giménez',
  'Gutiérrez',
  'Pereyra',
  'Molina',
  'Castro',
  'Ortiz',
  'Silva',
  'Ledesma',
  'Vázquez',
  'Quiroga',
  'Ferreyra',
  'Domínguez',
  'Cabrera',
  'Ríos',
  'Correa',
  'Villalba',
  'Godoy',
];

const AUTOS = [
  ['Toyota', 'Etios'],
  ['Chevrolet', 'Onix'],
  ['Fiat', 'Cronos'],
  ['Volkswagen', 'Gol Trend'],
  ['Peugeot', '208'],
  ['Renault', 'Logan'],
  ['Ford', 'Ka'],
  ['Chevrolet', 'Prisma'],
  ['Toyota', 'Corolla'],
  ['Volkswagen', 'Voyage'],
  ['Nissan', 'Versa'],
  ['Citroën', 'C4 Lounge'],
];

const COLORES = ['Blanco', 'Gris plata', 'Negro', 'Rojo', 'Azul', 'Gris oscuro'];

/** Quita tildes y espacios para armar un email: «José Pérez» → «jose.perez». */
function paraEmail(texto) {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, '');
}

function persona(indice, desplazamiento) {
  const nombre = NOMBRES[(indice * 7 + desplazamiento) % NOMBRES.length];
  const apellido = APELLIDOS[(indice * 13 + desplazamiento * 3) % APELLIDOS.length];
  return {
    nombre: `${nombre} ${apellido}`,
    email: `${paraEmail(nombre)}.${paraEmail(apellido)}${indice + 1}@correo.com.ar`,
  };
}

/** Patente: formato Mercosur (AB123CD) desde 2016, formato viejo (ABC123) antes. */
function patente(indice, anio) {
  const letra = (n) => String.fromCharCode(65 + (n % 26));
  const numero = String(indice % 1000).padStart(3, '0');
  return anio >= 2016
    ? `A${letra(indice)}${numero}${letra(indice * 7)}${letra(Math.floor(indice / 26))}`
    : `${letra(indice * 3)}${letra(indice * 5)}${letra(Math.floor(indice / 26) + 3)}${numero}`;
}

export function choferes(cantidad) {
  return Array.from({ length: cantidad }, (_, i) => {
    const [marca, modelo] = AUTOS[i % AUTOS.length];
    const anio = 2014 + (i % 10);
    return {
      ...persona(i, 1),
      vehiculo: {
        patente: patente(i, anio),
        marca,
        modelo,
        anio,
        color: COLORES[i % COLORES.length],
      },
    };
  });
}

export function pasajeros(cantidad) {
  return Array.from({ length: cantidad }, (_, i) => persona(i, 17));
}

/**
 * Reparto de los choferes por barrio. La demo depende de esto: Palermo tiene
 * pocos choferes (para que suba el multiplicador) y Belgrano solo dos (para
 * mostrar una oferta que vence y pasa al siguiente).
 */
export const REPARTO = Object.freeze({ belgrano: 2, palermo: 3 });
