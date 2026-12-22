# Sægreifinn / Seabaron website

Live: https://seabaron.emiliashkorpil.workers.dev/ (Icelandic: /is/)

The address is set in one place: `SITE_HOST` in `cms/render.py`.

## How it fits together

| Folder | What it is | Who changes it |
|---|---|---|
| `template/` | The finished site, built from the Figma design | Emi (design and code changes) |
| `content/menu.json` | Dishes, Drinks and Extras: names and descriptions in English and Icelandic, prices, photos | The owner, through Pages CMS |
| `cms/page_text.py` | The site's text as plain HTML, for AI assistants that do not run JavaScript. Dishes and hours fill in by themselves; other texts repeat the site | Emi |
| `media/` | Photos uploaded in Pages CMS | The owner, through Pages CMS |
| `cms/render.py` | Puts the menu from `content/menu.json` into the site and writes `dist/` | — |
| `.pages.yml` | Which fields Pages CMS shows | Emi |

Every save in Pages CMS is a commit. The host then runs
`python3 cms/render.py` and publishes `dist/`.

## Hosting

Build command: `pip install -r requirements.txt && python3 cms/render.py`
Publish folder: `dist`

- **Cloudflare (Workers):** `wrangler.jsonc` runs the build and publishes `dist/`.
  In the dashboard leave Build command empty; Deploy command: `npx wrangler deploy`.

## Local build

```
pip install -r requirements.txt
python3 cms/render.py
python3 -m http.server -d dist
```

## Notes

- Existing dishes keep the photo and crop from the design. A new photo gets
  resized automatically (WebP, 240–1280 px) and is shown cropped to the card.
- The desktop carousel shows three cards per page; pages are added by themselves.
- Icelandic text that the owner enters is written into `locales/is.js`.
- Prices are numbers (`2890`); the site shows `2,890 ISK` / `2,890 kr`.
- After a new design build, copy the built site into `template/`, then run
  `python3 cms/render.py --extract` only if the design's menu itself changed
  (it overwrites `content/menu.json`).
