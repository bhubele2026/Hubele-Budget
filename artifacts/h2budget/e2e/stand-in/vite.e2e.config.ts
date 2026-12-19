// E2E-ONLY web build: the real app, with the sign-in packages swapped for the test stand-ins in this folder.
// The production build (`vite.config.ts`, `pnpm run build`) does not import this file.
//   BASE_PATH=/ VITE_CLERK_PUBLISHABLE_KEY=pk_test_e2e vite build --config e2e/stand-in/vite.e2e.config.ts
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mergeConfig } from "vite";
import base from "../../vite.config";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "../..");

export default mergeConfig(base, {
  cacheDir: path.join(appDir, "tmp/e2e/vite-cache"),
  resolve: {
    alias: [
      { find: /^@clerk\/react\/internal$/, replacement: path.join(here, "clerk-internal.ts") },
      { find: /^@clerk\/react$/, replacement: path.join(here, "clerk-react.tsx") },
      { find: /^@clerk\/themes$/, replacement: path.join(here, "clerk-themes.ts") },
    ],
  },
  build: {
    outDir: process.env.E2E_WEB_OUT || path.join(appDir, "tmp/e2e/web/public"),
    emptyOutDir: true,
  },
});
