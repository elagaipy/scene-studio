# Scene Studio admin security

## Set up your authenticator

1. Sign in at [Scene Studio Admin](https://scene-studio.online/operator/login) with your existing admin password, then open **Security** in the side menu.
2. Enter your password and select **Set up authenticator**.
3. In your authenticator app, add an account and scan the private QR code. If scanning is unavailable, enter the setup key manually and choose time-based codes. Keep the QR code and setup key private; do not put them in chat, support tickets, screenshots, or shared documents.
4. Enter your password again and the current six-digit authenticator code. Select **Turn on two-step verification**. Setup expires after ten minutes; start again if it expires.
5. Save all ten recovery codes in your password manager or another secure place you can access without your phone. They are displayed once. Save them before leaving or refreshing the page, then select **I've saved my codes**.

The Security page requires JavaScript to change settings and preserve the recovery-code display after verification. If controls remain unavailable, enable JavaScript and reload before starting setup. A deployment alone does not activate your authenticator; activation happens only after you verify its first code.

## Sign in and manage access

After activation, sign-in requires your password followed by an authenticator code. A saved recovery code can replace the authenticator code when you cannot access your phone; your password is still required. Each recovery code works only once.

Authenticator codes change every 30 seconds. A code used to finish setup, sign in, or change security settings cannot be reused. Wait for a fresh code before trying again, and keep your phone's date and time set automatically.

Under **Security → Recovery & account changes**, you can generate a new set of recovery codes using your password and a fresh authenticator or unused recovery code. All old recovery codes stop working. Save the new set before leaving the page.

Turning off two-step verification requires your password, a fresh verification code, and explicit confirmation. It removes the authenticator and all recovery codes. Enabling, disabling, and replacing recovery codes sign out older sessions; the verified browser receives a fresh session. Admin sessions last up to eight hours.

If you lose your phone, use an unused recovery code to sign in and arrange a replacement authenticator. If you lose both the authenticator and every recovery code, contact the person maintaining your server through a trusted channel. There is no email shortcut, password-only bypass, or automatic MFA reset.

## Server operations

### Preserve the encryption key

`OPERATOR_SESSION_SECRET` now serves two roles: signing admin sessions and deriving the encryption key for authenticator secrets. **Treat it as a durable encryption key. Keep its exact value stable across deployments, restarts, and replacement servers.** Do not regenerate it as a routine session reset. Changing it without a tested secret-rewrapping migration makes existing authenticator data unreadable; recovery-code verification also fails closed when that data cannot be decrypted.

Keep encrypted, access-restricted backups of the database and the corresponding `OPERATOR_SESSION_SECRET`, with the key stored separately from database backups. Preserve the private server configuration needed to restore the account. Never commit these materials to GitHub, include them in release archives, or print them into logs. Key rotation requires an explicit migration that decrypts with the old key and re-encrypts with the new key, followed by validation and session invalidation; no automatic rewrapping tool is supplied.

### Deployments and rollbacks

The `OperatorSecurity` and `OperatorRecoveryCode` migrations are additive in SQLite and PostgreSQL. Their presence does not prevent an older application image from starting, but an older password-only image does not enforce MFA.

**Once MFA is enabled, never expose a rollback to a password-only release.** Use a known-good release that enforces MFA. If that is impossible during an incident, close external access to every operator route, including data endpoints, before changing the image; keep those routes closed until MFA enforcement is restored and verified. Database schema compatibility is not authentication compatibility.

### Restore and incident recovery

Restore the database with its matching encryption key in a restricted environment first. A stale database backup can restore old session versions, disabled settings, or already-used recovery codes. Keep operator access closed while a qualified maintainer validates the restored state, invalidates obsolete sessions, and arranges fresh recovery codes with the verified owner before reopening access.

An owner lockout needs a documented recovery process with independent ownership verification and explicit authorization. Preserve audit evidence and backups. Do not delete the security record, clear MFA fields, enable demo mode, downgrade the application, or weaken verification as a troubleshooting shortcut. This guide intentionally provides no autonomous disable/reset script.

## References

- [OWASP Multifactor Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) covers factor changes and recovery controls.
- [RFC 6238](https://www.rfc-editor.org/info/rfc6238/) specifies time-based one-time passwords. Scene Studio uses six-digit HMAC-SHA1 codes with a 30-second period, a one-step clock tolerance, and stored counters to prevent replay.
