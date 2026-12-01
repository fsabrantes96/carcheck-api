import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Arquivos que o docker compose leria junto (override) ou no lugar do
// docker-compose.yml. Um override com `ports:` publicaria a porta de novo.
const OTHER_COMPOSE_FILES = [
  'docker-compose.override.yml',
  'docker-compose.override.yaml',
  'docker-compose.yaml',
  'compose.yaml',
  'compose.yml',
  'compose.override.yaml',
  'compose.override.yml',
];

const REPO_ROOT = new URL('../../', import.meta.url);

const FORBIDDEN_KEY = /\b(network_mode|include|extends)\b['"]?\s*:/;

/**
 * Devolve as entradas de porta publicadas (sintaxe curta) de um compose, sem
 * parser de YAML. Fecha do lado seguro: a sintaxe longa (`target:`,
 * `published:`, `host_ip:`), a lista em linha (`ports: [...]`) e o item vazio
 * lançam erro em vez de passar despercebidos.
 */
function publishedPorts(composeText: string): string[] {
  const lines = composeText.replace(/\r\n/g, '\n').split('\n');
  const ports: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    // network_mode ignora ports; include e extends trazem outro arquivo.
    if (FORBIDDEN_KEY.test(lines[i])) {
      throw new Error(`chave não é aceita no compose: ${lines[i].trim()}`);
    }
    const header = /^(\s*)ports:(.*)$/.exec(lines[i]);
    if (!header) {
      // Qualquer outra grafia ("ports":, ports :, { ports: ... }) fecha.
      if (lines[i].includes('ports')) {
        throw new Error(`grafia de ports não reconhecida: ${lines[i].trim()}`);
      }
      continue;
    }
    if (header[2].replace(/\s+#.*$/, '').trim() !== '') {
      throw new Error(`ports em linha não é aceito: ${lines[i].trim()}`);
    }
    const indent = header[1].length;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line.trim() === '' || /^\s*#/.test(line)) continue;
      const lineIndent = line.length - line.trimStart().length;
      // O YAML aceita os itens da lista no mesmo recuo da chave.
      if (lineIndent < indent) break;
      if (lineIndent === indent && !line.trimStart().startsWith('-')) break;
      const item = /^\s*-\s*(.*)$/.exec(line);
      if (!item) {
        throw new Error(`sintaxe longa de ports não é aceita: ${line.trim()}`);
      }
      ports.push(portEntry(item[1]));
    }
  }
  return ports;
}

function portEntry(raw: string): string {
  const quoted = /^(['"])(.*?)\1\s*(#.*)?$/.exec(raw);
  const value = quoted ? quoted[2] : raw.replace(/\s+#.*$/, '').trim();
  if (value === '') {
    throw new Error('entrada de ports vazia');
  }
  if (!quoted && /:\s|:$/.test(value)) {
    throw new Error(`sintaxe longa de ports não é aceita: ${value}`);
  }
  return value;
}

/** Nomes da raiz que o docker compose leria além do docker-compose.yml. */
function composeFileProblems(names: string[]): string[] {
  const others = new Set(OTHER_COMPOSE_FILES.map((name) => name.toLowerCase()));
  return names.filter((name) => others.has(name.toLowerCase()));
}

function composeWithPort(entry: string): string {
  const lines = ['services:', '  db:', '    ports:', `      - ${entry}`];
  return lines.join('\n');
}

describe('publishedPorts', () => {
  it.each([
    ["'5432:5432'", '5432:5432'],
    ['"5432:5432"', '5432:5432'],
    ['5432:5432', '5432:5432'],
    ['"0.0.0.0:5432:5432"', '0.0.0.0:5432:5432'],
    ["'127.0.0.1:5432:5432'", '127.0.0.1:5432:5432'],
    ['"127.0.0.1:5432:5432"', '127.0.0.1:5432:5432'],
    ['127.0.0.1:5432:5432', '127.0.0.1:5432:5432'],
    ["'[::]:5432:5432'", '[::]:5432:5432'],
    ['"[::]:5432:5432"', '[::]:5432:5432'],
  ])('extrai %s como %s', (entry, expected) => {
    expect(publishedPorts(composeWithPort(entry))).toEqual([expected]);
  });

  it('ignora o comentário no fim da entrada', () => {
    const text = composeWithPort("'127.0.0.1:5432:5432' # banco");
    expect(publishedPorts(text)).toEqual(['127.0.0.1:5432:5432']);
  });

  it('junta as portas de mais de um serviço', () => {
    const text = [
      'services:',
      '  db:',
      '    ports:',
      "      - '127.0.0.1:5432:5432'",
      '  cache:',
      '    ports:',
      "      - '6379:6379'",
      '',
    ].join('\n');
    expect(publishedPorts(text)).toEqual(['127.0.0.1:5432:5432', '6379:6379']);
  });

  it('aceita os itens no mesmo recuo da chave ports:', () => {
    const text = [
      'services:',
      '  db:',
      '    ports:',
      "    - '5432:5432'",
      "    - '127.0.0.1:6379:6379'",
      '',
    ].join('\n');
    expect(publishedPorts(text)).toEqual(['5432:5432', '127.0.0.1:6379:6379']);
  });

  it('devolve lista vazia quando não há ports', () => {
    const text = ['services:', '  db:', '    image: postgres', ''].join('\n');
    expect(publishedPorts(text)).toEqual([]);
  });

  it('lança erro na sintaxe longa (target/published/host_ip)', () => {
    const text = [
      'services:',
      '  db:',
      '    ports:',
      '      - target: 5432',
      '        published: 5432',
      '        host_ip: 127.0.0.1',
      '',
    ].join('\n');
    expect(() => publishedPorts(text)).toThrow(/sintaxe longa/);
  });

  it('lança erro na lista em linha (ports: [...])', () => {
    const text = [
      'services:',
      '  db:',
      "    ports: ['127.0.0.1:5432:5432']",
      '',
    ].join('\n');
    expect(() => publishedPorts(text)).toThrow(/ports em linha/);
  });

  it.each([
    ['"ports": (aspas duplas)', '    "ports":'],
    ["'ports': (aspas simples)", "    'ports':"],
    ['ports : (espaço antes dos dois-pontos)', '    ports :'],
  ])('lança erro na grafia %s', (_name, header) => {
    const lines = ['services:', '  db:', header, "      - '5432:5432'"];
    expect(() => publishedPorts(lines.join('\n'))).toThrow(/grafia de ports/);
  });

  it('lança erro no mapa em linha (db: { ports: [...] })', () => {
    const text = ['services:', "  db: { ports: ['5432:5432'] }", ''].join('\n');
    expect(() => publishedPorts(text)).toThrow(/grafia de ports/);
  });

  it('lança erro na âncora em linha (x-db: &db { ports: [...] })', () => {
    const text = [
      "x-db: &db { ports: ['5432:5432'] }",
      'services:',
      '  db:',
      '    <<: *db',
      '',
    ].join('\n');
    expect(() => publishedPorts(text)).toThrow(/grafia de ports/);
  });

  it('lança erro em network_mode: host', () => {
    const text = ['services:', '  db:', '    network_mode: host'].join('\n');
    expect(() => publishedPorts(text)).toThrow(/não é aceita no compose/);
  });

  it('lança erro em include:', () => {
    const text = ['include:', '  - infra/db.yml', 'services: {}'].join('\n');
    expect(() => publishedPorts(text)).toThrow(/não é aceita no compose/);
  });

  it('lança erro em extends:', () => {
    const text = [
      'services:',
      '  db:',
      '    extends:',
      '      file: base.yml',
      '      service: db',
      '',
    ].join('\n');
    expect(() => publishedPorts(text)).toThrow(/não é aceita no compose/);
  });
});

describe('composeFileProblems', () => {
  it('devolve lista vazia quando só existe o docker-compose.yml', () => {
    expect(composeFileProblems(['docker-compose.yml'])).toEqual([]);
  });

  it.each(OTHER_COMPOSE_FILES)('devolve %s', (name) => {
    expect(composeFileProblems(['docker-compose.yml', name])).toEqual([name]);
  });

  it('não diferencia maiúsculas (DOCKER-COMPOSE.OVERRIDE.YML)', () => {
    expect(composeFileProblems(['DOCKER-COMPOSE.OVERRIDE.YML'])).toEqual([
      'DOCKER-COMPOSE.OVERRIDE.YML',
    ]);
  });

  it('ignora arquivos sem relação (package.json, compose.txt)', () => {
    expect(composeFileProblems(['package.json', 'compose.txt'])).toEqual([]);
  });
});

describe('docker-compose.yml', () => {
  function readCompose(): string {
    const path = fileURLToPath(new URL('docker-compose.yml', REPO_ROOT));
    return readFileSync(path, 'utf8');
  }

  it('publica ao menos uma porta', () => {
    expect(publishedPorts(readCompose()).length).toBeGreaterThan(0);
  });

  it('publica toda porta só em 127.0.0.1', () => {
    const ports = publishedPorts(readCompose());
    const exposed = ports.filter((entry) => !entry.startsWith('127.0.0.1:'));
    expect(exposed).toEqual([]);
  });

  it('não existe outro arquivo de compose na raiz que o docker compose leria junto ou no lugar do docker-compose.yml', () => {
    const names = readdirSync(fileURLToPath(REPO_ROOT));
    expect(composeFileProblems(names)).toEqual([]);
  });
});
