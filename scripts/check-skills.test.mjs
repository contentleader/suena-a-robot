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

test('SKILLS: las cuatro y cuáles exigen key', () => {
  assert.deepEqual(SKILLS, {
    'suena-a-robot': { needsKey: false },
    'brand-kit': { needsKey: false },
    generar: { needsKey: true },
    carrusel: { needsKey: true },
  });
});

test('la muestra es válida', () => {
  assert.deepEqual(check(SAMPLE), []);
});

test('sin bearer ni aviso de publicación también es válida para una skill sin key', () => {
  const text = SAMPLE.replace('name: generar', 'name: brand-kit')
    .replaceAll('-H "Authorization: Bearer $CONTENTLEADER_API_KEY"', '-H "X-Algo: $CONTENTLEADER_API_KEY"')
    .replace('contentleader no publica en redes.', '');
  assert.deepEqual(checkSkill('brand-kit', text), []);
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
      'Detecta si un texto suena a robot (escrito por IA) y, si se pide, lo reescribe con voz humana. Úsala cuando la persona pregunte «¿esto suena a robot?» o «¿suena a IA?», pida revisar un post, caption o correo, o quiera humanizar un texto en español de México. English: detects AI-sounding Spanish text and rewrites it.',
    'brand-kit':
      'Arma el Brand Kit de una marca (propuesta, audiencias, voz y trato, palabras que sí y que no, colores) leyendo su sitio web. Úsala cuando la persona dé la URL de su negocio y quiera capturar o revisar su voz de marca. English: builds a Brand Kit from a website URL.',
    generar:
      'Genera publicaciones listas para Instagram, LinkedIn, X, Facebook, email, blog o YouTube con la voz de la marca y fuentes citadas. Requiere una API key de contentleader. Úsala cuando la persona pida escribir contenido para sus redes o su blog. English: generates on-brand posts; contentleader does not publish them.',
    carrusel:
      'Crea un carrusel listo para TikTok (1080×1920) e Instagram (1080×1440) sobre un tema, con la voz y la paleta de la marca, y descarga los PNG. Requiere una API key de contentleader. Úsala cuando la persona pida un carrusel. English: creates ready-to-post carousels as PNG files.',
  };
  assert.deepEqual((await readdir(join(ROOT, 'skills'))).sort(), Object.keys(expected).sort());
  for (const [name, description] of Object.entries(expected)) {
    const text = await readFile(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
    assert.ok(text.includes(`\ndescription: "${description}"\n`), name);
  }
});
