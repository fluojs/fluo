import ts from 'typescript';

/** @type {typeof import('./consumer-compiler.mjs').createConsumerCompiler} */
export function createConsumerCompiler(file, options) {
  // Capture host parses before TypeScript replaces duplicate package IDs
  // with redirects. A Program's file may belong to a different dependency.
  /** @type {Map<string, ts.SourceFile>} */
  const dependencies = new Map();

  /**
   * @param {readonly import('./consumer-compiler.mjs').ConsumerSource[]} inputs
   */
  function build(inputs, collect = false) {
    const host = ts.createCompilerHost(options);
    const read = host.readFile;
    const load = host.getSourceFile;
    host.readFile = (path) => inputs.find((input) => input.file === path)?.source ?? read(path);
    host.getSourceFile = (path, version, onError, fresh) => {
      if (inputs.some((input) => input.file === path)) return load(path, version, onError, fresh);
      const previous = dependencies.get(path);
      const format = typeof version === 'number' ? undefined : version.impliedNodeFormat;
      if (!fresh && previous && previous.impliedNodeFormat === format && previous.text === read(path)) {
        return previous;
      }
      const parsed = load(path, version, onError, fresh);
      if (collect && parsed) dependencies.set(path, parsed);
      return parsed;
    };
    return ts.createProgram(
      inputs.map((input) => input.file),
      options,
      host,
    );
  }

  const imports = Object.keys(options.paths ?? {})
    .map((name) => `import ${JSON.stringify(name)};`)
    .join('\n');
  build([{ file, source: imports }], true);
  return (source, unrelated) => {
    const inputs = [{ file, source }];
    if (unrelated) inputs.push(unrelated);
    return ts.getPreEmitDiagnostics(build(inputs));
  };
}
