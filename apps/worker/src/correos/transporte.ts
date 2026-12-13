import { createTransport, type Transporter } from 'nodemailer';

export interface ConfiguracionSmtp {
  SMTP_URL: string;
  /** STARTTLS obligatorio salvo en un servidor local (Mailpit). */
  SMTP_EXIGE_TLS: boolean;
}

/**
 * El transporte SMTP (context/12 C3: Brevo en producción, Mailpit en desarrollo), con las mismas
 * reglas que el del código de la API: TLS 1.2 o más, topes de tiempo y sin leer archivos ni URL
 * desde el mensaje. El adjunto va en memoria.
 */
export function crearTransporte(config: ConfiguracionSmtp): Transporter {
  const url = new URL(config.SMTP_URL);
  const seguro = url.protocol === 'smtps:';
  return createTransport({
    host: url.hostname,
    port: url.port === '' ? (seguro ? 465 : 587) : Number(url.port),
    secure: seguro,
    requireTLS: !seguro && config.SMTP_EXIGE_TLS,
    ...(url.username === ''
      ? {}
      : {
          auth: {
            user: decodeURIComponent(url.username),
            pass: decodeURIComponent(url.password),
          },
        }),
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}
