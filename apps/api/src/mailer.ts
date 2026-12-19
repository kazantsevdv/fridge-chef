import { createTransport } from 'nodemailer';

export interface PasswordResetMail {
  to: string;
  code: string;
  ttlMinutes: number;
}

/** Канал доставки кода восстановления пароля. */
export interface Mailer {
  sendPasswordReset(mail: PasswordResetMail): Promise<void>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

/** Отправка писем через SMTP (nodemailer). Настройки — из переменных SMTP_*. */
export class SmtpMailer implements Mailer {
  private readonly transporter;

  constructor(private readonly config: SmtpConfig) {
    this.transporter = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      ...(config.user ? { auth: { user: config.user, pass: config.pass } } : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }

  async sendPasswordReset(mail: PasswordResetMail): Promise<void> {
    const subject = `Из холодильника: код восстановления пароля ${mail.code}`;
    const text = [
      'Здравствуйте!',
      '',
      `Код для восстановления пароля в сервисе «Из холодильника»: ${mail.code}`,
      `Код действует ${mail.ttlMinutes} мин. и может быть использован один раз.`,
      'Если вы не запрашивали восстановление пароля, просто проигнорируйте это письмо — пароль останется прежним.',
      '',
      '— fridge-chef',
    ].join('\n');
    const html = `<p>Здравствуйте!</p>
<p>Код для восстановления пароля в сервисе «Из холодильника»:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px">${mail.code}</p>
<p>Код действует ${mail.ttlMinutes} мин. и может быть использован один раз. Если вы не запрашивали восстановление пароля, просто проигнорируйте письмо — пароль останется прежним.</p>
<p>— fridge-chef</p>`;
    await this.transporter.sendMail({
      from: this.config.from,
      to: mail.to,
      subject,
      text,
      html,
    });
  }
}
