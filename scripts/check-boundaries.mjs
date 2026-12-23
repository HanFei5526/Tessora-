import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import ts from 'typescript';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const paths = read('package.json').workspaces;
const rules = {
  contracts: [], spatial: ['contracts', 'geometry-adapter'],
  'geometry-adapter': ['contracts'], geometry: ['contracts', 'geometry-adapter'],
  'floorplan-gen': ['contracts', 'spatial'],
  design: ['contracts', 'geometry'], ai: ['contracts', 'floorplan-gen'], fixtures: ['contracts'],
  web: ['contracts', 'geometry-adapter', 'spatial', 'geometry', 'design', 'ai', 'fixtures', 'floorplan-gen'],
  api: ['contracts', 'ai', 'floorplan-gen'],
};
const packages = new Map(paths.map(path => {
  const manifest = read(path + '/package.json');
  return [manifest.name, { path: resolve(path), manifest }];
}));
const errors = [];
const graph = new Map();
const compilerOptions = { moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext };
function owner(file) {
  return [...packages.entries()].find(([, pkg]) => {
    const relative = file.slice(pkg.path.length);
    return file.startsWith(pkg.path) && /^[\\/]/.test(relative);
  })?.[0];
}

for (const [name, pkg] of packages) {
  const allowed = rules[name.slice('@tessora/'.length)];
  const dependencies = Object.keys(pkg.manifest.dependencies ?? {});
  const externals = name === '@tessora/web' ? ['react', 'react-dom'] : name === '@tessora/geometry-adapter' ? ['clipper2-wasm'] : [];
  if (name === '@tessora/web') externals.push('three', 'three-gpu-pathtracer', 'three-mesh-bvh');
  const permitted = [...allowed.map(value => '@tessora/' + value), ...externals];
  for (const dep of dependencies) {
    if (!permitted.includes(dep)) errors.push(name + ' cannot declare ' + dep);
  }
  const files = ts.sys.readDirectory(pkg.path, ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'], ['**/node_modules/**', '**/dist/**']);
  for (const source of files) {
    const file = resolve(source);
    const content = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const edges = [];
    graph.set(file, edges);
    const report = detail => errors.push(file + ': ' + detail);
    function check(specifier) {
      if (specifier.startsWith('.')) {
        const target = ts.resolveModuleName(specifier, file, compilerOptions, ts.sys).resolvedModule?.resolvedFileName;
        const destination = resolve(target ?? resolve(dirname(file), specifier));
        if (owner(destination) !== name) report('cross-package relative import ' + specifier);
        if (target) edges.push(destination);
        return;
      }
      const segments = specifier.split('/');
      const dependency = segments.slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
      if (isAbsolute(specifier) || !permitted.includes(dependency) || !dependencies.includes(dependency)
        || (packages.has(dependency) && dependency !== specifier
          && !(name === '@tessora/api' && ['@tessora/floorplan-gen/precedents','@tessora/floorplan-gen/knowledge'].includes(specifier)))) report('disallowed import ' + specifier);
    }
    function checkLiteral(node) {
      if (node && ts.isStringLiteralLike(node)) check(node.text);
      else report('module specifier must be a string literal');
    }
    function visit(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        checkLiteral(node.moduleSpecifier);
      } else if (ts.isExternalModuleReference(node)) {
        checkLiteral(node.expression);
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        checkLiteral(node.argument.literal);
      } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        checkLiteral(node.arguments[0]);
      }
      ts.forEachChild(node, visit);
    }
    for (const ref of content.referencedFiles) check(ref.fileName);
    for (const ref of content.typeReferenceDirectives) check(ref.fileName);
    if (name !== '@tessora/web' && content.libReferenceDirectives.some(ref => ref.fileName.startsWith('dom'))) {
      report('DOM library reference');
    }
    visit(content);
  }
}
const active = new Set();
const done = new Set();
function walk(file) {
  if (active.has(file)) {
    errors.push('Circular import: ' + [...active, file].join(' → '));
    return;
  }
  if (done.has(file)) return;
  active.add(file);
  for (const dependency of graph.get(file) ?? []) walk(dependency);
  active.delete(file);
  done.add(file);
}
for (const file of graph.keys()) walk(file);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Module boundary and cycle checks passed for ' + graph.size + ' files.');
}
