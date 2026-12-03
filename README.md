# Emanuel Mashian’s website

Personal site: a home page, an About page, and an Essays section. Built with [Astro](https://astro.build/) and published at <https://emanuelmashian.github.io/website/>.

## How to add an essay

1. Copy `~/projects/templates/essay.md` to a new file in `src/content/essays/`.
2. Name the file with lowercase letters and dashes, like `my-topic.md`.
3. At the top of the file, between the `---` lines, add at least a `title` and a `date` (for example `2026-12-02`). You can also add a short `description`.
4. Write the essay under those lines, using the outline if it helps.
5. Save, commit, and push to GitHub. The site will update itself in a few minutes.

There is one sample essay in that folder, clearly marked as a sample. It is only a demonstration.

## Local preview

```bash
cd ~/projects/website
npm install
npm run dev
```

To check a production build: `npm run build && npm run preview`.
