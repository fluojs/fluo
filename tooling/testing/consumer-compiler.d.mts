import type ts from 'typescript';

export type ConsumerSource = { readonly file: string; readonly source: string };

export function createConsumerCompiler(
  file: string,
  options: ts.CompilerOptions,
): (source: string, unrelated?: ConsumerSource) => readonly ts.Diagnostic[];
