# Security Policy

## Supported Versions

Security fixes are applied to the latest `main` branch and the most recent tagged release.

| Version | Supported |
| :--- | :--- |
| `0.1.x` / `main` | Yes |

## Reporting a Vulnerability

Please **do not** open public GitHub Issues for undisclosed security vulnerabilities.

Instead, report vulnerabilities privately through [GitHub Security Advisories](https://github.com/echoinzephyr/Koma/security/advisories/new) with:

- Affected version or commit SHA
- Reproduction steps or proof of concept
- Expected impact (for example: arbitrary file access, command execution, privilege escalation, or malformed media parser crash)

We aim to acknowledge reports within 72 hours and provide a remediation timeline after triage.

## Security Design Invariants

- Camera memory cards are treated as strictly read-only targets for export and EXIF frame output.
- The `koma-mcp` companion server is strictly read-only and never modifies source media files.
- The custom `photoview://` protocol serves only assets registered in the active workspace scan and restricts CORS headers to local webview origins.
- Eject blocker process termination only accepts PIDs observed in the latest real blocker inspection.
