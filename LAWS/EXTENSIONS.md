# Extensions

An installed extension — a dashboard card or a theme from a catalog — MUST live inside the
open vault folder so copying or encrypting the vault carries the operator's extensions with it.

An extension package MUST be verified against its declared SHA-256 digest before it is written
into the vault; a digest mismatch or invalid manifest MUST be refused without modifying any
installed file.

A registry check MUST fetch the shared catalog index and MUST NOT transmit the operator's
installed extension identifiers in request URLs or headers.

Auto-update MUST default to off for every installed extension.

An installed extension MUST only auto-update when the operator has explicitly enabled
auto-update for that individual extension.

When an installed extension updates automatically, the studio MUST notify the operator of the
new version and its summary of changes, and MUST keep the previous version available for
rollback.

A dashboard card extension MUST run in an isolated sandbox with no outbound network access, no
access to the app bridge, and no write access to the vault.

A dashboard card extension MUST receive only the read-only vault data slices declared in its
manifest, filtered by the active area lens.

An official extension card MAY override a built-in Home card when installed and enabled; when
that extension is disabled, removed, or fails to render, Home MUST fall back to the built-in
card.

A non-official registry MUST NOT be allowed to override a built-in Home card.

An extension card pinned to Home MUST obey the Dashboard's page lock, keyboard and drag
arrangement, resize handles, and three-card companion chat context rules.
