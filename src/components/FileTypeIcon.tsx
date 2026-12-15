import type { ComponentType } from 'react';
import {
  IconBinary,
  IconBook,
  IconBraces,
  IconBrandAngular,
  IconBrandAndroid,
  IconBrandApple,
  IconBrandAstro,
  IconBrandCpp,
  IconBrandCSharp,
  IconBrandCss3,
  IconBrandDocker,
  IconBrandFlutter,
  IconBrandGit,
  IconBrandGolang,
  IconBrandGraphql,
  IconBrandHtml5,
  IconBrandJavascript,
  IconBrandKotlin,
  IconBrandNextjs,
  IconBrandNodejs,
  IconBrandNpm,
  IconBrandNuxt,
  IconBrandPhp,
  IconBrandPnpm,
  IconBrandPowershell,
  IconBrandPrisma,
  IconBrandPython,
  IconBrandReact,
  IconBrandRust,
  IconBrandSass,
  IconBrandSvelte,
  IconBrandSwift,
  IconBrandTerraform,
  IconBrandTypescript,
  IconBrandVite,
  IconBrandVue,
  IconBrandWindows,
  IconBrandYarn,
  IconCertificate,
  IconDatabase,
  IconDisc,
  IconFileSpreadsheet,
  IconFileText,
  IconFileTypePdf,
  IconFileTypePpt,
  IconFileWord,
  IconFileZip,
  IconKey,
  IconLicense,
  IconLock,
  IconMagnet,
  IconMathFunction,
  IconMovie,
  IconMusic,
  IconPackage,
  IconPhoto,
  IconSettings,
  IconTable,
  IconTool,
  IconTypography,
} from '@tabler/icons-react';
import { fileExtension } from '@/lib/format';
import { TerminalIcon } from './TerminalIcon';
import { useThemedFileIcon } from './ThemedIcon';

type IconComponent = ComponentType<{
  size?: number | string;
  stroke?: number;
  color?: string;
}>;

type Visual =
  | { type: 'icon'; Icon: IconComponent; color: string; name: string }
  | { type: 'badge'; text: string; bg: string; fg?: string; name: string };

const icon = (Icon: IconComponent, color: string, name: string): Visual => ({
  type: 'icon',
  Icon,
  color,
  name,
});

const badge = (text: string, bg: string, name: string, fg = '#ffffff'): Visual => ({
  type: 'badge',
  text,
  bg,
  fg,
  name,
});

const JAVASCRIPT = icon(IconBrandJavascript, '#c9a600', 'JavaScript');
const TYPESCRIPT = icon(IconBrandTypescript, '#3178c6', 'TypeScript');
const REACT = icon(IconBrandReact, '#149eca', 'React JSX');
const PYTHON = icon(IconBrandPython, '#3776ab', 'Python');
const RUST = icon(IconBrandRust, '#b7410e', 'Rust');
const GO = icon(IconBrandGolang, '#00a3c4', 'Go');
const KOTLIN = icon(IconBrandKotlin, '#7f52ff', 'Kotlin');
const CSHARP = icon(IconBrandCSharp, '#512bd4', 'C#');
const CPP = icon(IconBrandCpp, '#00599c', 'C++');
const PHP = icon(IconBrandPhp, '#777bb4', 'PHP');
const SWIFT = icon(IconBrandSwift, '#f05138', 'Swift');
const HTML = icon(IconBrandHtml5, '#e34f26', 'HTML');
const CSS = icon(IconBrandCss3, '#1572b6', 'CSS');
const SASS = icon(IconBrandSass, '#cc6699', 'Sass');
const VUE = icon(IconBrandVue, '#41b883', 'Vue');
const SVELTE = icon(IconBrandSvelte, '#ff3e00', 'Svelte');
const ASTRO = icon(IconBrandAstro, '#ff5d01', 'Astro');
const DOCKER = icon(IconBrandDocker, '#2496ed', 'Docker');
const GIT = icon(IconBrandGit, '#f05032', 'Git');
const POWERSHELL = icon(IconBrandPowershell, '#5391fe', 'PowerShell');
const FLUTTER = icon(IconBrandFlutter, '#02569b', 'Dart / Flutter');
const GRAPHQL = icon(IconBrandGraphql, '#e10098', 'GraphQL');
const PRISMA = icon(IconBrandPrisma, '#5b6b8c', 'Prisma');
const TERRAFORM = icon(IconBrandTerraform, '#844fba', 'Terraform');
const NPM = icon(IconBrandNpm, '#cb3837', 'npm');
const YARN = icon(IconBrandYarn, '#2c8ebb', 'Yarn');
const PNPM = icon(IconBrandPnpm, '#d99a00', 'pnpm');
const VITE = icon(IconBrandVite, '#646cff', 'Vite');
const NODE = icon(IconBrandNodejs, '#5fa04e', 'Node.js');
const ANGULAR = icon(IconBrandAngular, '#dd0031', 'Angular');
const NEXT = icon(IconBrandNextjs, '#8a8a8a', 'Next.js');
const NUXT = icon(IconBrandNuxt, '#00dc82', 'Nuxt');
const WINDOWS = icon(IconBrandWindows, '#0078d4', 'Windows');
const ANDROID = icon(IconBrandAndroid, '#3ddc84', 'Android');
const APPLE = icon(IconBrandApple, '#a0a0a0', 'Apple');
const JAVA = badge('JV', '#e76f00', 'Java');
const C = badge('C', '#283593', 'C');
const RUBY = badge('RB', '#701516', 'Ruby');
const MARKDOWN = badge('MD', '#083fa1', 'Markdown');
const JSON = icon(IconBraces, '#d4a900', 'JSON');
const YAML = badge('Y', '#cb171e', 'YAML');
const TOML = badge('T', '#9c4221', 'TOML');
const XML = badge('X', '#e37933', 'XML');
const SHELL = icon(TerminalIcon, '#4eaa25', 'Shell');
const SQL = icon(IconDatabase, '#00758f', 'SQL');
const MAKE = icon(IconTool, '#d35400', 'Make');
const CMAKE = badge('CM', '#064f8c', 'CMake');
const GRADLE = badge('GR', '#0a7b83', 'Gradle');
const SCALA = badge('SC', '#dc322f', 'Scala');
const LUA = badge('L', '#000080', 'Lua');
const PERL = badge('PL', '#39457e', 'Perl');
const R = badge('R', '#276dc3', 'R');
const ELIXIR = badge('EX', '#4b275f', 'Elixir');
const ERLANG = badge('ER', '#a90533', 'Erlang');
const HASKELL = badge('HS', '#5e5086', 'Haskell');
const CLOJURE = badge('CJ', '#5881d8', 'Clojure');
const FSHARP = badge('FS', '#378bba', 'F#');
const OCAML = badge('ML', '#d97706', 'OCaml');
const NIM = badge('N', '#e6c700', 'Nim', '#1a1a1a');
const ZIG = badge('Z', '#f7a41d', 'Zig', '#1a1a1a');
const V_LANG = badge('V', '#5363b8', 'V');
const SOLIDITY = badge('SO', '#4b4b4b', 'Solidity');
const ASSEMBLY = badge('ASM', '#6e4c13', 'Assembly');
const OBJC = badge('OC', '#438eff', 'Objective-C');
const GROOVY = badge('GV', '#4298b8', 'Groovy');
const VB = badge('VB', '#512bd4', 'Visual Basic');
const PROTO = badge('PB', '#4285f4', 'Protocol Buffers');
const TEX = icon(IconMathFunction, '#008080', 'TeX');
const TABLE = icon(IconTable, '#1d6f42', 'Table');
const IPYNB = badge('IPY', '#f37626', 'Jupyter notebook');
const SLN = badge('SLN', '#5c2d91', 'Visual Studio solution');
const BZL = badge('BZ', '#43a047', 'Bazel');
const CONFIG = icon(IconSettings, '#8a8a8a', 'Configuration');
const ENV = icon(IconKey, '#16a34a', 'Environment');
const LICENSE = icon(IconLicense, '#d4a900', 'License');
const LOCK = icon(IconLock, '#c28b00', 'Lockfile');
const TEXT = icon(IconFileText, '#8a8a8a', 'Text');
const IMAGE = icon(IconPhoto, '#8b5cf6', 'Image');
const VIDEO = icon(IconMovie, '#d946ef', 'Video');
const AUDIO = icon(IconMusic, '#ec4899', 'Audio');
const ARCHIVE = icon(IconFileZip, '#f97316', 'Archive');
const PDF = icon(IconFileTypePdf, '#dc2626', 'PDF');
const FONT = icon(IconTypography, '#7c3aed', 'Font');
const BINARY = icon(IconBinary, '#64748b', 'Binary');
const DATABASE = icon(IconDatabase, '#00758f', 'Database');
const CERTIFICATE = icon(IconCertificate, '#ca8a04', 'Certificate');
const DISC = icon(IconDisc, '#64748b', 'Disk image');
const MAGNET = icon(IconMagnet, '#dc2626', 'Torrent');
const BOOK = icon(IconBook, '#0ea5e9', 'E-book');
const PACKAGE = icon(IconPackage, '#f59e0b', 'Package');
const WORD = icon(IconFileWord, '#2b579a', 'Document');
const SLIDES = icon(IconFileTypePpt, '#d24726', 'Presentation');
const SHEET = icon(IconFileSpreadsheet, '#217346', 'Spreadsheet');
const D_LANG = badge('D', '#b03931', 'D');
const JULIA = badge('JL', '#9558b2', 'Julia');
const CRYSTAL = badge('CR', '#000000', 'Crystal');
const ELM = badge('ELM', '#60b5cc', 'Elm');
const SBT = badge('SBT', '#e12d39', 'SBT');
const CUDA = badge('CU', '#76b900', 'CUDA');
const METAL = badge('MTL', '#8a8a8a', 'Metal');
const GLSL = badge('GL', '#5586a4', 'GLSL');
const WGSL = badge('WG', '#7c3aed', 'WGSL');
const HLSL = badge('HL', '#5c2d91', 'HLSL');
const THRIFT = badge('TH', '#e11d48', 'Thrift');
const GRAPHVIZ = badge('DOT', '#2563eb', 'Graphviz');

const SPECIAL: Record<string, Visual> = {
  dockerfile: DOCKER,
  containerfile: DOCKER,
  '.dockerignore': DOCKER,
  'docker-compose.yml': DOCKER,
  'docker-compose.yaml': DOCKER,
  'compose.yml': DOCKER,
  'compose.yaml': DOCKER,
  'package.json': NPM,
  'package-lock.json': NPM,
  'npm-shrinkwrap.json': NPM,
  '.npmrc': NPM,
  '.npmignore': NPM,
  'pnpm-lock.yaml': PNPM,
  'pnpm-workspace.yaml': PNPM,
  'yarn.lock': YARN,
  '.yarnrc': YARN,
  'tsconfig.json': TYPESCRIPT,
  'jsconfig.json': JAVASCRIPT,
  'vite.config.ts': VITE,
  'vite.config.js': VITE,
  'vite.config.mjs': VITE,
  'vite.config.cjs': VITE,
  'angular.json': ANGULAR,
  'next.config.js': NEXT,
  'next.config.mjs': NEXT,
  'next.config.ts': NEXT,
  'nuxt.config.ts': NUXT,
  'nuxt.config.js': NUXT,
  'cargo.toml': RUST,
  'cargo.lock': LOCK,
  'rust-toolchain.toml': RUST,
  'rustfmt.toml': RUST,
  'go.mod': GO,
  'go.sum': GO,
  'go.work': GO,
  gemfile: RUBY,
  rakefile: RUBY,
  podfile: RUBY,
  brewfile: RUBY,
  vagrantfile: RUBY,
  makefile: MAKE,
  gnumakefile: MAKE,
  'cmakelists.txt': CMAKE,
  'build.gradle': GRADLE,
  'settings.gradle': GRADLE,
  'gradle.properties': GRADLE,
  'pom.xml': JAVA,
  pipfile: PYTHON,
  'pyproject.toml': PYTHON,
  'requirements.txt': PYTHON,
  '.nvmrc': NODE,
  '.node-version': NODE,
  '.gitignore': GIT,
  '.gitattributes': GIT,
  '.gitmodules': GIT,
  '.gitconfig': GIT,
  '.gitkeep': GIT,
  '.editorconfig': CONFIG,
  '.prettierrc': CONFIG,
  '.eslintrc': CONFIG,
  '.babelrc': CONFIG,
  codeowners: GIT,
  procfile: badge('P', '#7c3aed', 'Procfile'),
  jenkinsfile: badge('JK', '#d33833', 'Jenkinsfile'),
  justfile: badge('J', '#6b7280', 'Justfile'),
};

function specialVisual(lower: string): Visual | null {
  const exact = SPECIAL[lower];
  if (exact) return exact;
  if (lower.startsWith('dockerfile') || lower.startsWith('containerfile')) return DOCKER;
  if (lower.startsWith('makefile')) return MAKE;
  if (lower.startsWith('cmakelists')) return CMAKE;
  if (lower.startsWith('compose.')) return DOCKER;
  if (lower.startsWith('vite.config.')) return VITE;
  if (lower.startsWith('next.config.')) return NEXT;
  if (lower.startsWith('nuxt.config.')) return NUXT;
  if (lower.startsWith('tsconfig.')) return TYPESCRIPT;
  if (lower.startsWith('.env')) return ENV;
  if (lower.startsWith('license') || lower.startsWith('copying') || lower.startsWith('notice')) {
    return LICENSE;
  }
  if (
    lower.startsWith('readme') ||
    lower.startsWith('changelog') ||
    lower.startsWith('contributing')
  ) {
    return MARKDOWN;
  }
  if (lower.startsWith('docker-compose')) return DOCKER;
  if (lower.startsWith('requirements') && lower.endsWith('.txt')) return PYTHON;
  if (lower === '.python-version') return PYTHON;
  if (lower === '.ruby-version') return RUBY;
  if (lower === 'rust-toolchain') return RUST;
  if (lower === 'bun.lockb' || lower === 'bun.lock')
    return badge('BUN', '#fbf0df', 'Bun lockfile', '#1a1a1a');
  if (lower.startsWith('gradle')) return GRADLE;
  if (lower.endsWith('.gradle')) return GRADLE;
  return null;
}

const EXTENSIONS: Record<string, Visual> = {
  js: JAVASCRIPT,
  mjs: JAVASCRIPT,
  cjs: JAVASCRIPT,
  jsx: REACT,
  ts: TYPESCRIPT,
  mts: TYPESCRIPT,
  cts: TYPESCRIPT,
  tsx: TYPESCRIPT,
  py: PYTHON,
  pyw: PYTHON,
  pyi: PYTHON,
  pyc: PYTHON,
  rs: RUST,
  go: GO,
  java: JAVA,
  jar: JAVA,
  war: JAVA,
  class: JAVA,
  kt: KOTLIN,
  kts: KOTLIN,
  c: C,
  h: C,
  cc: CPP,
  cpp: CPP,
  cxx: CPP,
  hpp: CPP,
  hh: CPP,
  hxx: CPP,
  ipp: CPP,
  inl: CPP,
  cs: CSHARP,
  csx: CSHARP,
  csproj: CSHARP,
  rb: RUBY,
  rake: RUBY,
  gemspec: RUBY,
  php: PHP,
  phtml: PHP,
  swift: SWIFT,
  scala: SCALA,
  sc: SCALA,
  sh: SHELL,
  bash: SHELL,
  zsh: SHELL,
  fish: SHELL,
  ksh: SHELL,
  bats: SHELL,
  command: SHELL,
  ps1: POWERSHELL,
  psm1: POWERSHELL,
  psd1: POWERSHELL,
  lua: LUA,
  pl: PERL,
  pm: PERL,
  r: R,
  rmd: R,
  dart: FLUTTER,
  ex: ELIXIR,
  exs: ELIXIR,
  erl: ERLANG,
  hrl: ERLANG,
  hs: HASKELL,
  clj: CLOJURE,
  cljs: CLOJURE,
  cljc: CLOJURE,
  edn: CLOJURE,
  fs: FSHARP,
  fsi: FSHARP,
  fsx: FSHARP,
  fsproj: FSHARP,
  ml: OCAML,
  mli: OCAML,
  nim: NIM,
  zig: ZIG,
  v: V_LANG,
  sol: SOLIDITY,
  asm: ASSEMBLY,
  s: ASSEMBLY,
  m: OBJC,
  mm: OBJC,
  groovy: GROOVY,
  gvy: GROOVY,
  gradle: GRADLE,
  vb: VB,
  vbproj: VB,
  sql: SQL,
  graphql: GRAPHQL,
  gql: GRAPHQL,
  prisma: PRISMA,
  graphqls: GRAPHQL,
  proto: PROTO,
  tf: TERRAFORM,
  tfvars: TERRAFORM,
  tfstate: TERRAFORM,
  hcl: TERRAFORM,
  nix: badge('N', '#5277c3', 'Nix'),
  dockerfile: DOCKER,
  mk: MAKE,
  mak: MAKE,
  cmake: CMAKE,
  bzl: BZL,
  bazel: BZL,
  toml: TOML,
  yaml: YAML,
  yml: YAML,
  json: JSON,
  jsonc: JSON,
  json5: JSON,
  jsonl: JSON,
  ndjson: JSON,
  geojson: JSON,
  har: JSON,
  webmanifest: JSON,
  map: JSON,
  xml: XML,
  xsd: XML,
  xsl: XML,
  xslt: XML,
  html: HTML,
  htm: HTML,
  xhtml: HTML,
  css: CSS,
  scss: SASS,
  sass: SASS,
  less: CSS,
  styl: CSS,
  vue: VUE,
  svelte: SVELTE,
  astro: ASTRO,
  md: MARKDOWN,
  mdx: MARKDOWN,
  markdown: MARKDOWN,
  qmd: MARKDOWN,
  rst: TEXT,
  adoc: TEXT,
  txt: TEXT,
  log: TEXT,
  text: TEXT,
  csv: TABLE,
  tsv: TABLE,
  xls: SHEET,
  xlsx: SHEET,
  parquet: TABLE,
  avro: TABLE,
  orc: TABLE,
  sqlite: DATABASE,
  sqlite3: DATABASE,
  db: DATABASE,
  mdb: DATABASE,
  pdf: PDF,
  png: IMAGE,
  jpg: IMAGE,
  jpeg: IMAGE,
  gif: IMAGE,
  webp: IMAGE,
  avif: IMAGE,
  svg: IMAGE,
  ico: IMAGE,
  bmp: IMAGE,
  tiff: IMAGE,
  tif: IMAGE,
  heic: IMAGE,
  mp4: VIDEO,
  mov: VIDEO,
  mkv: VIDEO,
  avi: VIDEO,
  webm: VIDEO,
  m4v: VIDEO,
  mp3: AUDIO,
  wav: AUDIO,
  flac: AUDIO,
  aac: AUDIO,
  ogg: AUDIO,
  m4a: AUDIO,
  zip: ARCHIVE,
  tar: ARCHIVE,
  gz: ARCHIVE,
  tgz: ARCHIVE,
  bz2: ARCHIVE,
  xz: ARCHIVE,
  zst: ARCHIVE,
  '7z': ARCHIVE,
  rar: ARCHIVE,
  ttf: FONT,
  otf: FONT,
  woff: FONT,
  woff2: FONT,
  eot: FONT,
  exe: BINARY,
  dll: BINARY,
  so: BINARY,
  dylib: BINARY,
  bin: BINARY,
  o: BINARY,
  a: BINARY,
  lib: BINARY,
  obj: BINARY,
  wasm: BINARY,
  pem: CERTIFICATE,
  crt: CERTIFICATE,
  cer: CERTIFICATE,
  key: CERTIFICATE,
  p12: CERTIFICATE,
  pfx: CERTIFICATE,
  dmg: DISC,
  iso: DISC,
  torrent: MAGNET,
  epub: BOOK,
  mobi: BOOK,
  lock: LOCK,
  ini: CONFIG,
  cfg: CONFIG,
  conf: CONFIG,
  properties: CONFIG,
  env: ENV,
  plist: APPLE,
  pbxproj: APPLE,
  xcconfig: APPLE,
  entitlements: APPLE,
  storyboard: APPLE,
  xib: APPLE,
  ipa: APPLE,
  apk: ANDROID,
  aab: ANDROID,
  pkg: PACKAGE,
  deb: PACKAGE,
  rpm: PACKAGE,
  msi: WINDOWS,
  bat: WINDOWS,
  cmd: WINDOWS,
  sln: SLN,
  ipynb: IPYNB,
  tex: TEX,
  latex: TEX,
  bib: TEX,
  d: D_LANG,
  jl: JULIA,
  cr: CRYSTAL,
  elm: ELM,
  sbt: SBT,
  cu: CUDA,
  cuh: CUDA,
  metal: METAL,
  glsl: GLSL,
  vert: GLSL,
  frag: GLSL,
  geom: GLSL,
  comp: GLSL,
  shader: GLSL,
  wgsl: WGSL,
  hlsl: HLSL,
  thrift: THRIFT,
  dot: GRAPHVIZ,
  gv: GRAPHVIZ,
  psql: SQL,
  plsql: SQL,
  xaml: XML,
  razor: CSHARP,
  cshtml: CSHARP,
  liquid: HTML,
  twig: HTML,
  njk: HTML,
  jinja: HTML,
  j2: HTML,
  doc: WORD,
  docx: WORD,
  rtf: WORD,
  odt: WORD,
  ppt: SLIDES,
  pptx: SLIDES,
  odp: SLIDES,
  keynote: SLIDES,
  xlsm: SHEET,
  xlsb: SHEET,
  ods: SHEET,
  hbs: HTML,
  handlebars: HTML,
  ejs: HTML,
  pug: HTML,
  haml: HTML,
};

export function FileTypeIcon({ name, size = 15 }: { name: string; size?: number }) {
  // A theme of VS Code may have an icon for this file; the icons of the app
  // are used for everything a theme does not name.
  const themed = useThemedFileIcon(name, size);
  if (themed) return themed;

  const lower = name.toLowerCase();
  const visual = specialVisual(lower) ?? EXTENSIONS[fileExtension(lower)] ?? TEXT;

  if (visual.type === 'badge') {
    const fontSize =
      visual.text.length >= 3
        ? Math.max(6, Math.round(size * 0.34))
        : visual.text.length === 2
          ? Math.max(6, Math.round(size * 0.42))
          : Math.max(7, Math.round(size * 0.5));
    return (
      <span
        className="dd-file-badge"
        title={visual.name}
        aria-label={visual.name}
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(3, Math.round(size * 0.22)),
          background: visual.bg,
          color: visual.fg ?? '#fff',
          fontSize,
          letterSpacing: visual.text.length > 2 ? -0.35 : -0.1,
        }}
      >
        {visual.text}
      </span>
    );
  }

  return (
    <span className="dd-file-icon" title={visual.name} aria-label={visual.name}>
      <visual.Icon size={size} stroke={size >= 28 ? 1.35 : 1.6} color={visual.color} />
    </span>
  );
}
