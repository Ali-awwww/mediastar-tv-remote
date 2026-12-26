# Project rules

- The phone app in `expo/` talks to the TV directly over the home network, with no server: a remote must work without internet, and nothing about the home leaves it.
- `expo/lib/tv/` holds the Android TV Remote v2 client. Only `device.ts` touches native modules; `session.ts` and `controller.ts` stay pure so `fake-tv.test.ts` can run them against a local TLS server. Run `bun test lib/tv` from `expo/` after changing them.
- The TV's certificate is self-signed, so the system check is off in `device.ts`: `session.ts` must keep comparing the TV's key with the one saved at pairing before it answers anything, or another device could pose as the TV.
