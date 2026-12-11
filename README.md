# hanswxyz.github.io

Personal site. Plain HTML, CSS, and JavaScript. There's no build step.

- `index.html`: page content
- `style.css`: colors (light and dark) are the variables at the top
- `main.js`: the generated nautical chart in the header, plus the email reveal
- `extras.js`: notes, visitor countries, heart-rate light, and Substack posts (needs the backend)
- `api/`: the Cloudflare Worker backend. See **SETUP.md** for setup steps.
- `assets/`: images

**Preview locally:** open `index.html` in a browser, or run `python3 -m http.server` and visit http://localhost:8000.

**Add a photo:** save it as `assets/me.jpg` and uncomment the `<img>` line in the About section.

**Add a project:** copy one `<article class="project">` block in `index.html`, then put a screenshot in `assets/`.
