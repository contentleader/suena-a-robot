// Las únicas plataformas de un carrusel. Lista fija: lo que el servidor mande
// como llave nunca decide un nombre de archivo ni se imprime como plataforma.
export const PLATFORMS = ['tiktok', 'instagram'] as const;
export type Platform = (typeof PLATFORMS)[number];
