import { strict as assert } from 'assert';

export { assert };

type TestFn = () => void | Promise<void>;

const TIMEOUT_MS = 10000;
const queue: { name: string; fn: TestFn }[] = [];
let scheduled = false;
let finished = false;

/** Registers a test. Tests of one file run sequentially, in registration order. */
export function test(name: string, fn: TestFn): void {
  queue.push({ name, fn });
  if (!scheduled) {
    scheduled = true;
    setImmediate(() => void run());
  }
}

function withTimeout(result: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
  });
  return Promise.race([result, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function run(): Promise<void> {
  let failures = 0;
  for (const { name, fn } of queue) {
    try {
      await withTimeout(Promise.resolve().then(fn));
      console.log(`  ok    ${name}`);
    } catch (error) {
      failures++;
      console.error(`  FAIL  ${name}`);
      console.error(error instanceof Error ? error.stack : error);
    }
  }
  finished = true;
  console.log(`  ${queue.length - failures} passed, ${failures} failed`);
  process.exit(failures > 0 ? 1 : 0);
}

process.on('exit', () => {
  if (!finished) {
    console.error('  FAIL  the test file ended before any test completed');
    process.exitCode = 1;
  }
});
