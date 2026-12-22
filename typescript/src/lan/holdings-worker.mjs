// Source runs have tsx but no compiled worker.
import { tsImport } from 'tsx/esm/api';

await tsImport('./holdings-worker.ts', import.meta.url);
