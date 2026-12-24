import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SKILLS, checkSkill, checkSkillsSet, checkRepo } from './check-skills.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Mínima pero válida para una skill que exige key (todas las reglas aplican).
const SAMPLE = `---
name: generar
description: "Genera publicaciones de prueba con la voz de la marca para validar el chequeo de forma de las skills."
---

# generar

Genera publicaciones.

**English:** generates posts.

<!-- mcp:start -->
## Con el conector

Usa \`generar\` y sigue con \`estado_trabajo\`; repetida por el conector dentro de diez minutos no cobra otra vez. Para conectar, \`/mcp\`.
<!-- mcp:end -->

## Cómo

\`\`\`bash
curl -sS -X POST https://api.contentleader.ai/v1/generar \\
  -H 'Content-Type: application/json' \\
  -H 'X-CL-Client: skill' \\
  -H "Authorization: Bearer $CONTENTLEADER_API_KEY" \\
  -d '{"tema":"Cierre fiscal","canales":["instagram"],"esperar":60}'
\`\`\`

\`\`\`bash
curl -sS https://api.contentleader.ai/v1/trabajos/TRABAJO_ID \\
  -H 'X-CL-Client: skill' \\
  -H "Authorization: Bearer $CONTENTLEADER_API_KEY"
\`\`\`

Si falla, muestra el \`message\` y el \`signup_url\`. contentleader no publica en redes.

## Key

<!-- cli:start -->
Corre \`npx contentleader login\`.
<!-- cli:end -->
`;

const check = (text, dir = 'generar') => checkSkill(dir, text);

test('SKILLS: las cuatro, cuáles exigen key y su herramienta del conector', () => {
  assert.deepEqual(SKILLS, {
    'suena-a-robot': { needsKey: false, tool: 'suena_a_robot' },
    'brand-kit': { needsKey: false, tool: 'brand_kit_desde_url' },
    generar: { needsKey: true, tool: 'generar' },
    carrusel: { needsKey: true, tool: 'carrusel' },
  });
});

test('la muestra es válida', () => {
  assert.deepEqual(check(SAMPLE), []);
});

// La muestra pasada a brand-kit: su herramienta en vez de generar, y sin la
// regla de los trabajos (la consulta de trabajos es de las skills de pago).
const asBrandKit = (text) =>
  text.replace('name: generar', 'name: brand-kit')
    .replace('Usa `generar` y sigue con `estado_trabajo`; repetida por el conector dentro de diez minutos no cobra otra vez.', 'Usa `brand_kit_desde_url`.');

test('sin bearer ni aviso de publicación también es válida para una skill sin key', () => {
  const text = asBrandKit(SAMPLE)
    .replaceAll('-H "Authorization: Bearer $CONTENTLEADER_API_KEY"', '-H "X-Algo: $CONTENTLEADER_API_KEY"')
    .replace('contentleader no publica en redes.', '');
  assert.deepEqual(checkSkill('brand-kit', text), []);
});

test('sin bloque del conector, o con dos, o con marcadores sueltos', () => {
  const block = /<!-- mcp:start -->[\s\S]*?<!-- mcp:end -->\n\n/;
  assert.deepEqual(check(SAMPLE.replace(block, '')), ['mcp-block-count']);
  const two = SAMPLE.replace('## Key', '<!-- mcp:start -->\notro\n<!-- mcp:end -->\n\n## Key');
  assert.deepEqual(check(two), ['mcp-block-count']);
  assert.deepEqual(check(SAMPLE.replace('<!-- mcp:end -->', '')), ['mcp-block-count']);
});

test('el bloque del conector va antes del primer bloque de código', () => {
  const block = SAMPLE.match(/<!-- mcp:start -->[\s\S]*?<!-- mcp:end -->\n\n/)[0];
  const moved = SAMPLE.replace(block, '').replace('## Key', block + '## Key');
  assert.notEqual(moved, SAMPLE);
  assert.deepEqual(check(moved), ['mcp-block-place']);
});

test('el bloque del conector nombra la herramienta de la skill', () => {
  assert.deepEqual(check(SAMPLE.replace('Usa `generar`', 'Usa la herramienta')), ['mcp-tool']);
  // La de otra skill no cuenta.
  assert.deepEqual(check(SAMPLE.replace('Usa `generar`', 'Usa `carrusel`')), ['mcp-tool']);
});

test('el bloque del conector dice cómo conectarlo', () => {
  assert.deepEqual(check(SAMPLE.replace('Para conectar, `/mcp`.', 'Para conectar, apruébalo.')), ['mcp-connect']);
});

test('needsKey: el bloque manda a estado_trabajo y da la razón de no repetir por otra vía', () => {
  assert.deepEqual(check(SAMPLE.replace('sigue con `estado_trabajo`', 'sigue')), ['mcp-no-repeat']);
  assert.deepEqual(check(SAMPLE.replace('dentro de diez minutos', 'después')), ['mcp-no-repeat']);
  // Una skill sin key no necesita esa regla.
  assert.deepEqual(checkSkill('brand-kit', asBrandKit(SAMPLE)), []);
});

test('lo del conector fuera de su bloque: la variante de ClawHub lo quita y no debe quedar nada', () => {
  for (const word of ['`/mcp`', '`estado_trabajo`', '`listar_marcas`', '`brand_kit_desde_url`']) {
    assert.deepEqual(check(SAMPLE.replace('## Key', `Mira ${word}.\n\n## Key`)), ['mcp-outside-block'], word);
  }
  // La URL del servidor no es el comando /mcp, y el campo suena_a_robot de la
  // respuesta de la API tampoco cuenta.
  assert.deepEqual(check(SAMPLE.replace('## Key', 'El campo `suena_a_robot`.\n\n## Key')), []);
});

test('name distinto de la carpeta', () => {
  assert.deepEqual(check(SAMPLE.replace('name: generar', 'name: generador')), ['name-mismatch']);
});

test('name con forma inválida, aunque coincida', () => {
  assert.deepEqual(checkSkill('Generar', SAMPLE.replace('name: generar', 'name: Generar')), ['name-mismatch']);
});

test('sin frontmatter', () => {
  assert.deepEqual(check(SAMPLE.replace(/^---\n[\s\S]*?\n---\n/, '')), ['frontmatter']);
});

test('description en dos líneas, de 20 caracteres o de 600', () => {
  const twoLines = SAMPLE.replace('para validar el chequeo', 'para validar\n  el chequeo');
  assert.deepEqual(check(twoLines), ['description-format']);
  const folded = SAMPLE.replace(/description: ".*"/, 'description: >\n  Genera publicaciones de prueba con la voz de la marca para validar el chequeo.');
  assert.deepEqual(check(folded), ['description-format']);
  assert.deepEqual(check(SAMPLE.replace(/description: ".*"/, `description: "${'a'.repeat(20)}"`)), ['description-format']);
  assert.deepEqual(check(SAMPLE.replace(/description: ".*"/, `description: "${'a'.repeat(600)}"`)), ['description-format']);
  assert.deepEqual(check(SAMPLE.replace(/description: ".*"/, `description: "${'a'.repeat(500)}"`)), []);
  assert.deepEqual(check(SAMPLE.replace(/description: ".*"/, `description: "${'a'.repeat(60)}"`)), []);
});

test('sin resumen en inglés', () => {
  assert.deepEqual(check(SAMPLE.replace('**English:** generates posts.', 'English: generates posts.')), ['no-english-summary']);
});

test('sin ningún bloque curl', () => {
  // Se conserva la mención de la cabecera en prosa para aislar el problema.
  const text = SAMPLE.replace(/```bash\ncurl[\s\S]*?```\n/g, 'Manda `Authorization: Bearer $CONTENTLEADER_API_KEY`.\n');
  assert.deepEqual(check(text), ['no-curl']);
});

test('curl sin X-CL-Client: skill', () => {
  const text = SAMPLE.replace("  -H 'X-CL-Client: skill' \\\n  -H \"Authorization: Bearer $CONTENTLEADER_API_KEY\"\n```", '  -H "Authorization: Bearer $CONTENTLEADER_API_KEY"\n```');
  assert.notEqual(text, SAMPLE);
  assert.deepEqual(check(text), ['curl-header']);
});

test('curl con X-CL-Client de otro cliente', () => {
  const text = SAMPLE.replace("-H 'X-CL-Client: skill' \\\n  -H \"Authorization: Bearer $CONTENTLEADER_API_KEY\" \\\n  -d", "-H 'X-CL-Client: cli' \\\n  -H \"Authorization: Bearer $CONTENTLEADER_API_KEY\" \\\n  -d");
  assert.notEqual(text, SAMPLE);
  assert.deepEqual(check(text), ['curl-header']);
});

test('curl a otro host o fuera de /v1', () => {
  assert.deepEqual(check(SAMPLE.replace('https://api.contentleader.ai/v1/generar', 'https://evil.example/v1/generar')), ['curl-host']);
  assert.deepEqual(check(SAMPLE.replace('https://api.contentleader.ai/v1/generar', 'http://api.contentleader.ai/v1/generar')), ['curl-host']);
  assert.deepEqual(check(SAMPLE.replace('https://api.contentleader.ai/v1/generar', 'https://api.contentleader.ai/generar')), ['curl-host']);
});

test('curl con POST o -d sin Content-Type JSON', () => {
  assert.deepEqual(check(SAMPLE.replace("  -H 'Content-Type: application/json' \\\n", '')), ['curl-content-type']);
  const noExplicitPost = SAMPLE.replace("  -H 'Content-Type: application/json' \\\n", '').replace('-X POST ', '');
  assert.deepEqual(check(noExplicitPost), ['curl-content-type']);
});

test('sin signup_url', () => {
  assert.deepEqual(check(SAMPLE.replace('y el `signup_url`', '')), ['no-signup-url']);
});

test('sin npx contentleader login', () => {
  assert.deepEqual(check(SAMPLE.replace('Corre `npx contentleader login`.', 'Corre el CLI.')), ['no-login-hint']);
});

test('sin CONTENTLEADER_API_KEY', () => {
  const text = SAMPLE.replaceAll('$CONTENTLEADER_API_KEY', '$OTRA');
  assert.deepEqual(check(text), ['no-api-key-env']);
});

test('needsKey sin Authorization: Bearer', () => {
  const text = SAMPLE.replaceAll('"Authorization: Bearer $CONTENTLEADER_API_KEY"', '"X-Algo: $CONTENTLEADER_API_KEY"');
  assert.deepEqual(check(text), ['no-bearer']);
});

test('needsKey sin "no publica en redes"', () => {
  assert.deepEqual(check(SAMPLE.replace('contentleader no publica en redes.', '')), ['no-publish-disclaimer']);
});

test('npx fuera del bloque cli', () => {
  assert.deepEqual(check(SAMPLE.replace('## Key', 'Usa `npx contentleader generar`.\n\n## Key')), ['npx-outside-cli']);
});

test('npx dentro del bloque del conector se vale: ClawHub lo quita junto con el bloque', () => {
  const text = SAMPLE.replace('Para conectar, `/mcp`.', 'Para conectar, `/mcp`. Si se cae, `npx contentleader trabajo <id>` no cobra.');
  assert.notEqual(text, SAMPLE);
  assert.deepEqual(check(text), []);
});

test('dos bloques cli o ninguno, o marcadores sueltos', () => {
  const two = SAMPLE + '\n<!-- cli:start -->\nnada\n<!-- cli:end -->\n';
  assert.deepEqual(check(two), ['cli-block-count']);
  const none = SAMPLE.replace('<!-- cli:start -->\n', '').replace('<!-- cli:end -->\n', '').replace('Corre `npx contentleader login`.', 'Sin comandos.');
  assert.deepEqual(check(none), ['no-login-hint', 'cli-block-count']);
  const unclosed = SAMPLE.replace('<!-- cli:end -->\n', '');
  assert.ok(check(unclosed).includes('cli-block-count'));
  const reversed = SAMPLE.replace('<!-- cli:start -->', 'X').replace('<!-- cli:end -->', '<!-- cli:start -->').replace('X', '<!-- cli:end -->');
  assert.ok(check(reversed).includes('cli-block-count'));
});

test('description sin comillas dobles', () => {
  const unquoted = SAMPLE.replace(/description: "(.*)"/, 'description: $1');
  assert.notEqual(unquoted, SAMPLE);
  assert.deepEqual(check(unquoted), ['description-format']);
  const single = SAMPLE.replace(/description: "(.*)"/, "description: '$1'");
  assert.deepEqual(check(single), ['description-format']);
});

test('el bloque cli fuera de la sección Key', () => {
  const block = '<!-- cli:start -->\nCorre `npx contentleader login`.\n<!-- cli:end -->\n';
  const before = SAMPLE.replace(block, '').replace('## Cómo', block + '\n## Cómo');
  assert.notEqual(before, SAMPLE);
  assert.deepEqual(check(before), ['cli-block-place']);
  const afterAnother = SAMPLE.replace('## Key\n', '## Key\n\nObligatoria.\n\n## Otra\n');
  assert.deepEqual(check(afterAnother), ['cli-block-place']);
  // Un ### dentro de Key sigue siendo Key.
  assert.deepEqual(check(SAMPLE.replace('## Key\n', '## Key\n\n### Detalle\n')), []);
  // Una sección "## Keys" no es "## Key".
  assert.deepEqual(check(SAMPLE.replace('## Key\n', '## Keys\n')), ['cli-block-place']);
});

test('los curl en cercas ~~~ también se revisan', () => {
  const tildes = SAMPLE.replace(/```bash\n(curl[\s\S]*?)```\n/g, '~~~bash\n$1~~~\n');
  assert.ok(!tildes.includes('```'));
  assert.deepEqual(check(tildes), []);
  assert.deepEqual(check(tildes.replace('https://api.contentleader.ai/v1/generar', 'https://evil.example/v1/generar')), ['curl-host']);
  assert.deepEqual(check(tildes.replace("  -H 'Content-Type: application/json' \\\n", '')), ['curl-content-type']);
});

test('un curl en código en línea a otro host es curl-host', () => {
  const extra = (s) => SAMPLE.replace('## Key', `${s}\n\n## Key`);
  assert.deepEqual(check(extra('Prueba con `curl https://evil.example/v1/generar`.')), ['curl-host']);
  assert.deepEqual(check(extra('O `curl -sS http://api.contentleader.ai/v1/marcas`.')), ['curl-host']);
  // Una descarga con la URL de ejemplo no nombra host: no es problema.
  assert.deepEqual(check(extra("Bájala con `curl -sS -o imagen.png 'URL'`.")), []);
  assert.deepEqual(check(extra('Con `curl -sS https://api.contentleader.ai/v1/marcas` las listas.')), []);
});

test('el marcador cli:pointer: a lo más uno, y su npx no cuenta como suelto', () => {
  const pointer = '<!-- cli:pointer:start -->\nCon `npx contentleader` es más fácil: mira el final.\n<!-- cli:pointer:end -->\n\n';
  const one = SAMPLE.replace('## Key', pointer + '## Key');
  assert.deepEqual(check(one), []);
  const two = SAMPLE.replace('## Cómo', pointer + '## Cómo').replace('## Key', pointer + '## Key');
  assert.deepEqual(check(two), ['cli-pointer-count']);
  const unclosed = SAMPLE.replace('## Key', '<!-- cli:pointer:start -->\nnada\n\n## Key');
  assert.deepEqual(check(unclosed), ['cli-pointer-count']);
});

test('201 líneas es demasiado; 200 cabe', () => {
  const lines = SAMPLE.trimEnd().split('\n').length;
  assert.deepEqual(check(SAMPLE.trimEnd() + '\n'.repeat(200 - lines) + 'x\n'), []);
  assert.deepEqual(check(SAMPLE.trimEnd() + '\n'.repeat(201 - lines) + 'x\n'), ['too-long']);
});

test('el directorio skills/ tiene exactamente las cuatro', () => {
  assert.deepEqual(checkSkillsSet(['brand-kit', 'carrusel', 'generar', 'suena-a-robot']), []);
  assert.deepEqual(checkSkillsSet(['brand-kit', 'carrusel', 'generar', 'suena-a-robot', 'extra']), ['skills-set']);
  assert.deepEqual(checkSkillsSet(['brand-kit', 'carrusel', 'generar']), ['skills-set']);
});

test('el repo real cumple', async () => {
  assert.deepEqual(await checkRepo(ROOT), []);
});

test('las description de las cuatro skills son las literales', async () => {
  const expected = {
    'suena-a-robot':
      'Detecta si un texto suena a robot (patrones de estilo comunes en textos generados) y, si se pide, lo reescribe con voz humana. Úsala cuando la persona pregunte «¿esto suena a robot?» o «¿suena a IA?», pida revisar un post, caption o correo, o quiera humanizar un texto en español de México. English: detects AI-sounding Spanish text and rewrites it.',
    'brand-kit':
      'Arma el Brand Kit de una marca (propuesta, audiencias, voz y trato, palabras que sí y que no, colores) leyendo su sitio web. Úsala cuando la persona dé la URL de su negocio y quiera capturar o revisar su voz de marca. English: builds a Brand Kit from a website URL.',
    generar:
      'Genera publicaciones listas para Instagram, LinkedIn, X, Facebook, email, blog o YouTube con la voz de la marca y fuentes citadas. Requiere una cuenta de contentleader. Úsala cuando la persona pida escribir contenido para sus redes o su blog. English: generates on-brand posts; contentleader does not publish them.',
    carrusel:
      'Crea un carrusel listo para TikTok (1080×1920) e Instagram (1080×1440) sobre un tema, con la voz y la paleta de la marca, y descarga los PNG. Requiere una cuenta de contentleader. Úsala cuando la persona pida un carrusel. English: creates ready-to-post carousels as PNG files.',
  };
  assert.deepEqual((await readdir(join(ROOT, 'skills'))).sort(), Object.keys(expected).sort());
  for (const [name, description] of Object.entries(expected)) {
    const text = await readFile(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
    assert.ok(text.includes(`\ndescription: "${description}"\n`), name);
  }
});
