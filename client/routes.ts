import {
  BarChart3,
  BellRing,
  Bot,
  Calculator,
  Database,
  FolderKanban,
  GitBranch,
  GitFork,
  GraduationCap,
  Home,
  LayoutDashboard,
  ShieldCheck,
  TrendingUp,
  Workflow,
} from 'lucide-react';
import databaseExplorerRoutes from './pages/settings/database-explorer/routes.js';
import personalSettingsRoutes from './pages/me/routes.js';
import workflowSettingsRoutes from './pages/settings/workflows/routes.js';
import settingsShellRoutes from './pages/settings/shell-routes.js';
import {
  defineAppRoutes,
  type AppClientRouteContribution,
} from '@nocobase/app-client/plugins';

const appRoutes: AppClientRouteContribution = defineAppRoutes([
  {
    // Every signed-in user reaches the landing page. `authz: 'skip'` takes it out of page authorization entirely, so
    // no permission change can leave a user signed in with nowhere to land.
    authz: 'skip',
    auth: 'required',
    componentLoader: () => import('./pages/home/index.js'),
    name: 'home',
    navigation: { title: 'navigation.home', icon: Home, order: 0 },
    path: '/',
  },
  {
    auth: 'required',
    authz: { resource: { type: 'page', id: 'sync/ys' }, action: 'access' },
    componentLoader: () => import('./pages/sync/index.js'),
    name: 'syncYs',
    navigation: { title: 'navigation.syncYs', icon: Database, order: 10 },
    breadcrumb: { title: 'navigation.syncYs' },
    path: '/sync',
    children: [
      {
        auth: 'required',
        authz: { resource: { type: 'page', id: 'sync/ys' }, action: 'access' },
        componentLoader: () => import('./pages/sync/topology.js'),
        name: 'syncTopology',
        navigation: {
          title: 'navigation.syncTopology',
          icon: GitFork,
          order: 10,
        },
        breadcrumb: { title: 'navigation.syncTopology' },
        presentation: { kind: 'child-page' },
        path: 'topology',
      },
    ],
  },
  {
    auth: 'required',
    authz: { resource: { type: 'page', id: 'cockpit/view' }, action: 'access' },
    componentLoader: () => import('./pages/cockpit/index.js'),
    name: 'cockpit',
    navigation: {
      title: 'navigation.cockpit',
      icon: LayoutDashboard,
      order: 20,
    },
    breadcrumb: { title: 'navigation.cockpit' },
    path: '/cockpit',
    children: [
      {
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'cockpit/view' },
          action: 'access',
        },
        componentLoader: () => import('./pages/gross-margin/index.js'),
        name: 'grossMargin',
        navigation: {
          title: 'navigation.grossMargin',
          icon: TrendingUp,
          order: 5,
        },
        breadcrumb: { title: 'navigation.grossMargin' },
        presentation: { kind: 'child-page' },
        path: 'gross-margin',
      },
      {
        auth: 'required',
        authz: { resource: { type: 'page', id: 'sync/ys' }, action: 'access' },
        componentLoader: () => import('./pages/mrp/index.js'),
        name: 'mrpCenter',
        navigation: {
          title: 'navigation.mrpCenter',
          icon: Calculator,
          order: 10,
        },
        breadcrumb: { title: 'navigation.mrpCenter' },
        presentation: { kind: 'child-page' },
        path: 'mrp',
      },
      {
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'cockpit/view' },
          action: 'access',
        },
        componentLoader: () => import('./pages/receivables/index.js'),
        name: 'receivablesCenter',
        navigation: {
          title: 'navigation.receivablesCenter',
          icon: BellRing,
          order: 15,
        },
        breadcrumb: { title: 'navigation.receivablesCenter' },
        presentation: { kind: 'child-page' },
        path: 'receivables',
      },
      {
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'cockpit/view' },
          action: 'access',
        },
        componentLoader: () => import('./pages/analytics/index.js'),
        name: 'analyticsCenter',
        navigation: {
          title: 'navigation.analyticsCenter',
          icon: BarChart3,
          order: 20,
        },
        breadcrumb: { title: 'navigation.analyticsCenter' },
        presentation: { kind: 'child-page' },
        path: 'analytics',
      },
    ],
  },
  {
    auth: 'required',
    authz: { resource: { type: 'page', id: 'eng/drawings' }, action: 'access' },
    componentLoader: () => import('./pages/eng/drawings.js'),
    name: 'engDrawings',
    navigation: {
      title: 'navigation.engDrawings',
      icon: FolderKanban,
      order: 30,
    },
    breadcrumb: { title: 'navigation.engDrawings' },
    path: '/eng/drawings',
  },
  {
    auth: 'required',
    authz: {
      resource: { type: 'page', id: 'flow/tracking' },
      action: 'access',
    },
    componentLoader: () => import('./pages/flow/tracking.js'),
    name: 'flowTracking',
    navigation: {
      title: 'navigation.flowTracking',
      icon: Workflow,
      order: 40,
    },
    breadcrumb: { title: 'navigation.flowTracking' },
    path: '/flow/tracking',
  },
  {
    auth: 'required',
    authz: { resource: { type: 'page', id: 'dh/hub' }, action: 'access' },
    componentLoader: () => import('./pages/digital-human/index.js'),
    name: 'dhHub',
    navigation: { title: 'navigation.dhHub', icon: Bot, order: 50 },
    breadcrumb: { title: 'navigation.dhHub' },
    path: '/digital-human',
    children: [
      {
        auth: 'required',
        authz: {
          resource: { type: 'page', id: 'dh/devTasks' },
          action: 'access',
        },
        componentLoader: () => import('./pages/digital-human/dev-tasks.js'),
        name: 'dhDevTasks',
        navigation: {
          title: 'navigation.dhDevTasks',
          icon: GitBranch,
          order: 10,
        },
        breadcrumb: { title: 'navigation.dhDevTasks' },
        path: '/digital-human/dev-tasks',
      },
    ],
  },
  {
    auth: 'required',
    authz: { resource: { type: 'page', id: 'eng/sop' }, action: 'access' },
    componentLoader: () => import('./pages/eng/sop.js'),
    name: 'engSop',
    navigation: {
      title: 'navigation.engSop',
      icon: GraduationCap,
      order: 60,
    },
    breadcrumb: { title: 'navigation.engSop' },
    path: '/eng/sop',
  },
  {
    auth: 'required',
    authz: { resource: { type: 'page', id: 'assets/audit' }, action: 'access' },
    componentLoader: () => import('./pages/assets/audit.js'),
    name: 'assetsAudit',
    navigation: {
      title: 'navigation.assetsAudit',
      icon: ShieldCheck,
      order: 70,
    },
    breadcrumb: { title: 'navigation.assetsAudit' },
    path: '/assets/audit',
  },
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/auth/login.js'),
    name: 'login',
    path: '/login',
  },
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/auth/register.js'),
    name: 'register',
    path: '/register',
  },
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/auth/forgot-password.js'),
    name: 'forgot-password',
    path: '/forgot-password',
  },
  {
    auth: 'guest',
    authz: 'skip',
    componentLoader: () => import('./pages/auth/reset-password.js'),
    name: 'reset-password',
    path: '/reset-password',
  },
  {
    // Where a command line's sign-in sends the person to approve it (`pages/auth/device.tsx`). Optional rather than
    // required so it renders outside the shell, like the sign-in pages; the page sends a guest to sign in and back.
    auth: 'optional',
    authz: 'skip',
    componentLoader: () => import('./pages/auth/device.js'),
    name: 'device',
    path: '/device',
  },
]);

// The System settings shell shows only the modules a viewer may open. The Users and Authorization plugins contribute
// their modules to the same shell as Workflow management and Database Explorer, and `@nocobase/app-plugin-notification`
// adds Messages › Notifications.
export function createApplicationRoutes(): readonly AppClientRouteContribution[] {
  return [
    appRoutes,
    settingsShellRoutes,
    personalSettingsRoutes,
    workflowSettingsRoutes,
    databaseExplorerRoutes,
  ];
}

const routes: readonly AppClientRouteContribution[] = createApplicationRoutes();

export default routes;
