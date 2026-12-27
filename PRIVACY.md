# Privacy Policy — Gemini Notebook Clipper

Last updated: 2026-12-27

## Overview

Gemini Notebook Clipper is an open-source browser extension that clips webpages, selected text, YouTube videos, Bilibili videos, and user-selected local files directly into your own Google Gemini Notebook (NotebookLM) account.

This extension does **not** operate any developer backend, does **not** include analytics or telemetry, and does **not** sell or share your data with any third parties.

## What Data the Extension Accesses

All actions are strictly user-initiated (clicking the extension icon, video button, context menu, or uploading files in the local importer page):

- **Webpage & selection content**: When you trigger a clip, the extension reads the current tab's URL, title, selected text, or extracted article text solely to import it into your chosen notebook.
- **Video content**: When you import a YouTube or Bilibili video, the extension reads the video URL/metadata and (on Bilibili) fetches subtitles, AI summary, or audio streams on demand for import.
- **Local files**: When you choose or drop local files in the extension's local file importer, the file bytes are read in your browser and uploaded directly to your chosen Gemini Notebook.
- **Preferences & optional OAuth token**: Your extension settings (import options, last-used notebook, optional Google Cloud Project ID / OAuth Client ID, and optional OAuth/manual access token) are stored locally in your browser's local extension storage and are not synced to external developer servers.

## How Data Is Transmitted

- Content you choose to clip is sent directly from your browser to Google (`notebooklm.google.com`, `notebook.google.com`, or `notebook.googleapis.com` when official API mode is enabled).
- Bilibili video metadata, subtitle, or audio requests are sent directly from your browser to Bilibili domains (`bilibili.com`, `hdslb.com`, `bilivideo.com`, `bilivideo.cn`, `akamaized.net`) only when you clip a Bilibili video.
- No data is ever sent to the extension author or any third-party analytics/tracking service.

## Data Retention and Deletion

- Preferences and optional API tokens remain in your browser's local extension storage until you sign out in the extension settings, clear browser extension data, or uninstall the extension.
- Imported notebook sources are stored in your Google account under Google's own privacy policy (<https://policies.google.com/privacy>) and can be deleted at any time in Gemini Notebook / NotebookLM.

## Changes to This Policy

If data handling changes in a future version, this policy will be updated in the repository along with the updated effective date.

## Contact

For privacy questions or issues, please open an issue at <https://github.com/SymmFz/bili2nlm/issues>.
