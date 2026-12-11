export interface ServerEnv {
  nodeEnv: string;
  testAuth: boolean;
  databaseUrl?: string;
  betterAuthSecret?: string;
  betterAuthUrl?: string;
  googleClientId?: string;
  googleClientSecret?: string;
}

export function readEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  return {
    nodeEnv: source.NODE_ENV ?? 'development',
    testAuth:
      source.FLAGBOOK_TEST_AUTH === '1' &&
      source.NODE_ENV !== 'production' &&
      source.VERCEL_ENV !== 'production' &&
      source.VERCEL_ENV !== 'preview',
    databaseUrl: source.DATABASE_URL,
    betterAuthSecret: source.BETTER_AUTH_SECRET,
    betterAuthUrl: source.BETTER_AUTH_URL,
    googleClientId: source.GOOGLE_CLIENT_ID,
    googleClientSecret: source.GOOGLE_CLIENT_SECRET,
  };
}
