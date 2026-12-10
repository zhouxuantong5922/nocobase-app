import type { AuthorizationEnv } from '@nocobase/app-plugin-authorization';
import { ApiError } from '@nocobase/app-server/router';
import type { RepositoryPolicy } from '@nocobase/db';
import { z } from 'zod';

export const PERSON_OR_RUN_SECURITY: Array<Record<string, string[]>> = [
  { cookieAuth: [] },
  { apiKeyAuth: [] },
  { runToken: [] },
];

export const PagedSearchQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().max(120).optional(),
});

interface CollectionPolicyLookup {
  readonly database: {
    policyFor(
      collection: string,
      context: AuthorizationEnv['Variables']['authz'],
    ): Promise<RepositoryPolicy>;
  };
}

export async function requireCollectionPolicy(
  context: { get(key: 'authz'): AuthorizationEnv['Variables']['authz'] },
  authorization: CollectionPolicyLookup,
  collection: string,
  operation: 'read' | 'create' | 'update',
  domain: string,
): Promise<RepositoryPolicy> {
  const policy = await authorization.database.policyFor(
    collection,
    context.get('authz'),
  );
  if (policy[operation] === false) {
    throw new ApiError({
      status: 'PERMISSION_DENIED',
      reason: `${domain.toUpperCase()}_${operation.toUpperCase()}_DENIED`,
      domain,
      message: `Permission "${operation}" on ${collection} is denied.`,
    });
  }
  return policy;
}
