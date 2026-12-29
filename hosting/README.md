# CoNetRes shared-hosting app

Upload the contents of this `hosting` folder to a PHP shared host. The host document root should be this folder.

## Host requirements

- PHP 8.1 or newer
- PDO SQLite
- HTTPS
- A writable `data` directory
- Apache `.htaccess` support is recommended so private folders stay blocked

## First run

1. Upload the folder.
2. Make `data` writable by PHP.
3. Open `index.php`. The app creates `data/conetres.sqlite` and loads the sample crisis records.

GitHub Pages can keep serving the project notes from the repository root. This folder is the installable app.
