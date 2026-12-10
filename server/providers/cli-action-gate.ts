import type { Application } from '@nocobase/app-server/application';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { ServiceProvider } from '@nocobase/service-provider';

type CliGateCheck =
  | {
      readonly kind: 'resource';
      readonly resource: { readonly type: string; readonly id: string };
      readonly action: string;
    }
  | {
      readonly kind: 'collection';
      readonly collection: string;
      readonly action: 'read' | 'create' | 'update' | 'delete';
    };

/**
 * The business actions the application's commands name (`x-cli.action`), each with the permission that grants it.
 * Collection-backed actions resolve via `policyFor` because database collection permits carry record policies.
 */
const CLI_ACTIONS: Readonly<Record<string, CliGateCheck>> = {
  // The Users plugin's user scope commands (`user scope types`, `candidates`, `resolve`): Users · View.
  'user/read': {
    kind: 'resource',
    resource: { type: 'user', id: '*' },
    action: 'read',
  },
  'sync/read': {
    kind: 'collection',
    collection: 'syncYsWatermarks',
    action: 'read',
  },
  'sync/run': {
    kind: 'collection',
    collection: 'syncYsWatermarks',
    action: 'create',
  },
  'fde/devTaskRead': {
    kind: 'collection',
    collection: 'fdeDevTasks',
    action: 'read',
  },
  'fde/devTaskReport': {
    kind: 'collection',
    collection: 'fdeDevTasks',
    action: 'update',
  },
};

/**
 * Tells the agents plugin which business actions a command-line caller holds (`gate.set`), from that person's own
 * permissions and the scope of the API key they call with. An agent's run holds only those of the waking person's
 * actions its agent is configured with.
 */
export default class CliActionGateProvider extends ServiceProvider<Application> {
  public readonly name = 'app/cli-action-gate';
  private release?: () => void;

  public override boot(): Promise<void> {
    const { container } = this.app;
    // A composition without the agents or authorization plugin has no command line to gate.
    if (!container.has(agentsToken) || !container.has(authorizationToken))
      return Promise.resolve();
    const authorization = container.resolve(authorizationToken);
    this.release = container.resolve(agentsToken).gate.set({
      async allowed(identity) {
        const principal = { type: 'user', id: identity.userId };
        const subjects = [
          { type: 'authenticated', id: '*' },
          ...(await authorization.subjects.resolveFor(principal)),
        ];
        const access = authorization.for({
          principal,
          subjects,
          ...(identity.keyScope ? { keyScope: identity.keyScope } : {}),
        });
        const configured =
          identity.kind === 'run'
            ? new Set(identity.agent?.actions ?? [])
            : undefined;
        const held = new Set<string>();
        for (const [key, check] of Object.entries(CLI_ACTIONS)) {
          if (configured && !configured.has(key)) continue;
          if (check.kind === 'collection') {
            const policy = await authorization.database.policyFor(
              check.collection,
              access,
            );
            if (policy[check.action] !== false) held.add(key);
          } else if (await access.can(check)) {
            held.add(key);
          }
        }
        return held;
      },
    });
    return Promise.resolve();
  }

  public override shutdown(): Promise<void> {
    this.release?.();
    this.release = undefined;
    return Promise.resolve();
  }
}
