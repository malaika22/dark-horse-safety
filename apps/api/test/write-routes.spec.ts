import { RequestMethod, type CanActivate, type Type } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { APP_GUARD, MetadataScanner, ModulesContainer } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AdminGuard, ManagerGuard } from '../src/auth/guards/admin.guard';
import {
  JwtAuthGuard,
  OptionalJwtAuthGuard,
} from '../src/auth/guards/auth.guards';
import { MobileRoleGuard } from '../src/mobile/mobile-role.guard';
import { createTestApp } from './test-app';
import { useNoDatabase } from './test-env';

const READS = ['GET', 'HEAD', 'OPTIONS'];
const KNOWN_GUARDS: unknown[] = [
  AdminGuard,
  ManagerGuard,
  JwtAuthGuard,
  OptionalJwtAuthGuard,
];

const list = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value : [value ?? ''];
const join = (...parts: string[]) =>
  `/${parts.flatMap((part) => part.split('/').filter(Boolean)).join('/')}`;

/** The strictest check a route asks for. A guard this test does not know is shown as such, to be looked at. */
function level(guards: unknown[]) {
  if (guards.some((guard) => !KNOWN_GUARDS.includes(guard))) return 'UNKNOWN';
  if (guards.includes(AdminGuard)) return 'admin';
  if (guards.includes(ManagerGuard)) return 'manager';
  if (guards.includes(JwtAuthGuard)) return 'signed-in';
  return 'none';
}

/** Every write route Nest knows, with the guards on it. */
function writeRoutes(app: NestExpressApplication) {
  const modules = [...app.get(ModulesContainer).values()];
  const globalGuards = modules
    .flatMap((module) => [...module.providers.values()])
    .filter(({ token }) => String(token).startsWith(APP_GUARD))
    .map(({ instance }) => instance as CanActivate);
  // The only app-wide guard, and it needs no database, so it can be asked directly.
  const [mobileRole] = globalGuards;
  if (globalGuards.length !== 1 || !(mobileRole instanceof MobileRoleGuard))
    throw new Error('The app-wide guards changed: update this test');
  // Only read by that guard, never sent to a route.
  const token = app.get(JwtService).sign({ role: 'TECHNICIAN' });
  const headers = { authorization: `Bearer ${token}` };
  const technicianStopped = (url: string) => {
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => ({ url, headers }) }),
    } as unknown as Parameters<MobileRoleGuard['canActivate']>[0];
    try {
      return !mobileRole.canActivate(context);
    } catch {
      return true;
    }
  };

  const scanner = new MetadataScanner();
  const routes: { method: string; path: string; line: string }[] = [];
  for (const module of modules)
    for (const { metatype } of module.controllers.values()) {
      const controller = metatype as Type<Record<string, () => unknown>>;
      for (const name of scanner.getAllMethodNames(
        controller.prototype as object,
      )) {
        const handler = (controller.prototype as Record<string, () => unknown>)[
          name
        ];
        const verb = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        if (verb === undefined || READS.includes(RequestMethod[verb])) continue;
        const guards = [controller, handler].flatMap(
          (target) =>
            (Reflect.getMetadata(GUARDS_METADATA, target) as Type[]) ?? [],
        );
        const paths = [controller, handler].map((target) =>
          list(Reflect.getMetadata(PATH_METADATA, target) as string),
        );
        for (const base of paths[0])
          for (const end of paths[1]) {
            const method = RequestMethod[verb];
            const path = join(base, end);
            const fields = [
              `${method} ${path}`,
              level(guards),
              technicianStopped(path) ? 'office only' : 'technicians too',
              guards.map((guard) => guard.name).join('+') || '-',
              `${module.name}.${controller.name}.${name}`,
            ];
            routes.push({ method, path, line: fields.join(' | ') });
          }
      }
    }
  return routes;
}

/** Every write route Express really serves. */
function servedWriteRoutes(app: NestExpressApplication) {
  const { router } = app.getHttpAdapter().getInstance() as unknown as {
    router: {
      stack: { route?: { path: string; methods: Record<string, boolean> } }[];
    };
  };
  return router.stack.flatMap(({ route }) =>
    Object.keys(route?.methods ?? {})
      .map((method) => method.toUpperCase())
      .filter((method) => !READS.includes(method))
      .map((method) => `${method} ${route!.path}`),
  );
}

describe('write routes', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    useNoDatabase();
    delete process.env.PORTAL_ALLOWED_ROLES;
    app = await createTestApp();
  });

  afterAll(() => app.close());

  it('finds every write route the server serves', () => {
    const found = writeRoutes(app).map(
      ({ method, path }) => `${method} ${path}`,
    );
    expect(found.sort()).toEqual(servedWriteRoutes(app).sort());
    expect(found.length).toBeGreaterThan(0);
  });

  /**
   * method path | role check | does the app-wide mobile guard stop technicians | guards | where
   * A new or changed line is a change in who can write: check it, then run `npx jest write-routes -u`.
   */
  it('has the recorded guard on every write route', () => {
    expect(
      writeRoutes(app)
        .map(({ line }) => line)
        .sort(),
    ).toMatchSnapshot();
  });
});
