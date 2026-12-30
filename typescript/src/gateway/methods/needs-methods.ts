import { heedRefusals } from '../../lan/gate.js';
import { homeDir } from '../../lan/peers.js';
import { answer, create, dispatchExternal, listOpen, markGateway, type Card, type CreateOptions, type Option } from '../../needs/index.js';

interface MethodRegistrar {
  registerMethod<P, R>(
    name: string,
    handler: (params: P) => Promise<R>,
    options?: { requiresAuth?: boolean }
  ): void;
}

type CreateParams = Omit<CreateOptions, 'id'> & { title: string; opts: (string | Option)[] };

export function registerNeedsMethods(server: MethodRegistrar): void {
  const auth = { requiresAuth: true };
  server.registerMethod('needs.list', async () => ({ needs: await listOpen() }), auth);
  server.registerMethod('needs.answer', ({ id, choice }: { id: string; choice: number }) =>
    answer(id, choice, 'gateway'), auth);
  server.registerMethod('needs.create', ({ title, opts, ctx, source, ttl }: CreateParams) =>
    create(title, opts, { ctx, source, ttl, gateway: true, class: 'other' }), auth);
}

export async function watchNeeds(onChange: (added: Card[]) => void): Promise<() => void> {
  markGateway(true);
  let previous: Set<string> | undefined;
  let stopped = false;
  let polling = false;
  let reported = 0;
  let trouble = '';
  async function poll() {
    if (polling) return;
    polling = true;
    try {
      // Every ten minutes: tell the owner, once, what the pack answered for them on earlier days.
      if (Date.now() - reported >= 600_000) {
        reported = Date.now();
        void import('../../needs/stand-in.js').then(m => m.reportEarlier()).catch(() => []);
      }
      // Before the cards: a pairing list that cannot be read must not hold them up.
      await heedRefusals(homeDir()).then(() => { trouble = ''; }, error => {
        if (trouble !== String(error)) console.warn('Could not look for a changed answer to a join:', error);
        trouble = String(error);
      });
      const cards = await listOpen();
      const ids = new Set(cards.map(card => `${card.id}:${card.created}`));
      if (!stopped && previous) {
        const added = cards.filter(card => !previous?.has(`${card.id}:${card.created}`));
        if (added.length || ids.size !== previous.size) {
          const forward = await Promise.all(added.map(card => dispatchExternal(card)));
          onChange(forward.filter((card): card is Card => !!card));
        }
      }
      previous = ids;
    } catch (error) {
      console.warn('Failed to poll approval cards:', error);
    } finally {
      polling = false;
    }
  }
  await poll();
  const timer = setInterval(poll, 2000);
  return () => {
    markGateway(false);
    stopped = true;
    clearInterval(timer);
  };
}
