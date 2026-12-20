import { describe, expect, it, vi, beforeEach } from 'vitest';

const sendMail = vi.fn();
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail }) } }));

import { sendEmail } from './index';

describe('sendEmail', () => {
  beforeEach(() => {
    sendMail.mockReset();
    for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']) delete process.env[k];
  });

  it('lança sem SMTP config', async () => {
    await expect(
      sendEmail({ to: 'a@b.com', template: { subject: 's', text: 't', html: '<p>h</p>' } })
    ).rejects.toThrow(/SMTP/);
  });

  it('chama sendMail com o template', async () => {
    process.env.SMTP_HOST = 'h';
    process.env.SMTP_USER = 'u';
    process.env.SMTP_PASS = 'p';
    sendMail.mockResolvedValue({ messageId: 'm1' });
    await sendEmail({ to: 'a@b.com', template: { subject: 's', text: 't', html: '<p>h</p>' } });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'a@b.com', subject: 's', text: 't', html: '<p>h</p>' })
    );
  });

  it('falha no envio não loga o e-mail inteiro', async () => {
    process.env.SMTP_HOST = 'h';
    process.env.SMTP_USER = 'u';
    process.env.SMTP_PASS = 'p';
    sendMail.mockRejectedValue(new Error('550 <fulano.silva@gmail.com>: Recipient rejected'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      sendEmail({ to: 'fulano.silva@gmail.com', template: { subject: 's', text: 't', html: 'h' } })
    ).rejects.toThrow();
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).not.toContain('fulano.silva@');
    expect(logged).toContain('fu***@gmail.com');
    spy.mockRestore();
  });
});
