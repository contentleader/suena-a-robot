# Ejemplo: «¿esto suena a robot?»

Una conversación con un agente que tiene la skill `suena-a-robot`. No hace falta cuenta.

## Lo que pide la persona

> ¿Esto suena a robot? Lo voy a subir a Instagram:
>
> «En el mundo actual, la innovación no es un lujo. Es una necesidad. Y aquí viene lo interesante: casi nadie la mide.»

## Lo que corre el agente

Si puede correr comandos, usa el CLI:

```bash
npx contentleader suena-a-robot --canal instagram --json -- "En el mundo actual, la innovación no es un lujo. Es una necesidad. Y aquí viene lo interesante: casi nadie la mide."
```

Si no, la misma llamada con `curl`:

```bash
curl -sS -X POST https://api.contentleader.ai/v1/suena-a-robot \
  -H 'Content-Type: application/json' \
  -H 'X-CL-Client: skill' \
  -d '{"text":"En el mundo actual, la innovación no es un lujo. Es una necesidad. Y aquí viene lo interesante: casi nadie la mide.","canal":"instagram","reescribir":false}'
```

## Lo que responde la API

Abreviada: de los tres tics que trae, aquí va solo uno:

```json
{
  "suena_a_robot": true,
  "tics": [
    {
      "id": "narrator_reveal",
      "label": "Revelación de narrador",
      "excerpt": "Y aquí viene lo interesante:",
      "span": { "start": 67, "end": 95 },
      "explicacion": "Anunciar que viene algo interesante ('Y aquí viene lo bueno…') retrasa la idea con una fórmula de narrador; dila directo.",
      "categoria": "muletilla",
      "peso": 2
    }
  ],
  "reescrito": null,
  "aviso": null,
  "detector": "contentleader voice-check v10",
  "cta": "Haz que suene a tu marca: https://contentleader.ai/conectar?ref=skill&…",
  "score": 5,
  "nivel": "robot",
  "tendencia": null,
  "senales_humanas": [],
  "guardia_formato": false,
  "piso_detector_previo": false,
  "detector_previo_tics": []
}
```

## Lo que le contesta el agente

Le dice «Suena a robot», le cita cada tic con su `label`, el fragmento y la `explicacion` tal como vinieron, y le pregunta si quiere una versión reescrita. Si dice que sí, repite la llamada con `"reescribir": true` (o `--reescribir` en el CLI) y le muestra `reescrito` como propuesta. Si la respuesta trae `aviso`, se lo muestra.

No le dice quién escribió el texto: el detector ve patrones de estilo, no autores. Los otros resultados posibles son «Dudoso, con tendencia a IA», «Dudoso, más humano», «Pocas señales de plantilla» y «No encontramos frases de plantilla»; con un dudoso le cuenta qué se encontró y deja que la persona decida.

contentleader no publica en redes: la persona copia el texto final y lo sube ella.
