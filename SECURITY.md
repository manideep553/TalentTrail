# Security

What protects TalentTrail at each level, what you have to switch on yourself, and what is not covered.

## Browser

- A strict Content Security Policy: only this site's own scripts and styles run. No inline script, no `eval`, no third-party hosts.
- The page cannot be framed, and is isolated from other windows (`frame-ancestors 'none'`, `X-Frame-Options`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`).
- Camera, microphone, location, payment and device APIs are switched off (`Permissions-Policy`).
- Everything from job postings and resumes is escaped before it is shown. Links to postings open with `noopener noreferrer` and only `http(s)` addresses are allowed.
- Resume files are read in the browser. PDF.js runs with `isEvalSupported: false`.

## Sign-in and sessions

- Passwords are hashed with scrypt (N=2^15, r=8, p=3) and a per-account salt. Older hashes are upgraded the next time the person signs in.
- Common passwords, single repeated characters, and a password equal to the person's name or email are refused.
- Limits on guessing: 8 tries per address and account in 10 minutes, 40 sign-in requests per address in 10 minutes, 30 tries on one account per hour from any address, and 10 password checks per signed-in account in 10 minutes.
- The session cookie is `HttpOnly`, `SameSite=Strict`, `Secure`, and carries the `__Host-` prefix on HTTPS. Only a hash of the session token is stored.
- Sessions end after 30 minutes idle or 7 days. An account keeps at most 10 sessions. Changing a password signs out every other device.
- Every change needs a CSRF token and a matching `Origin`. Requests from another site are refused.
- `REGISTRATION=closed` stops new sign-ups.
- Security events (sign-ins, failed sign-ins, throttling, password changes, account and employee changes) are kept for 180 days with the address they came from. Read them with `npm run audit`. Passwords are never logged.

## Application server

- Each account can reach only its own customers, resumes, jobs and searches. A business employee is limited to that business. Requests for someone else's record get "not found".
- 600 requests per address per minute, 20 job searches per account in 10 minutes, one search at a time.
- Request bodies are limited to 700 KB, must be JSON, and may not contain `__proto__`, `constructor` or `prototype` keys.
- Only listed front-end files are served. `.env`, the database, backups and server code are never served.
- Requests with an unexpected `Host` are refused. Slow and idle connections are closed.
- Errors shown to users never include stack traces.

## AI reading of job postings (optional)

- Only the posting is sent to the model. No profile, resume, name or email ever is.
- Each posting is read once. The result is stored by job id in `job_readings` and reused for every account.
- A posting is untrusted text. The reply must be JSON in a fixed shape, every field is length-limited and stripped of markup, and a technology is kept only if the posting really names it. A reply is never executed, followed as an instruction, or shown as HTML.
- The model address comes from server settings only. A remote model must use HTTPS and a key.
- With Ollama on the same server, keep it on `127.0.0.1` and never open port 11434.

## Database and backups

- One SQLite file in a folder only the app's user can read (`0700` folder, `0600` file). All queries use bound parameters.
- Deleted rows are overwritten (`secure_delete`).
- A verified backup is made at start-up and every 24 hours; the last 14 are kept.
- Set `BACKUP_PASSPHRASE` to encrypt backups with AES-256-GCM. Do this before copying backups anywhere else. `deploy/backup-offsite.sh` refuses to upload unencrypted ones.
- Restore: `BACKUP_PASSPHRASE=... node backups.js decrypt <file.sqlite.enc> <restored.sqlite>`.

## Network and server (your VPS)

Files in `deploy/`:

- `harden-server.sh`: automatic security updates, a firewall that allows only SSH, 80 and 443, key-only SSH, fail2ban, an unprivileged `talenttrail` user.
- `talenttrail.service`: runs the app sandboxed by systemd. It listens on `127.0.0.1` only, can write only to `/var/lib/talenttrail`, has no privileges, and is restarted if it stops.
- `Caddyfile`: HTTPS with automatic certificates in front of the app.
- `talenttrail.env.example`: the settings file, kept at `/etc/talenttrail/talenttrail.env` with mode `600`.
- `backup-offsite.sh`: nightly copy of encrypted backups to other storage.

These files were syntax-checked but have not been run on a live server. Read `harden-server.sh` before running it.

## Not covered

- No email, so no "forgot password" link and no sign-in alerts. A business admin can reset an employee's password; a personal account that loses its password cannot be recovered.
- Sign-up tells a visitor whether an email is already registered.
- No two-step sign-in (authenticator codes).
- The live database file is not encrypted. Someone with root on the server can read it. Use a provider with disk encryption if that matters.
- No protection against large floods of traffic beyond the per-address limits. Put Cloudflare or similar in front if you are attacked.
- JobsPipe receives your search terms (titles, technologies, locations), not your profile.

## Reporting a problem

Tell the site owner. Do not test against other people's accounts.
