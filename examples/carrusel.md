# Ejemplo: hazme un carrusel de este tema y descárgalo

Una conversación con un agente que tiene la skill `carrusel`. Necesita cuenta: cada carrusel gasta una generación del plan.

## Lo que pide la persona

> Hazme un carrusel sobre los 5 errores más comunes al fijar precios en un negocio pequeño y descárgalo.

## Lo que hace el agente

Primero confirma: «Voy a crear un carrusel para TikTok e Instagram sobre "5 errores al fijar precios en un negocio pequeño". Gasta una generación de tu plan y tarda unos minutos. ¿Le doy?». Con el sí, corre:

```bash
npx contentleader carrusel --tema "5 errores al fijar precios en un negocio pequeño" --plataformas tiktok,instagram --descargar ./carrusel --json
```

En cuanto el trabajo existe, el CLI escribe en stderr (el id es de ejemplo):

```text
Trabajo 5e4d3c2b-aaaa-4bbb-8ccc-ddddeeeeffff creado. Si esta espera se interrumpe, no pidas otro: npx contentleader trabajo 5e4d3c2b-aaaa-4bbb-8ccc-ddddeeeeffff --descargar ./carrusel
```

Si su entorno corta el comando antes de que termine, el agente no lo vuelve a correr: retoma con ese mismo comando de `trabajo`, que no gasta nada.

## Lo que responde la API

Con `--json`, stdout trae el trabajo listo (abreviado; valores inventados, URLs recortadas):

```json
{
  "trabajo_id": "5e4d3c2b-aaaa-4bbb-8ccc-ddddeeeeffff", "tipo": "carrusel", "estado": "listo",
  "consulta": "/v1/trabajos/5e4d3c2b-aaaa-4bbb-8ccc-ddddeeeeffff", "creado": "2026-11-13T18:10:02.100000+00:00",
  "laminas": [
    { "n": 1, "rol": "gancho", "texto": "Tu precio no es lo que crees",
      "imagenes": { "tiktok": "https://…/1-tiktok.png?token=…", "instagram": "https://…/1-ig.png?token=…" } },
    { "n": 2, "rol": "error", "texto": "Copiar el precio de la competencia",
      "imagenes": { "tiktok": "https://…/2-tiktok.png?token=…", "instagram": "https://…/2-ig.png?token=…" } }
  ],
  "caption": "Cinco errores que te cuestan clientes sin que lo notes.",
  "hashtags": ["#precios", "#emprendedores", "#negociospequeños"],
  "zip": { "tiktok": "https://…/carrusel-tiktok.zip?token=…", "instagram": "https://…/carrusel-instagram.zip?token=…" },
  "avisos": [],
  "fuentes": []
}
```

Y en stderr, lo que quedó en disco:

```text
Archivos guardados en /ruta/de/tu/proyecto/carrusel:
  caption.txt
  tiktok/lamina-01.png
  instagram/lamina-01.png
  …
```

## Lo que le contesta el agente

Le dice dónde quedaron los PNG (TikTok de 1080×1920 e Instagram de 1080×1440), le muestra el caption y los hashtags (también están en `caption.txt`) y, si hay `avisos`, se los muestra tal cual.

contentleader no publica en redes: la persona sube las láminas o las programa en la herramienta que use.
