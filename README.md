# Membership Receipts (the membership secretary's phone app)

A web app saved to the phone's home screen (iPhone or Android). It works without signal and keeps everything on
the phone. See `docs/Phone-app-plan.md` for what it does and the files it exchanges with Society Accounts.

- `index.html`, `app.js`: the app; `receipt.js`: the receipt as PDF and email text. (`zip.js` is no longer used: since
  17 December 2026 the handover is sent as a .txt and the PDFs as separate attachments, because Android will not share a .zip.)
- `jspdf.umd.min.js`: jsPDF 2.5.2 (MIT licence, `jspdf-LICENSE.txt`), makes the PDFs on the phone.
- `sw.js`, `manifest.webmanifest`, icons: offline use and the home-screen icon.

Publish with `scripts\phone-app\Publish-PhoneApp.cmd <GitHub repository address>`.
To try it on the laptop: open a PowerShell in this folder and run `python -m http.server 8000`, then browse to
http://localhost:8000 (offline use and installing need the published https address).
