// This page is opened by the extension to trigger window.print()
// It reads the PDF bytes from chrome.storage.session, renders into an iframe, then prints.
(async () => {
  const msg = document.getElementById('msg');

  try {
    const result = await chrome.storage.session.get('printPdfBase64');
    const base64  = result.printPdfBase64;
    if (!base64) { msg.textContent = 'No sticker data found. Please try again.'; return; }

    // Clean up storage
    await chrome.storage.session.remove('printPdfBase64');

    // Convert base64 → blob URL
    const binary  = atob(base64);
    const bytes   = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob    = new Blob([bytes], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(blob);

    msg.textContent = 'Opening print dialog…';

    // Use an iframe so window.print() prints only the PDF
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;border:none;';
    iframe.src = blobUrl;
    document.body.appendChild(iframe);

    iframe.onload = () => {
      setTimeout(() => {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        msg.textContent = 'Done. You can close this tab.';
      }, 800); // small delay for PDF to fully render in iframe
    };

  } catch (err) {
    msg.textContent = 'Print error: ' + err.message;
    console.error(err);
  }
})();
