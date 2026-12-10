import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync(new URL("../public/", import.meta.url), { recursive: true });
copyFileSync(
  new URL("../../../api/SKILL.md", import.meta.url),
  new URL("../public/SKILL.md", import.meta.url),
);
