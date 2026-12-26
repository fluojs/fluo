import ts from 'typescript';

/** @type {typeof import('./consumer-compiler.mjs').createConsumerCompiler} */
export function createConsumerCompiler(file, options) {
  /**
   * @param {readonly import('./consumer-compiler.mjs').ConsumerSource[]} inputs
   * @param {ts.Program} [base]
   */
  function build(inputs, base) {
    const host = ts.createCompilerHost(options);
    const read = host.readFile;
    const load = host.getSourceFile;
    host.readFile = (path) => inputs.find((input) => input.file === path)?.source ?? read(path);
    host.getSourceFile = (path, version, onError, fresh) => {
      const previous = base?.getSourceFile(path);
      const format = typeof version === 'number' ? undefined : version.impliedNodeFormat;
      if (!fresh && previous && previous.impliedNodeFormat === format
        && !inputs.some((input) => input.file === path) && previous.text === read(path)) {
        return previous;
      }
      return load(path, version, onError, fresh);
    };
    // Only share parsed syntax. Even the same set of files can resolve to
    // different imports when a package changes its export map.
    return ts.createProgram(inputs.map((input) => input.file), options, host);
  }

  const imports = Object.keys(options.paths ?? {}).map((name) => `import ${JSON.stringify(name)};`).join('\n');
  const graph = build([{ file, source: imports }]);
  return (source, unrelated) => {
    const inputs = [{ file, source }];
    if (unrelated) inputs.push(unrelated);
    return ts.getPreEmitDiagnostics(build(inputs, graph));
  };
}
