import ts from 'typescript';

// The builder's whole-program semantic check includes unchanged dependencies'
// diagnostics. Do not restrict it to the consumer or to affected files.
/** @param {ts.SemanticDiagnosticsBuilderProgram} builder */
function diagnostics(builder) {
  const options = builder.getCompilerOptions();
  return ts.sortAndDeduplicateDiagnostics([
    ...builder.getConfigFileParsingDiagnostics(),
    ...builder.getOptionsDiagnostics(),
    ...builder.getSyntacticDiagnostics(),
    ...builder.getGlobalDiagnostics(),
    ...builder.getSemanticDiagnostics(),
    ...(options.declaration || options.composite ? builder.getDeclarationDiagnostics() : []),
  ]);
}

/** @type {typeof import('./consumer-compiler.mjs').createConsumerCompiler} */
export function createConsumerCompiler(file, options) {
  /**
   * @param {readonly import('./consumer-compiler.mjs').ConsumerSource[]} inputs
   * @param {ts.SemanticDiagnosticsBuilderProgram} [base]
   */
  function build(inputs, base) {
    const host = ts.createIncrementalCompilerHost(options);
    const read = host.readFile;
    const load = host.getSourceFile;
    host.readFile = (path) => inputs.find((input) => input.file === path)?.source ?? read(path);
    host.getSourceFile = (path, version, onError, fresh) => {
      const previous = base?.getSourceFile(path);
      if (!fresh && previous && !inputs.some((input) => input.file === path) && previous.text === read(path)) {
        return previous;
      }
      return load(path, version, onError, fresh);
    };
    return ts.createSemanticDiagnosticsBuilderProgram(inputs.map((input) => input.file), options, host, base);
  }

  // Fork each case from the same valid import graph, never from another
  // case's program. Each host reads current bytes and owns its virtual files.
  const imports = Object.keys(options.paths ?? {}).map((name) => `import ${JSON.stringify(name)};`).join('\n');
  const graph = build([{ file, source: imports }]);
  const base = diagnostics(graph).length === 0 ? graph : undefined;
  return (source, unrelated) => {
    const inputs = [{ file, source }];
    if (unrelated) inputs.push(unrelated);
    return diagnostics(build(inputs, base));
  };
}
