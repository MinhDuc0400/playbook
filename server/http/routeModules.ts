// Every route module, imported for its registerRoutes side effect. Each entry that calls createApp
// (server/http/vercel.ts, server/dev/handler.ts, server/test/client.ts) imports this file, so a new route
// module is added here once.
import '../shares/routes';
import '../sync/routes';
import '../teams/routes';
