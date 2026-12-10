# Personal website

Source for my personal site: a static HTML/CSS site with no build step.

- `index.html`: entry page, a 3D room whose monitor shows a desktop with links into the site (Chrome and Edge 157+ on a computer; everyone else goes straight to `home.html`)
- `room/`: the room's code, light maps and fonts
- `home.html`: bio, projects, experience, links
- `moat-finder.html`: write-up of [Moat Finder](https://github.com/Idris-Ayinde/moat-finder)
- `experience.html`: full experience, education and skills
- `style.css`: styles (light and dark themes)

Run `python3 -m http.server` and open http://localhost:8000 to preview.
