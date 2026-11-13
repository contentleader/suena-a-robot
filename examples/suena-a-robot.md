# Ejemplo: «¿esto suena a robot?»

Una conversación con un agente que tiene la skill `suena-a-robot`. No hace falta cuenta.

## Lo que pide la persona

> ¿Esto suena a robot? Lo voy a subir a Instagram:
>
> «En el mundo actual, la innovación es clave para el éxito de tu negocio. Descubre cómo potenciar tu marca con nosotros.»

## Lo que corre el agente

Si puede correr comandos, usa el CLI:

```bash
npx contentleader suena-a-robot --canal instagram --json -- "En el mundo actual, la innovación es clave para el éxito de tu negocio. Descubre cómo potenciar tu marca con nosotros."
```

Si no, la misma llamada con `curl`:

```bash
curl -sS -X POST https://api.contentleader.ai/v1/suena-a-robot \
  -H 'Content-Type: application/json' \
  -H 'X-CL-Client: skill' \
  -d '{"text":"En el mundo actual, la innovación es clave para el éxito de tu negocio. Descubre cómo potenciar tu marca con nosotros.","canal":"instagram","reescribir":false}'
```

## Lo que responde la API

Abreviada: de los tics que trae, aquí va solo el primero, y sus textos son de ejemplo (los escribe la API en cada respuesta):

```json
{
  "suena_a_robot": true,
  "tics": [
    {
      "id": "apertura_generica",
      "label": "Apertura de manual",
      "excerpt": "En el mundo actual",
      "span": { "start": 0, "end": 18 },
      "explicacion": "Abrir con una generalidad suena a plantilla; empieza por lo que pasó."
    }
  ],
  "reescrito": null,
  "aviso": null,
  "detector": "contentleader voice-check v9",
  "cta": "Haz que suene a tu marca: https://contentleader.ai/conectar?ref=skill&utm_content=…"
}
```

## Lo que le contesta el agente

Le dice que sí suena a robot, le cita cada tic con su `label`, el fragmento y la `explicacion` tal como vinieron, y le pregunta si quiere una versión reescrita. Si dice que sí, repite la llamada con `"reescribir": true` (o `--reescribir` en el CLI) y le muestra `reescrito` como propuesta. Si la respuesta trae `aviso`, se lo muestra.

contentleader no publica en redes: la persona copia el texto final y lo sube ella.
