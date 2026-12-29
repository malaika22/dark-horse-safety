import type { NestApplicationOptions } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  createTestApp,
  mobileGuardSeeingTechnician,
  skipStartupSteps,
} from './test-app';
import { useNoDatabase } from './test-env';

/** Status, body and headers of answers the dashboard and the phone read. */
async function answers(app: NestExpressApplication) {
  const http = () => request(app.getHttpServer());
  // No database here, so nobody can sign in; this token only has to reach the role check.
  mobileGuardSeeingTechnician(app);
  const technician = await app
    .get(JwtService)
    .signAsync({ sub: 'none', role: 'TECHNICIAN' });
  const json = (bytes: number) => JSON.stringify({ email: 'x'.repeat(bytes) });
  const sent = {
    health: await http().get('/health'),
    validation: await http().post('/auth/login').send({ extra: 1 }),
    mobileValidation: await http()
      .post('/mobile/v1/auth/otp/request')
      .send({ extra: 1 }),
    unauthorized: await http().get('/crm/customers'),
    mobileUnauthorized: await http().get('/mobile/v1/me'),
    forbidden: await http()
      .get('/crm/customers')
      .set('Authorization', `Bearer ${technician}`),
    notFound: await http().get('/no-such-route'),
    uploadNotFound: await http().get('/uploads/no-such-file.png'),
    brokenJson: await http()
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{'),
    jsonUnderLimit: await http()
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send(json(12 * 1024 * 1024 - 100)),
    jsonOverLimit: await http()
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send(json(12 * 1024 * 1024)),
    formUnderLimit: await http()
      .post('/auth/login')
      .type('form')
      .send(`a[b]=${'x'.repeat(12 * 1024 * 1024 - 100)}`),
    formOverLimit: await http()
      .post('/auth/login')
      .type('form')
      .send(`a[b]=${'x'.repeat(12 * 1024 * 1024)}`),
    corsPreflight: await http()
      .options('/auth/login')
      .set('Origin', 'http://dashboard.test')
      .set('Access-Control-Request-Method', 'POST'),
  };
  return Object.fromEntries(
    Object.entries(sent).map(([name, { status, headers, text }]) => {
      const kept = { ...(headers as Record<string, string>) };
      delete kept.date;
      return [name, { status, headers: kept, text }];
    }),
  );
}

describe('request and response setup', () => {
  let server: NestExpressApplication;

  beforeAll(async () => {
    useNoDatabase();
    process.env.PORT = '0';
    jest.spyOn(console, 'log').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();
    const create = NestFactory.create.bind(NestFactory) as (
      module: unknown,
      options: NestApplicationOptions,
    ) => Promise<NestExpressApplication>;
    server = await new Promise((resolve) => {
      jest
        .spyOn(NestFactory, 'create')
        .mockImplementationOnce(async (module: unknown) => {
          const app = await create(module, {
            logger: false,
          });
          skipStartupSteps(app);
          app.getHttpServer().once('listening', () => resolve(app));
          return app;
        });
      // main.ts starts the server as it is loaded.
      jest.requireActual('../src/main');
    });
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    jest.restoreAllMocks();
  });

  it('main.ts answers as recorded', async () => {
    const { brokenJson, ...recorded } = await answers(server);
    expect(recorded).toMatchSnapshot();
    // Not recorded word for word: the message comes from Node and differs between versions.
    expect(brokenJson.status).toBe(400);
    expect(brokenJson.text).toContain('"code":"VALIDATION_ERROR"');
  });

  it('the test app answers exactly as main.ts does', async () => {
    const app = await createTestApp();
    try {
      expect(await answers(app)).toEqual(await answers(server));
    } finally {
      await app.close();
    }
  });
});
