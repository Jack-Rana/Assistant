LINK DIARY (DiaryJack) — DEPLOYMENT & LOCAL RUN GUIDE
======================================================

1. FILES REQUIRED FOR DEPLOYMENT
--------------------------------
Keep these files together in the root of your repository / site folder:
  - index.html
  - styles.css
  - app.js
  - manifest.json
  - service-worker.js
  - icons/ (icon.svg, icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png)
  - README.md
  - DEPLOY_README.txt

(If an older prototype file such as "link_diary_directory .html" is still in
this folder, delete it before committing so the repository stays clean.)


2. DEPLOY TO GITHUB PAGES (RECOMMENDED)
---------------------------------------
A. Create a GitHub repository (for example, "DiaryJack").
B. Push the project files to the "main" branch:

   git init
   git add index.html styles.css app.js manifest.json service-worker.js icons README.md DEPLOY_README.txt
   git commit -m "Initial Link Diary release"
   git branch -M main
   git remote add origin https://github.com/<YOUR-USERNAME>/DiaryJack.git
   git push -u origin main

C. Enable GitHub Pages:
   1. Open your repository on GitHub.
   2. Go to Settings -> Pages.
   3. Under "Build and deployment", set Source to "Deploy from a branch".
   4. Select Branch: "main" and Folder: "/ (root)", then click Save.
   5. After ~1-2 minutes, your site will be live at:
      https://<YOUR-USERNAME>.github.io/DiaryJack/

Note: All paths in index.html, manifest.json, app.js, and service-worker.js
use relative "./" references, so the app and PWA install/icons work at both
root domains and GitHub Pages project subpaths (/DiaryJack/).


3. RUN LOCALLY (WITH SERVICE WORKER)
------------------------------------
Browsers only register service workers over https:// or http://localhost
(not file://). To test offline caching locally:

Option A - Python:
  python -m http.server 8080
  Then open: http://localhost:8080

Option B - Node.js (npx serve):
  npx serve .

Option C - VS Code:
  Install the "Live Server" extension, right-click index.html, and select
  "Open with Live Server".


4. UPDATING DEPLOYED ASSETS
---------------------------
When you change index.html, styles.css, or app.js and redeploy, bump the
cache version string in service-worker.js:

  const CACHE_NAME = 'link-diary-v2';

This ensures returning visitors automatically prune older cached assets.


5. BACKUPS
----------
Link data and Wticky tasks are stored in browser localStorage on each device.
Always use the "Export" button to download link-diary-backup.json before
clearing browser data.
