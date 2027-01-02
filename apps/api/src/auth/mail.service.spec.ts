import type { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service';

const mailer = (env: Record<string, string>) => new MailService({ get: (key: string, fallback?: unknown) => ({ ADMIN_EMAIL: 'admin@real.test', ...env })[key] ?? fallback } as unknown as ConfigService);
const mail = { to: 'jo@customer.test', subject: 'S', title: 'T', bodyHtml: '', kind: 'test' };
type Inside = { tryDeliver: (options: { to: string }) => Promise<{ ok: boolean; error?: string }> };

describe('what an email really did', () => {
  it('says so when no email service is set up', async () => {
    await expect(mailer({}).sendCrmEmail(mail)).resolves.toEqual({ sent: false, reason: expect.stringContaining('No email service') as string });
  });
  it('tells a refused email from a sent one', async () => {
    const service = mailer({ RESEND_API_KEY: 're_test', MAIL_FROM: 'Office <office@real.test>' });
    const deliver = jest.spyOn(service as unknown as Inside, 'tryDeliver').mockResolvedValue({ ok: true });
    await expect(service.sendCrmEmail(mail)).resolves.toEqual({ sent: true });
    deliver.mockResolvedValue({ ok: false, error: 'rejected' });
    await expect(service.sendCrmEmail(mail)).resolves.toMatchObject({ sent: false });
  });
  it('does not call a copy to the admin sent', async () => {
    const service = mailer({ RESEND_API_KEY: 're_test', MAIL_FROM: 'Office <onboarding@resend.dev>' });
    jest.spyOn(service as unknown as Inside, 'tryDeliver').mockImplementation(({ to }) => Promise.resolve(to === mail.to ? { ok: false, error: 'You can only send testing emails to your own email address' } : { ok: true }));
    await expect(service.sendCrmEmail(mail)).resolves.toMatchObject({ sent: false, reason: expect.stringContaining(mail.to) as string });
  });
});
