import { randomUUID } from 'node:crypto';

/** This run of the gateway. It is in `gateway-run.json` and in what `/version` answers, so that another process can tell this gateway from one that came after it on the same port. */
export const RUN = randomUUID();
