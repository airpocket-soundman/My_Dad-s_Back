import { createReadStream, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { sites } from "@openai/sites-vite-plugin";
import vinext from "vinext";
import { defineConfig, type Plugin } from "vite";
import hostingConfig from "./.openai/hosting.json";

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";

const { d1, r2 } = hostingConfig;

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";
const GUIDE_VIDEO_FILENAME = "おとうさんのせなか説明.mp4";

function localGuideVideo(): Plugin {
  return {
    name: "local-guide-video",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/local-guide-video", (request, response, next) => {
        if (request.method !== "GET" && request.method !== "HEAD") return next();
        const videoPath = join(process.env.USERPROFILE || homedir(), "Desktop", GUIDE_VIDEO_FILENAME);
        let size: number;
        try {
          size = statSync(videoPath).size;
        } catch {
          response.statusCode = 404;
          response.setHeader("Content-Type", "text/plain; charset=utf-8");
          response.end(`デスクトップに「${GUIDE_VIDEO_FILENAME}」が見つかりません。`);
          return;
        }

        let start = 0;
        let end = size - 1;
        let statusCode = 200;
        const range = request.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
        if (range) {
          if (!range[1] && range[2]) {
            start = Math.max(0, size - Number(range[2]));
          } else {
            start = Number(range[1] || 0);
            end = range[2] ? Math.min(size - 1, Number(range[2])) : end;
          }
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
            response.statusCode = 416;
            response.setHeader("Content-Range", `bytes */${size}`);
            response.end();
            return;
          }
          statusCode = 206;
          response.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
        }

        response.statusCode = statusCode;
        response.setHeader("Accept-Ranges", "bytes");
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Content-Length", String(end - start + 1));
        response.setHeader("Content-Type", "video/mp4");
        if (request.method === "HEAD") {
          response.end();
          return;
        }
        createReadStream(videoPath, { start, end }).pipe(response);
      });
    },
  };
}

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: d1
    ? [
        {
          binding: d1,
          database_name: "site-creator-d1",
          database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
        },
      ]
    : [],
  r2_buckets: r2
    ? [
        {
          binding: r2,
          bucket_name: "site-creator-r2",
        },
      ]
    : [],
};

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    server: isCodexSeatbeltSandbox
      ? { watch: { useFsEvents: false, usePolling: true } }
      : undefined,
    plugins: [
      localGuideVideo(),
      vinext(),
      sites(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        config: localBindingConfig,
      }),
    ],
  };
});
