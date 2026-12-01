// web/file-opener.js
// Opens files and email drafts that Jarvis creates. Kept separate from the gesture code.
// It only uses the floating window (#doc-card); it never touches the core.
(function () {
  function openWindow(title, text) {
    if (typeof window.openFloatingWindow === "function") {
      window.openFloatingWindow(title, text);
      return true;
    }
    console.warn("[file-opener] floating window not ready yet");
    return false;
  }

  // Open text in the floating window.
  function open(title, text) {
    return openWindow(title || "JARVIS FILE", String(text == null ? "" : text));
  }

  // Fetch a text file from a URL and open it.
  async function openFromUrl(url, title) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const text = await res.text();
      return open(title || String(url).split("/").pop(), text);
    } catch (err) {
      console.warn("[file-opener] could not load", url, err);
      return open("COULD NOT OPEN", String(url) + "\n\n" + err.message);
    }
  }

  // Show an email draft in the floating window.
  function openEmailDraft(draft) {
    const d = draft || {};
    const body = "To: " + (d.to || "") + "\nSubject: " + (d.subject || "") + "\n\n" + (d.body || "");
    return open("EMAIL: " + (d.subject || "Draft"), body);
  }

  // Open the draft in the person's mail app (a browser can only do this with a mailto link).
  function openEmailInMailApp(draft) {
    const d = draft || {};
    const q = "subject=" + encodeURIComponent(d.subject || "") + "&body=" + encodeURIComponent(d.body || "");
    window.location.href = "mailto:" + encodeURIComponent(d.to || "") + "?" + q;
  }

  // Save a file to the computer; it then opens in whatever app handles that file type.
  function download(name, text) {
    const blob = new Blob([String(text == null ? "" : text)], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name || "jarvis-file.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  // Automatic opening: anything can announce a new file with
  //   window.dispatchEvent(new CustomEvent("jarvis:file-created", { detail: { title, text } }))
  //   window.dispatchEvent(new CustomEvent("jarvis:email-created", { detail: { to, subject, body } }))
  window.addEventListener("jarvis:file-created", function (e) {
    const d = (e && e.detail) || {};
    open(d.title, d.text);
  });
  window.addEventListener("jarvis:email-created", function (e) {
    openEmailDraft((e && e.detail) || {});
  });

  window.JarvisFiles = { open: open, openFromUrl: openFromUrl, openEmailDraft: openEmailDraft,
                         openEmailInMailApp: openEmailInMailApp, download: download };
})();
