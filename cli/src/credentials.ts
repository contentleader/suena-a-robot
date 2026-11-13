// Dónde y cómo se guarda la API key en el equipo de la persona.
//
// - Permisos 0600 (y directorio 0700): la key da acceso a la cuenta, y en un
//   equipo compartido cualquier otro usuario podría leer un archivo abierto.
// - Escritura atómica: se escribe a un temporal del mismo directorio y se hace
//   `rename`. Un Ctrl-C o un disco lleno a media escritura no puede dejar un
//   credentials.json truncado que después se lea como "sin key" y borre, sin
//   avisar, una sesión que sí servía. El temporal nace ya con 0600 (no se
//   crea abierto y luego se cierra) y se borra si algo falla.
// - macOS usa ~/.config, no ~/Library/Application Support: así coincide con la
//   documentación de Linux y con herramientas como `gh`.
import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import type { Deps } from './deps.js';

export type StoredCredentials = {
  api_key: string;
  prefijo: string | null;
  workspace: { id: string; nombre: string } | null;
  // Fecha ISO de cuando se guardó.
  guardada: string;
};

type PathDeps = Pick<Deps, 'env' | 'platform' | 'homedir'>;

export function configDir(deps: PathDeps): string {
  if (deps.platform === 'win32') {
    const appData = deps.env.APPDATA?.trim() || win32.join(deps.homedir(), 'AppData', 'Roaming');
    return win32.join(appData, 'contentleader');
  }
  const xdg = deps.env.XDG_CONFIG_HOME?.trim();
  return posix.join(xdg || posix.join(deps.homedir(), '.config'), 'contentleader');
}

export function credentialsPath(deps: PathDeps): string {
  const dir = configDir(deps);
  return deps.platform === 'win32' ? win32.join(dir, 'credentials.json') : posix.join(dir, 'credentials.json');
}

export async function saveCredentials(deps: PathDeps, creds: StoredCredentials): Promise<string> {
  const path = credentialsPath(deps);
  const dir = configDir(deps);
  // Si el directorio ya existe no se toca: es del usuario y puede tener los
  // permisos que él eligió.
  await mkdir(dir, { recursive: true, mode: 0o700 });

  // Solo los cuatro campos conocidos: nada más (un código de dispositivo, por
  // ejemplo) debe terminar en disco por un descuido del llamador.
  const body =
    JSON.stringify(
      { api_key: creds.api_key, prefijo: creds.prefijo, workspace: creds.workspace, guardada: creds.guardada },
      null,
      2,
    ) + '\n';

  // El sufijo aleatorio evita que dos `login` simultáneos pisen el mismo
  // temporal; `wx` falla en vez de abrir uno ajeno.
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  // Solo se borra lo que este proceso llegó a crear: si `open` falla con
  // EEXIST, el temporal es de alguien más.
  let created = false;
  try {
    const handle = await open(tmp, 'wx', 0o600);
    created = true;
    try {
      await handle.writeFile(body, 'utf8');
      // Sin esto, un corte de luz tras el rename podría dejar el archivo vacío.
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, path);
  } catch (e) {
    if (created) await unlink(tmp).catch(() => undefined);
    throw e;
  }
  return path;
}

export async function readStoredKey(deps: PathDeps): Promise<string | null> {
  let raw: string;
  try {
    raw = await readFile(credentialsPath(deps), 'utf8');
  } catch {
    return null;
  }
  try {
    const key = (JSON.parse(raw) as { api_key?: unknown } | null)?.api_key;
    return typeof key === 'string' && key.trim() ? key.trim() : null;
  } catch {
    return null;
  }
}

// La variable de entorno gana: es la forma de CI y de agentes, y quien la
// define espera que mande aunque haya un login viejo en el equipo. Una vacía
// se ignora, porque el servidor trata un Authorization vacío como key inválida.
export async function resolveApiKey(deps: PathDeps): Promise<string | null> {
  const fromEnv = deps.env.CONTENTLEADER_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  return readStoredKey(deps);
}
