// Vitest global setup. Its teardown runs when a run closes, before Vitest stops
// the worker pool, and gives that close CLOSE_DEADLINE_MS; past it the process
// exits with code 1. Vitest 5 waits with no time limit for the stdout and stderr
// pipes of each forks worker to close, and teardownTimeout does not cover that
// wait, so a process that holds a worker pipe keeps the run open.

const CLOSE_DEADLINE_MS = 60_000;

export function teardown(): void {
  setTimeout(() => {
    process.stderr.write(
      `vitest: the run did not close in ${CLOSE_DEADLINE_MS / 1000} s. ` +
        "A process that a test started still holds a worker pipe. Exiting with code 1.\n",
    );
    process.exit(1);
  }, CLOSE_DEADLINE_MS).unref();
}
