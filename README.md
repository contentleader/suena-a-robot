# suena-a-robot

Detecta si tu texto en español suena a robot, arma el Brand Kit de tu marca desde su sitio y genera publicaciones y carruseles con tu voz, desde la terminal o desde tu agente de IA, con la API de [contentleader](https://contentleader.ai).

*English: open-source client and agent skills for the contentleader API. Detect AI-sounding Spanish text, build a brand kit from a website, and generate on-brand posts and carousels from the command line, Claude Code or any MCP client. contentleader does not publish to social networks.*

## Inicio rápido

Hay tres caminos. Los tres hablan con la misma API.

### 1. En tu terminal, con el CLI

No instalas nada: corre con `npx` y Node 24 o más reciente.

```bash
npx contentleader suena-a-robot "En el mundo actual, la innovación es clave para el éxito de tu negocio."
```

`suena-a-robot` y `brand-kit` funcionan sin cuenta. Para generar contenido y carruseles, conecta tu cuenta una vez:

```bash
npx contentleader login
```

Te muestra un enlace y un código. Ábrelo, confirma que el código coincide y listo: tu key queda guardada en tu equipo, sin copiarla ni pegarla en ningún lado. Más detalles en [cli/README.md](cli/README.md).

### 2. En Claude Code, con las skills

Dentro de Claude Code:

```text
/plugin marketplace add contentleader/suena-a-robot
/plugin install contentleader@contentleader
```

El plugin trae cuatro skills: `suena-a-robot`, `brand-kit`, `generar` y `carrusel`. Pídele a Claude cosas como «¿esto suena a robot?» o «hazme un carrusel de este tema y descárgalo», y Claude sabe cómo llamar a la API. Cuando haga falta tu key, te pedirá conectar tu cuenta con `npx contentleader login`; nunca te pedirá que la pegues en el chat. Las skills están en [skills/](skills/) y sirven también para otros agentes que lean archivos `SKILL.md`.

### 3. En cualquier cliente MCP, con el servidor remoto

El servidor MCP de contentleader vive en `https://mcp.contentleader.ai/mcp`. Con Claude Code, define antes `CONTENTLEADER_API_KEY` en tu entorno, sin escribir la key en el comando, y agrega el servidor con la referencia a la variable entre comillas simples:

```bash
claude mcp add --transport http --scope project contentleader https://mcp.contentleader.ai/mcp --header 'Authorization: Bearer ${CONTENTLEADER_API_KEY}'
```

Con las comillas simples tu shell no cambia la variable por la key: el `.mcp.json` de tu proyecto guarda `${CONTENTLEADER_API_KEY}`, la misma forma que [mcp.json](mcp.json), y Claude Code la lee del entorno al conectarse. Así la key no queda en tu historial ni en claro en la configuración.

Para otros clientes, [mcp.json](mcp.json) tiene la configuración lista para copiar a la de tu cliente (en Claude Code, al `.mcp.json` de tu proyecto). El plugin de Claude Code no la carga solo: con `CONTENTLEADER_API_KEY` sin definir, la cabecera no se puede armar y la conexión falla. Define antes la variable con tu key, que creas en [contentleader.ai/conectar](https://contentleader.ai/conectar?ref=skill). Sin key, el MCP ofrece solo la herramienta `suena_a_robot`: quita el bloque `headers` y listo.

## Comandos del CLI

| Comando | Qué hace | Ejemplo |
|---|---|---|
| `login` | Conecta tu cuenta de contentleader y guarda tu API key en este equipo. | `npx contentleader login` |
| `suena-a-robot` | Detecta si un texto suena a robot y, si quieres, lo reescribe. | `npx contentleader suena-a-robot "Texto que quieres revisar" --reescribir` |
| `brand-kit` | Arma un Brand Kit a partir de la URL de un sitio. | `npx contentleader brand-kit https://sitio.mx` |
| `generar` | Genera contenido para uno o varios canales a partir de un tema. | `npx contentleader generar --tema "Lanzamiento de otoño" --canales instagram,linkedin --esperar` |
| `carrusel` | Genera un carrusel con sus láminas, caption y hashtags. | `npx contentleader carrusel --tema "5 errores al fijar precios" --plataformas tiktok,instagram --descargar ./carrusel` |
| `marcas` | Lista las marcas de tu cuenta. | `npx contentleader marcas` |
| `trabajo` | Consulta un trabajo por su id y, si es un carrusel listo, descarga sus imágenes. | `npx contentleader trabajo 9b8a7c6d-1234-4abc-8def-0123456789ab --descargar ./carrusel` |

Cada `generar` y cada `carrusel` gasta una generación de tu plan. `suena-a-robot` y `brand-kit` no. En [examples/](examples/) hay tres conversaciones de ejemplo con lo que corre el agente y lo que responde la API.

contentleader no publica en redes: te entrega el texto, las imágenes y el caption, y tú lo publicas o lo programas en la herramienta que uses.

## Qué se manda y qué no

- `suena-a-robot` manda el texto que quieres revisar. Ese texto no se guarda ni se registra: se revisa y se descarta. Si pides reescribirlo, además pasa por un modelo de lenguaje que produce la nueva versión.
- `brand-kit` manda la URL del sitio; `generar` y `carrusel`, el tema y los canales o plataformas que elijas.
- Tu key vive solo en tu equipo, en un archivo que solo tú puedes leer (permisos `0600`), o en la variable `CONTENTLEADER_API_KEY` si la defines tú. El CLI nunca la imprime, nunca la recibe como argumento y solo la manda a la API de contentleader. Las imágenes se descargan sin ella. Para ver tus keys o revocar una: [contentleader.ai/agents](https://contentleader.ai/agents).
- Los errores traen un mensaje claro y, cuando aplica, el enlace para crear tu cuenta o subir de plan. Los topes de uso cambian; el mensaje de error siempre dice el vigente.

## Qué no hay aquí

Este repo es un cliente y documentación de la API, nada más. El motor vive en el servicio: aquí no hay reglas de detección, listas de frases, prompts ni lógica de generación. Puedes leer cada línea de lo que corre en tu equipo; el CLI no tiene dependencias.

## Crea tu cuenta

Para generar contenido y carruseles con tu marca, crea tu cuenta en [contentleader.ai](https://contentleader.ai/conectar?ref=skill&utm_source=github&utm_medium=readme&utm_campaign=suena-a-robot).

## Licencia

MIT. Mira [LICENSE](LICENSE).
