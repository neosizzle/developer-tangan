# UI preview: shadcn/ui + Magic UI

A design preview of the **Analyze** page (`frontend/index.html`), rebuilt with [shadcn/ui](https://ui.shadcn.com)
and [Magic UI](https://magicui.design). Same sections in the same order, same backend endpoints.
The real app in `frontend/` is unchanged and stays vanilla JS with no build step.

```bash
# terminal 1: the backend (as usual)
cd backend && uv run uvicorn app.main:app --reload
# terminal 2: this preview
cd ui-preview && npm install && npm run dev    # → http://localhost:5173
```

Vite proxies `/api` and `/assets` to `localhost:8000`, so analyses are real. Explore and Contribute link to the real app.

- shadcn/ui: Card, Accordion, Tabs, Dialog, Select, Textarea, Badge, Alert, Progress, Button (`src/components/ui/`).
- Magic UI: GlyphMatrix + AnimatedShinyText + BlurFade (hero), ShimmerButton (submit),
  MagicCard + NumberTicker (score, projects).
- All page code is in `src/App.tsx`; the API client is `src/lib/api.ts`.

