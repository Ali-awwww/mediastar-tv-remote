# Project rules

- The phone app in `expo/` talks to the TV directly over the home network, with no server: a remote must work without internet, and nothing about the home leaves it.
- `expo/lib/tv/` holds the Android TV Remote v2 client. Only `device.ts` touches native modules; `session.ts` and `controller.ts` stay pure so `fake-tv.test.ts` can run them against a local TLS server. Run `bun test lib/tv` from `expo/` after changing them.
- The TV's certificate is self-signed, so the system check is off in `device.ts`: `session.ts` must keep comparing the TV's key with the one saved at pairing before it answers anything, or another device could pose as the TV.
- Discovery enumerates every mDNS service type and scans them all; Android must use the DNSSD implType (NSD cannot hold many scans and screens silently vanish). A screen-looking name (TV-*, MAXHUB, panel, display) is always a screen, never "other devices".
- The same app runs on the screen in screen mode (`companion.ts` protocol, `startScreen` in `device.ts`): it announces `mediastar-remote`/`mediastarremote`, shows a 6-digit code, remembers paired phones by token. It acts only inside itself (focus, links, showing keys); volume/power/home for the whole device are shown-only and must stay labelled so.
