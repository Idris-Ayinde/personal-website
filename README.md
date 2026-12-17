# Personal website

Source for my personal site: a static HTML/CSS site with no build step.

- `index.html`: landing page, a black monolith on a salt flat at dawn (after *2001: A Space Odyssey*) whose face is a live terminal with links into the site; browsers without WebGL2 go straight to `home.html`
- `landing/`: the landing page's script, styles and HTML-in-Canvas bridge
- `home.html`: about: bio, projects, experience, links (also the text version of the landing page)
- `projects.html`: projects with key figures
- `experience.html`: experience timeline, education and skills
- `moat-finder.html`: write-up of [Moat Finder](https://github.com/Idris-Ayinde/moat-finder)
- `style.css` and `latent.js`: styles and the point-cloud background of the content pages
- `fonts/`, `vendor/three/`: self-hosted fonts (SIL OFL) and three.js r160 (MIT)

Run `python3 -m http.server` and open http://localhost:8000 to preview.
