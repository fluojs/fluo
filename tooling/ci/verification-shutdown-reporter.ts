import { createFluoVitestShutdownDebugReporter } from '../vitest/src/shutdown-debug.js';

// Vitest constructs CLI reporters and replaces inline configuration instances.
export default function VerificationShutdownReporter() {
  return createFluoVitestShutdownDebugReporter(process.cwd());
}
