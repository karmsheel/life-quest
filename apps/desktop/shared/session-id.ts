/**
 * Which session ids may be handed to a command line.
 *
 * Shared, not main-process-only: the IPC funnel refuses a chat before it starts
 * and the one place that spawns a shell refuses it again, and two copies of a
 * grammar drift until one of them stops holding. Electron-free on purpose, so
 * the rigs and the unit tests load it on its own.
 *
 * The rule exists because of how the Hermes CLI is started. On Windows `hermes`
 * is a `.cmd` shim, and Node cannot spawn a `.cmd` without a shell, so
 * `hermesSpawnSpec` sets `shell: true`: the file and its argv are joined into a
 * single command line that cmd.exe parses. Anything in one argv that cmd.exe
 * treats as syntax — `&`, `|`, `<`, `>`, `^`, `"`, `%…%`, a newline — is then a
 * second command rather than part of an argument.
 *
 * Only `sessions discard <id>` carries a value that did not come from this
 * module's own source, so the id is held to the alphabet the host actually
 * mints. A leading `-` is refused too: it is not a shell risk, it is an option
 * risk — an id standing where `--yes` is expected would be read as a flag.
 */

/** One plain token. `session-42`, `20261209T081210Z_abc123`, `01J8ZQ…`. */
const SESSION_ID = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

/**
 * True when `id` is a session id this app is willing to put on a command line.
 *
 * False for anything else — a non-string, an empty string, a value over 128
 * characters, and every shape that a shell could read as syntax.
 */
export function isSafeSessionId(id: unknown): id is string {
  return typeof id === "string" && SESSION_ID.test(id);
}
