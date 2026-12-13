# PATH and prerequisite semantics

Use the [preflight requirement shape](../SKILL.md#declare-executable-requirements)
to declare tools and worktree-relative artifact paths. Static preparation
checks executable regular files and required artifact kinds. It never runs a
validation command, tool, shell, install, build or substitution; missing
prerequisites name the affected commands and block with `kind:"input-preparation"`,
`fix_back_eligible:false`. The lead supplies actual setup before dispatch;
CI-only entries are not local successes. Legacy contracts with no requirements
keep their digest and report `prerequisites.status:"undeclared"` with no
inferred prerequisites or PASS.

Without PATH assignments, preparation searches declared absolute `path_dirs`,
then inherited PATH. Leading `PATH=... cmd` and `export PATH=...; cmd` use only
that command's PATH, in order; `path_dirs` does not augment it. Literal
single/double quotes work. Unquoted or double-quoted `$PATH`/`${PATH}` expands
inherited PATH at its position, while single quotes keep it literal. Relative
and empty entries resolve from the assigned worktree.

The non-export form supports one simple command. Reject
`PATH=/cmd-tools pnpm --version && node check.mjs`; use
`export PATH=/cmd-tools; pnpm --version && node check.mjs` for persistence.
Unquoted command boundaries are unsupported in the non-export form; quoted
operators such as `pnpm '&&' ';'` remain literal arguments.

Good: `PATH=/opt/node/bin:/opt/pnpm/bin:$PATH pnpm test:node` or
`export PATH="/opt/node/bin:/opt/pnpm/bin:$PATH"; pnpm test:node`.
Wrong: `PATH=/opt/node/bin pnpm test:node` when pnpm exists only in inherited
PATH or declared `/opt/pnpm/bin`. Unsupported command/backtick substitutions,
for example `PATH=$(find-tools) pnpm test`, other variables or parameter
operations, unquoted tilde/globs, escapes, malformed quotes and
wrapped/later/multiple PATH assignments block rather than infer success.

Wrapped env resets (`env -u PATH pnpm test`, `env --unset=PATH pnpm test`,
`env -i pnpm test`, and the `--unset PATH`, `-uPATH`, `--ignore-environment`
and `env -` forms) produce the same typed block rather than using declared or
inherited tools. `pnpm 'env -u PATH' '-i'` and `env -u OTHER pnpm 'PATH='`
retain their ordinary argument behavior. Short env option groups are scanned
in order: `-vi` and `-iv` reset PATH. `-u` consumes its attached or following
name; `-vuindirect` keeps that name literal. Unknown env options, including
unmodelled long options and their operands, receive the same typed block.
