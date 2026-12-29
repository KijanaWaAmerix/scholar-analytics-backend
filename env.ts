import { z } from 'zod';

// Typed environment, validated by the Solid plugin (Standard Schema; Zod here).
// `server` values are read from process.env when the server BOOTS, so secrets can
// rotate without a rebuild and never end up in build artifacts. `client` values
// must start with VITE_ and are baked into the browser bundle: never put a secret there.
const optionalText = z.string().trim().min(1).optional();

export default {
  server: {
    // PostgreSQL 16, one shared database for every school.
    DATABASE_URL: z.string().min(1),
    // Comma-separated, newest first (see src/server/session.ts once sessions land in M2).
    // Generate one: openssl rand -base64 32
    SESSION_SECRET: z.string().min(32),
    // Public address people open (no trailing slash). Used in emails and cookies.
    APP_URL: z.string().url().default('http://localhost:3000'),

    // Backblaze B2 (S3-compatible). Private bucket; files are served by signed URL.
    // Same setting names as the original system, so the same bucket and key setup applies.
    STORAGE_ENDPOINT: z.string().url().optional(),
    STORAGE_REGION: optionalText,
    STORAGE_BUCKET: optionalText,
    STORAGE_KEY_ID: optionalText,
    STORAGE_SECRET_KEY: optionalText,

    // Ping Africa SMS (bulk.ping.africa). The sender ID needs Ping's approval first.
    PING_API_KEY: optionalText,
    PING_SENDER_ID: optionalText,

    // SMTP email
    SMTP_HOST: optionalText,
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: optionalText,
    SMTP_PASS: optionalText,
    SMTP_FROM: optionalText,

    // Gemini (AI lesson writing, optional)
    GEMINI_API_KEY: optionalText,
    GEMINI_MODEL: optionalText,
  },
  client: {
    VITE_APP_NAME: z.string().min(1).default('Scholar Analytics'),
  },
};
