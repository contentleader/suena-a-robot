# suena-a-robot

Detecta si tu texto en español suena a robot, arma el Brand Kit de tu marca desde su sitio y genera publicaciones y carruseles con tu voz, desde la terminal o desde tu agente de IA, con la API de [contentleader](https://contentleader.ai).

*English: open-source client and agent skills for the contentleader API. Detect AI-sounding Spanish text, build a brand kit from a website, and generate on-brand posts and carousels from the command line, Claude Code or any MCP client. contentleader does not publish to social networks.*

## Inicio rápido

Hay tres caminos. Los tres hablan con la misma API y con la misma cuenta de contentleader:

- **En Claude Code o en otro cliente de chat:** el conector. Lo agregas, lo apruebas en el navegador con tu cuenta y listo, sin keys.
- **En una terminal, en CI o en una automatización:** el CLI, conectado con `npx contentleader login` o con la variable `CONTENTLEADER_API_KEY`.
- **Sin cuenta:** `suena-a-robot` y `brand-kit` funcionan con el CLI o con la API directa, sin conectar nada. El conector, en cambio, pide tu cuenta para todo.

### 1. En Claude Code, con el plugin

Dentro de Claude Code:

```text
/plugin marketplace add contentleader/suena-a-robot
/plugin install contentleader@contentleader
```

Después corre `/mcp`. El servidor del plugin aparece como `plugin:contentleader:contentleader`, pendiente de autenticar: autentícalo y se abre tu navegador en contentleader. Ahí entras con tu cuenta (o la creas) y apruebas con un clic en «¿Conectar Claude a contentleader?». Al aprobar, el navegador regresa a Claude Code y las herramientas quedan listas. No hay key que copiar ni variable que definir.

Si el navegador no está en la misma computadora que Claude Code (por ejemplo, si usas Claude Code a distancia o apruebas desde el teléfono), la página de regreso, `http://localhost:…/callback?…`, no carga. Copia la dirección completa de la barra del navegador y pégala en Claude Code antes de dos minutos.

El plugin trae el conector y cuatro skills: `suena-a-robot`, `brand-kit`, `generar` y `carrusel`. Pídele a Claude cosas como «¿esto suena a robot?» o «hazme un carrusel de este tema y descárgalo»: con el conector usa sus herramientas, y sin él la API o el CLI. Nunca te pedirá que pegues una key en el chat. Las skills están en [skills/](skills/) y sirven también para otros agentes que lean archivos `SKILL.md`.

### 2. En cualquier cliente MCP, con el conector

El conector de contentleader es un servidor MCP remoto en `https://mcp.contentleader.ai/mcp`. Agrega esa URL en tu cliente, sin key ni cabeceras, y apruébalo en el navegador cuando te lo pida. [mcp.json](mcp.json) tiene la configuración lista para copiar. En Claude Code sin el plugin:

```bash
claude mcp add --transport http contentleader https://mcp.contentleader.ai/mcp
```

Si tu cliente no puede conectar la cuenta en el navegador, el conector también acepta una API key en la cabecera `Authorization: Bearer`. Crea tu key en [contentleader.ai/conectar](https://contentleader.ai/conectar?ref=skill), defínela como `CONTENTLEADER_API_KEY` en tu entorno, sin escribirla en el comando, y agrega el servidor con la referencia a la variable entre comillas simples. En Claude Code:

```bash
claude mcp add --transport http contentleader https://mcp.contentleader.ai/mcp --header 'Authorization: Bearer ${CONTENTLEADER_API_KEY}'
```

Con las comillas simples tu shell no cambia la variable por la key: la configuración guarda `${CONTENTLEADER_API_KEY}` y Claude Code la lee del entorno al conectarse, así que la key no queda en tu historial ni en claro. Esa forma solo sirve con la variable definida: sin ella, el conector no recibe una key válida y nunca te ofrece conectar tu cuenta. Por eso no la guardes en la configuración de un proyecto compartido, y no la agregues si ya tienes el plugin.

### 3. En tu terminal, con el CLI

No instalas nada: corre con `npx` y Node 24 o más reciente.

```bash
npx contentleader suena-a-robot "En el mundo actual, la innovación no es un lujo. Es una necesidad. Y aquí viene lo interesante: casi nadie la mide."
```

`suena-a-robot` y `brand-kit` funcionan sin cuenta. Para generar contenido y carruseles, conecta tu cuenta una vez:

```bash
npx contentleader login
```

Te muestra un enlace y un código. Ábrelo, confirma que el código coincide y listo: tu key queda guardada en tu equipo, sin copiarla ni pegarla en ningún lado. En CI o en una automatización, define en su lugar `CONTENTLEADER_API_KEY`. Más detalles en [cli/README.md](cli/README.md).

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

Cada `generar` y cada `carrusel` gasta una generación de tu plan, sea por el conector, el CLI o la API. `suena-a-robot` y `brand-kit` no. En [examples/](examples/) hay cuatro conversaciones de ejemplo con lo que hace el agente y, en las del CLI, lo que responde la API.

contentleader no publica en redes: te entrega el texto, las imágenes y el caption, y tú lo publicas o lo programas en la herramienta que uses.

## Qué se manda y qué no

- `suena-a-robot` manda el texto que quieres revisar. Ese texto no se guarda ni se registra: se revisa y se descarta. Si pides reescribirlo, además pasa por un modelo de lenguaje que produce la nueva versión.
- `brand-kit` manda la URL del sitio; `generar` y `carrusel`, el tema y los canales o plataformas que elijas.
- Si usas una key, vive solo en tu equipo, en un archivo que solo tú puedes leer (permisos `0600`), o en la variable `CONTENTLEADER_API_KEY` si la defines tú. El CLI nunca la imprime, nunca la recibe como argumento y solo la manda a la API de contentleader. Las imágenes se descargan sin ella. Con el conector no hay API key: tu cliente guarda la conexión que aprobaste (sus tokens). Para ver tus keys y tus conexiones, o revocar alguna: [contentleader.ai/agents](https://contentleader.ai/agents).
- Los errores traen un mensaje claro y, cuando aplica, el enlace para crear tu cuenta o subir de plan. Los topes de uso cambian; el mensaje de error siempre dice el vigente.

## Qué no hay aquí

Este repo es un cliente y documentación de la API, nada más. El motor vive en el servicio: aquí no hay reglas de detección, listas de frases, prompts ni lógica de generación. Puedes leer cada línea de lo que corre en tu equipo; el CLI no tiene dependencias.

## Crea tu cuenta

Para generar contenido y carruseles con tu marca, crea tu cuenta en [contentleader.ai](https://contentleader.ai/conectar?ref=skill&utm_source=github&utm_medium=readme&utm_campaign=suena-a-robot).

## Privacidad y términos

El uso del servicio se rige por el [aviso de privacidad](https://contentleader.ai/privacy) y los [términos y condiciones](https://contentleader.ai/terms) de contentleader.

## Licencia

MIT. Mira [LICENSE](LICENSE).
