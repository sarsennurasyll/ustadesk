import pino from 'pino';
export function createLogger(level = 'info', destination) {
  return pino({ level, redact: {
    paths: ['password', 'token', 'resetToken', 'passwordHash', 'tokenHash', 'refreshTokenHash', 'accessToken', 'refreshToken', 'DATABASE_URL', 'TEST_DATABASE_URL', 'authorization', 'cookie', 'req.headers.authorization', 'req.headers.cookie', '*.password', '*.token', '*.resetToken', '*.passwordHash', '*.tokenHash', '*.refreshTokenHash', '*.accessToken', '*.refreshToken'],
    censor: '[REDACTED]',
  } }, destination);
}
