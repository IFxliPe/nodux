# Nodux Studio frontend

Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4.

Setup, commands and project status are in the [root README](../README.md). Architecture, including the Intelligence Sphere renderers, is in [ARCHITECTURE.md](../ARCHITECTURE.md).

```powershell
npm.cmd install
npm.cmd run dev     # http://localhost:3000
npm.cmd run lint
npm.cmd run build
```

Routes:

- `/` home page.
- `/design` design reference: colours with contrast ratios, type, spacing, sphere previews.
- `/lab/*` development-only tools. They answer 404 in production builds.
