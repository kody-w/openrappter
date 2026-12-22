import { vi } from 'vitest';

// vi.waitFor gives up after one second unless told otherwise. A program that was just started may need longer than that
// on a busy machine. A test that says how long to wait keeps its own limit.
const waitFor = vi.waitFor;
vi.waitFor = (check, options) => waitFor(check, options ?? { timeout: 15_000 });
