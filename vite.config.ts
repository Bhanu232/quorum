import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";

export default defineConfig(({ command }) => ({
  server: {
    // This computer only. The pipeline's files hold one row per patient.
    host: "127.0.0.1",
    port: 8080,
    strictPort: true,
    // The app releases counts, so the dev server must not hand out the per-patient files themselves.
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/matrix*.json",
        "**/reports/**",
        "**/cohort/**",
        "**/rejections.jsonl",
        "**/withheld.jsonl",
      ],
    },
  },
  resolve: { tsconfigPaths: true },
  plugins: [tailwindcss(), tanstackStart(), ...(command === "build" ? [nitro({ preset: "vercel" })] : []), viteReact()],
}));
