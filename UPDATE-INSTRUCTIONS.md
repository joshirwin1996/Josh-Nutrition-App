# Fix deployment instructions

1. Upload/replace **every file** in this folder in the root of the GitHub Pages repository.
2. Commit the changes and wait for Pages to finish deploying.
3. Open the normal GitHub Pages URL in Chrome while online.
4. Close the installed PWA completely and reopen it.
5. Generate a PDF once while online. The pinned PDF libraries will be cached for later offline exports.

The service-worker cache is now `aithereal-nutrition-v1.1.2`, so the broken cache is removed during activation.

If Chrome still displays the old warning, visit the GitHub Pages site in Chrome, refresh twice, then close and reopen the installed app. Do not clear site data unless you have exported a JSON backup, because the food records live in that browser storage.


## v1.1.2 table repair

The PDF generator now uses an internal multipage table renderer and no longer loads jsPDF-AutoTable. This removes the `margin is not defined` failure.
