import type { Application } from '@nocobase/app-server/application';
import type { AppRouteContribution } from '@nocobase/app-server/router';
import { analyticsApiRoutes } from './analytics.js';
import { fdeApiRoutes } from './fde.js';
import { grossMarginApiRoutes } from './gross-margin.js';
import { mrpApiRoutes } from './mrp.js';
import { receivablesApiRoutes } from './receivables.js';
import { syncApiRoutes } from './sync.js';

const routes: readonly AppRouteContribution<Application>[] = [
  syncApiRoutes,
  fdeApiRoutes,
  mrpApiRoutes,
  analyticsApiRoutes,
  grossMarginApiRoutes,
  receivablesApiRoutes,
];

export default routes;
