import pino from 'pino';
export function createLogger(level = 'info', destination) {
  return pino({ level, redact: {
    paths: ['JWT_ACCESS_SECRET', 'S3_SECRET_ACCESS_KEY', 'SMTP_PASSWORD', 'x-approval-token', 'req.headers["x-approval-token"]', '*.JWT_ACCESS_SECRET', '*.S3_SECRET_ACCESS_KEY', '*.SMTP_PASSWORD', '*.authorization', '*.cookie', 'password', 'token', 'resetToken', 'passwordHash', 'tokenHash', 'refreshTokenHash', 'accessToken', 'refreshToken', 'DATABASE_URL', 'TEST_DATABASE_URL', 'authorization', 'cookie', 'req.headers.authorization', 'req.headers.cookie', '*.password', '*.token', '*.resetToken', '*.passwordHash', '*.tokenHash', '*.refreshTokenHash', '*.accessToken', '*.refreshToken'],
    censor: '[REDACTED]',
  } }, destination);
}
