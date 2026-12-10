# Sticker Made Easy

**Sticker Made Easy** is a browser extension that automatically detects sticker artwork in PDF documents and adds cutlines around the detected artwork. It was built to make preparing sticker PDFs for printing quicker and easier.

## Features

- Detects a PDF opened in the current browser tab.
- Supports manually uploading a PDF when automatic detection is unavailable.
- Detects separate areas of sticker artwork on each PDF page.
- Adds a fixed inner outline, positioned 1 mm from the detected artwork.
- Adds an adjustable outer cutline. The default margin is 6 mm.
- Lets users preview the generated lines before exporting.
- Downloads the processed PDF or opens the browser's print dialog.
- Supports multi-page PDF documents.
- Remembers the previously selected cutline margin.

## How It Works

1. Open a sticker PDF in the browser, or open the extension and choose **upload a file instead**.
2. The extension renders the PDF page and analyses its artwork to identify content boundaries.
3. It creates two outlines around each detected artwork area:
   - **Inner line:** fixed at 1 mm from the artwork.
   - **Outer cutline:** adjustable by the user (default: 6 mm).
4. Review the preview.
5. Select **Download** to save the updated PDF or **Print** to open the print dialog.

## Installation (Developer Mode)

This project is provided as an unpacked browser extension. To install it locally:

1. Download or clone this repository.
2. Extract the project files if you downloaded a ZIP archive.
3. Open your browser's extensions page:
   - Google Chrome: `chrome://extensions`
   - Microsoft Edge: `edge://extensions`
4. Turn on **Developer mode**.
5. Select **Load unpacked**.
6. Choose the folder containing `manifest.json`.
7. The **Sticker Made Easy** icon should appear in your browser's extensions area.

> The extension uses Manifest V3 and is intended for Chromium-based browsers. Browser support for individual features, including the Save As dialog, may vary.

## Usage

1. Open a sticker PDF in a browser tab.
2. Click the **Sticker Made Easy** extension icon.
3. If the PDF is not detected automatically, select **upload a file instead** and choose your PDF.
4. Adjust the **Cutline margin (mm)** if necessary.
5. Check the generated preview.
6. Click **Download** or **Print**.

## Project Structure

```text
sticker-made-easy/
├── manifest.json
├── popup.html
├── popup.js
├── print.html
├── print.js
├── icon16.png
├── icon48.png
├── icon128.png
└── lib/
    ├── pdf-lib.min.js
    ├── pdf.min.js
    └── pdf.worker.min.js
```

## Technologies Used

- HTML
- CSS
- JavaScript
- Chrome Extension Manifest V3
- PDF.js — PDF rendering and page analysis
- pdf-lib — PDF modification and cutline generation
- Chrome Extension APIs — tabs, storage and extension interface

## Permissions

The extension requests the following permissions:

- `activeTab` — access to the active tab.
- `tabs` — identify the active tab and open the print helper page.
- `storage` — remember the cutline margin and temporarily store print data.
- `<all_urls>` host access — declared in the manifest to support access to PDF URLs across websites.

The included code performs PDF processing in the browser and does not contain an application-server upload workflow.

## Notes and Limitations

- Automatic detection is intended for PDFs that contain visible sticker artwork.
- Detection is based on rendered, non-white content. Very light artwork, unusual page backgrounds or closely spaced designs may affect the detected boundaries.
- The inner line is fixed at 1 mm; the outer cutline margin is adjustable.
- Review the preview and the exported PDF before sending a job for production.
- This repository does not currently specify a software licence.

## Project Purpose

The project was developed to simplify a repetitive sticker-preparation task by automating the addition of cutlines to PDF artwork through a browser extension.

---

**Project:** Sticker Made Easy  
**Type:** Browser Extension  
**Manifest:** Version 3  
