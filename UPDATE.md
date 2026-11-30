# Jarvis update: how to install it

## 1. Put the update in
Replace your Jarvis folder's files with the ones in this zip (keep your own `memory/` notes and `email.json`).
New or changed: `server.py`, `email_tools.py` (the old `email_tools.py.` with the stray dot is gone),
`web/index.html`, `web/app.js`, `web/cores/`, `email.json.example`, `.devcontainer/`, `.gitignore`, `README.md`.
Then stop Jarvis (Ctrl+C) and start it again, and reload the page (Ctrl+Shift+R).

## 2. Turn on email
1. Copy `email.json.example` to `email.json`.
2. Put your Gmail address in `address`, and a Google **app password** in `app_password`
   (Google account > Security > 2-Step Verification on > App passwords).
3. Optional: add people to `trusted` or `contacts` (`"mum": "mum@example.com"`).
   People you already emailed (your Sent folder) are trusted automatically.

Try: "send an email to mum saying I'll be late" / "reply to the email from Sam saying yes" / "check my email".
If Jarvis holds a draft, say **approve** or **discard**. Set `"autosend": false` to hold every email.

## 3. Cores
Click VOICE (first picture) or RING (second picture). Your choice is remembered. CLASSIC is the old drawn ring.

## 4. GitHub Codespaces
**Open one in the browser:** your repo on GitHub > green **Code** button > **Codespaces** tab > **Create codespace on main**.
Next time, open the same tab and click the existing codespace instead of creating a new one.
Add your email as Codespaces secrets first (repo Settings > Secrets and variables > Codespaces):
`JARVIS_EMAIL` and `JARVIS_EMAIL_PASSWORD`.

**Or from a terminal with the GitHub CLI:**
```
gh codespace create -R YOUR_NAME/YOUR_REPO     # new codespace
gh codespace list                              # see existing ones
gh codespace code -c CODESPACE_NAME            # open it in VS Code
gh codespace ports forward 8765:8765 -c CODESPACE_NAME   # then open http://localhost:8765
```
The first start installs Ollama and downloads the model (a few minutes, see `.devcontainer/pull.log`).
Jarvis then runs on port 8765 and appears in the PORTS tab.
Codespaces has no microphone or speakers. Voice only works if you open the forwarded address in your own browser.
Free Codespaces machines are slow for Ollama, so `qwen3:4b` is the realistic choice there.
