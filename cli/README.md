# contentleader

Cliente de línea de comandos de [contentleader](https://contentleader.ai): detecta si un texto suena a robot, arma un Brand Kit a partir de un sitio, y genera contenido y carruseles con tu marca.

*(English: command-line client for the contentleader API. Detect AI-sounding Spanish text, build a brand kit from a website, generate content and carousels. Zero runtime dependencies, Node 24 or newer.)*

No necesitas instalar nada: corre con `npx`. Requiere Node 24 o más reciente.

Es para tu terminal, CI y automatizaciones. En Claude Code o en otro cliente de chat lo más fácil es el conector de contentleader (`https://mcp.contentleader.ai/mcp`): lo agregas, apruebas en el navegador con tu cuenta y no hay key que guardar. Cómo, en <https://github.com/contentleader/suena-a-robot>.

## Empieza

```bash
npx contentleader suena-a-robot "En el mundo actual, la innovación no es un lujo. Es una necesidad. Y aquí viene lo interesante: casi nadie la mide."
```

`suena-a-robot` y `brand-kit` funcionan sin cuenta. Para el resto, conecta tu cuenta una vez:

```bash
npx contentleader login
```

Te muestra un enlace y un código: ábrelo, confirma que el código coincide y listo. La key queda guardada en tu equipo; nunca se imprime en pantalla ni pasa por el portapapeles.

## Comandos

| Comando | Qué hace | Ejemplo |
|---|---|---|
| `login` | Conecta tu cuenta de contentleader y guarda tu API key en este equipo. | `npx contentleader login` |
| `suena-a-robot` | Detecta si un texto suena a robot y, si quieres, lo reescribe. También lee de stdin. | `npx contentleader suena-a-robot "Texto que quieres revisar" --reescribir` |
| `brand-kit` | Arma un Brand Kit a partir de la URL de un sitio. Con `--guardar` lo guarda como marca en tu cuenta, y para eso necesitas cuenta. | `npx contentleader brand-kit https://sitio.mx` |
| `generar` | Genera contenido para uno o varios canales a partir de un tema. | `npx contentleader generar --tema "Lanzamiento de otoño" --canales instagram,linkedin --esperar` |
| `carrusel` | Genera un carrusel con sus láminas, caption y hashtags. | `npx contentleader carrusel --tema "5 errores al fijar precios" --plataformas tiktok,instagram --descargar ./carrusel` |
| `marcas` | Lista las marcas de tu cuenta. | `npx contentleader marcas` |
| `trabajo` | Consulta un trabajo por su id y, si es un carrusel listo, descarga sus imágenes. | `npx contentleader trabajo 9b8a7c6d-1234-4abc-8def-0123456789ab --descargar ./carrusel` |

Cada comando acepta `--help` con todas sus opciones. Con `--json`, la salida es solo JSON, lista para otro programa o para un agente. Si algo falla, stdout queda vacío: los errores de la API salen en stderr como JSON (`{"error":{"code":…,"message":…}}`) y los demás (de uso, de red o de descarga) salen en stderr como texto. Un trabajo que terminó en `fallido` no es un error del CLI: su JSON sale en stdout, con su `mensaje`, y el código de salida es `1`.

Un carrusel con `--descargar` guarda un PNG por lámina y plataforma (`tiktok/lamina-01.png`, `instagram/lamina-01.png`, …) y el texto para publicarlo en `caption.txt`. Si la descarga falla, el carrusel ya existe: el mensaje te dice cómo bajarlo con `trabajo <id> --descargar` sin pedir otro.

## Tu API key

- `CONTENTLEADER_API_KEY` tiene prioridad sobre la key que guardó `login`. Es la forma de usarlo en CI o desde un agente.
- Nunca se pasa como argumento: no hay `--key`, para que no quede en el historial de tu terminal ni en la lista de procesos.
- La key guardada vive en un archivo con permisos de lectura solo para ti (`0600`):

| Sistema | Ruta |
|---|---|
| Linux y macOS | `$XDG_CONFIG_HOME/contentleader/credentials.json`, o `~/.config/contentleader/credentials.json` si no defines la variable |
| Windows | `%APPDATA%\contentleader\credentials.json` |

Para desconectar un equipo, borra ese archivo. Para ver tus keys o revocar una: <https://contentleader.ai/agents>.

## Códigos de salida

| Código | Significa |
|---|---|
| `0` | Todo bien. |
| `1` | Falló la operación: la API devolvió un error (con su mensaje y, si aplica, el enlace para crear tu cuenta, conectar tu key o revisar tu plan), no hubo conexión, o un trabajo terminó en fallo. |
| `2` | Uso incorrecto: falta un argumento, una opción desconocida o una configuración que no se acepta. |

## Qué es (y qué no es)

Este paquete es un cliente delgado: solo habla HTTP con la API pública de contentleader. **No hay motor aquí**: ni reglas de detección, ni prompts, ni lógica de generación; todo eso vive en el servicio. No tiene dependencias de runtime.

Código, skills para agentes y ejemplos de la API: <https://github.com/contentleader/suena-a-robot>

Licencia MIT.
