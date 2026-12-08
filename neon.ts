import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Declare your Neon services here
  auth: false,
  functions: {
    partnerjobs: {
      name: "Partner jobs",
      source: "functions/partner-jobs.ts",
    },
  },
  triggers: {
    "nightly-partner-jobs": {
      type: "schedule",
      function: "partnerjobs",
      cron: "0 20 * * *",
      functionPath: "/cron",
      enabled: false,
    },
  },
  buckets: {
    // "private" is the default; use "public_read" for anonymous reads
    assets: { access: "private" },
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      // Run `neon checkout <name>` to create a new branch with these settings
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
