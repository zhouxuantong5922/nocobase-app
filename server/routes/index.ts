import type { Application } from '@nocobase/app-server/application';
import type { AppRouteContribution } from '@nocobase/app-server/router';
import { fdeApiRoutes } from './fde.js';
import { mrpApiRoutes } from './mrp.js';
import { syncApiRoutes } from './sync.js';

const routes: readonly AppRouteContribution<Application>[] = [
  syncApiRoutes,
  fdeApiRoutes,
  mrpApiRoutes,
];

export default routes;
