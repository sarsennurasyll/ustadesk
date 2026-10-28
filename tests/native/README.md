# Android navigation regressions

These tests operate a real app in an explicitly selected **owned, read-only,
disposable Pixel_6 API36 emulator**, through ADB/UIAutomator. They use Expo Go 58,
the real Express API and a newly migrated PostgreSQL `test_run_*` schema. They are
separate from Vitest and not automatically run by CI or the Goal Mode session.
No DB reset/teardown, production URL, external mail or publication is used.

For `--suite approval-links` start `mobile-fixture.js <evidence> --approval`.
This opt-in creates one additional synthetic assigned repair in AWAITING_APPROVAL
with a current estimate; other suites keep their original two-order fixture.
The scenario issues the capability through the real screen/API, checks native
Clipboard and WhatsApp fallback to the local system chooser, ru/kk/en × light/dark,
and that sharing records no customer decision. Never run another UIAutomator
reader concurrently: a second instrumentation session can terminate the first.

From the repository root with Node 24 and Python 3.9+, use an evidence directory
inside `.local/tmp`. Existing local runtime services must be healthy.
Launch your separate AVD with `-read-only -no-snapshot -port 5580`; do not point
this test at a personal device or an unrelated emulator. The layouts suite changes
only this emulator's density/font scale/cutout. Stop that read-only AVD afterward
to discard its temporary settings. Install the matching local Expo Go APK there.

In separate terminals (replace the evidence path consistently):

```bash
mkdir -p .local/tmp/mobile-native .local/cache/expo-native
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/native/mobile-fixture.js \
  .local/tmp/mobile-native

__UNSAFE_EXPO_HOME_DIRECTORY="$PWD/.local/cache/expo-native" EXPO_NO_TELEMETRY=1 \
NODE_OPTIONS=--dns-result-order=ipv4first EXPO_OFFLINE=1 TMPDIR="$PWD/.local/tmp" \
EXPO_PUBLIC_API_URL=http://127.0.0.1:3104 \
PATH="/opt/homebrew/opt/node@24/bin:$PATH" \
npm run start -w apps/mobile -- --localhost --port 8084
```

Fixture ports are loopback 3104 (HTTP/WebSocket proxy), 3105 (API), 3106 (test
control); a conflict must stop the fixture, never stop another process. Synthetic
credentials are written to the private ignored evidence file; do not publish it.
The proxy can discard one **real successful** payment response after DB commit;
the test checks the persisted ledger and captured retry keys, not a mocked API.

Node24 can resolve `localhost` to `::1` first; SDK58 Metro then listens only on
IPv6. The scoped NODE_OPTIONS above binds this test server to127.0.0.1 without
opening LAN access. Confirm the listener and `/status` before deep-link tests;
Expo Go's cached bundle can make earlier cold-start tests appear functional even
when a fresh IPv4 project download cannot connect. No proxy is required in the
verified workflow. Do not use `--lan` to work around a loopback mismatch.

```bash
ADB="$HOME/Library/Android/sdk/platform-tools/adb"
"$ADB" -s emulator-5580 reverse tcp:3104 tcp:3104
"$ADB" -s emulator-5580 reverse tcp:8084 tcp:8084
"$ADB" -s emulator-5580 shell am start -W -a android.intent.action.VIEW \
  -d exp://127.0.0.1:8084 host.exp.exponent
python3 -B tests/native/mobile-layout.py --serial emulator-5580 \
  --evidence .local/tmp/mobile-native --suite core
python3 -B tests/native/mobile-layout.py --serial emulator-5580 \
  --evidence .local/tmp/mobile-native --suite layouts
python3 -B tests/native/mobile-layout.py --serial emulator-5580 \
  --evidence .local/tmp/mobile-native --suite compact
python3 -B tests/native/mobile-layout.py --serial emulator-5580 \
  --evidence .local/tmp/mobile-native --suite preferences
python3 -B tests/native/mobile-layout.py --serial emulator-5580 \
  --evidence .local/tmp/mobile-native --suite links
```

`compact` checks 360dp navigation, camera lifecycle on tab/back, dark auth in all
three languages and the effective cutout reported by Android. `--adb` overrides
the SDK executable path; `ANDROID_HOME` is also respected.
The core test requires a fresh fixture with no earlier native payment test. Restart
only your fixture for a new isolated schema, then rerun; never erase ledger rows.
`--phase baseline` records the four observable navigation/inset failures against
the preceding UI and returns nonzero. It does not assert a corrected UI works.
All runs write individual check results and screenshots to ignored evidence.
Review screenshots as well as the booleans. Credentials, raw runtime evidence,
request keys and full logs stay out of Git. Stop only your fixture/Metro/AVD after
the checks. Expo Go tests are not standalone Android/iOS release certification.

Run `preferences` in a fresh owned read-only AVD with no previous UstaDesk
preferences. It verifies ru/system defaults, real SecureStore cold restarts for
en/dark, kk/system and ru/light, live OS theme changes and logout independence.
It force-stops only Expo Go in that emulator and retains the vault between starts.

`links` runs after logout with Russian controls. It cold-opens `/login` with valid
Unicode and6144 bytes of malformed percent escapes, verifies anonymous UI and
responsive English/Russian switching. It uses the installed Router in the actual
Hermes app and the existing `cold_restart` readiness procedure; no URI parser
mock. Host parser checks keep their separate2s bound. Run `preferences` first in a fresh read-only AVD
if combining suites, then `links`, `core`, `layouts`, `compact`. The core fixture
must still have no earlier payment scenario. Host tests separately exercise the
Router codecs through32768 malformed octets in bounded child processes.

Install the matching official Expo Go APK into the owned read-only overlay; old
SDK55 Go cannot execute the SDK58 app. Versioned downloads are linked from
[Expo's installation page](https://expo.dev/go). No Expo account, EAS upload or
store publication is involved. A system-app ANR/boot overlay is a failed native
attempt, never a passing app result; retain the failed log, confirm its package,
recover only the owned emulator and rerun. Never suppress an UstaDesk/Expo Go ANR.

Money regressions use decimal KZT input `12.34` and require persisted API/DB
`amountMinor=1234`, including one lost real response and a same-key retry.

`portal-presentation.js` runs Chromium with its sandbox enabled and a separate
profile inside evidence. It requires the existing Playwright tool package (it is
not an application dependency), Chrome and a running owned mobile fixture. It
registers a separate synthetic tenant, so the two-order mobile scenario remains
isolated. Vite test server uses strict loopback port 4174 and proxies the actual
fixture API; production/dev Vite config is unchanged. Run with Node 24:

```bash
node tests/native/portal-presentation.js .local/tmp/mobile-native
```

Set NODE_PATH to your installed tool runtime's node_modules if Playwright is
provided there. The test covers ru/kk/en, light/dark, 390/1280px, exact KZT,
explicit Almaty day boundaries, document labels, approval expiry/decision times
and one explicit persisted decision. Only date-section screenshots are saved;
URLs, QR and capabilities are not copied into public evidence. A failed test
returns nonzero; results/logs remain private in the evidence directory.


`--suite sharing` checks CX-04 with real HTTP/DB, Clipboard and the Android system
chooser (no recipient selected): explicit rotation, scoped emulator-only offline
failure/retry, first intake URL without rotation, URL discarded on close, technician
UI. It can reuse the current synthetic owner session; ordinary auth is covered by
core plus the final logout/login/org switch. Prior synthetic rows are retained,
audit increments and unique intake markers isolate retries. Fixture portal origin
is loopback4174. Raw URLs/screenshots/credentials remain in private evidence.
Android36 chooser detection uses actual foreground activity, never stale history.
`python3 -B -m unittest discover -s scripts/quality -p test_native_ui_state.py`
runs its parser regressions. The initial/HMR REMOVE_ROUTES dev warning is recorded
in CX-04 evidence; it was not silenced or declared fixed. Existing guards remain.


## Global search (CX-07)

Use the same owned read-only fixture/Metro setup and synthetic schema. Run:

```bash
python3 -B tests/native/mobile-layout.py --serial emulator-5580 \
  --evidence .local/tmp/mobile-native --suite search
python3 -B tests/native/mobile-layout.py --serial emulator-5580 \
  --evidence .local/tmp/mobile-native --suite search-back
```

`search` checks20 real owner/technician/foreign-org cases: phone/order/IMEI queries,
repair navigation/query retention, empty results, actual loopback network failure
and retry, camera lifecycle, ru/kk/en × light/dark, SQL-masked technician phone and
tenant switch cache clearing. The test fixture supplies a synthetic IMEI. It
removes/restores only the owned emulator reverse; shared services keep running.
`search-back` checks4 focused Back cases: IME, closing search, repair return and
inactive-tab scope. The app reuses the existing focus-aware useBackAction.

A system-app ANR is a failed environment attempt; record its exact observed title
and confirm its package before recovering only this temporary emulator. Never
dismiss an UstaDesk/Expo Go ANR as success. SDK introductory Continue/Close controls
are environment setup, not application assertions. Preserve failed results/screens
before another run. Camera preview and event/HTTP tests do not certify a physical
camera QR scan; actual imaging on a phone remains a separate manual check.

## Organization policies (CX-11)

Start a fresh synthetic fixture with `mobile-fixture.js <evidence> --policies`,
then run `mobile-layout.py --serial emulator-5580 --evidence <evidence> --suite policies`.
It checks disabled approval actions and no HTTP effect, ru/kk/en × both themes,
a NEW staff verbal attestation acknowledging the actual rejected decision,
one persisted repair transition, owner debt delivery with a required reason,
the translated persisted audit event, exact KZT instead of raw tiyn, and localized
Almaty decision time. The control server uses real APIs.

The fixture honors a supplied TEST_DATABASE_URL only when the existing isolated
loopback ustadesk_test validator accepts it. A separately owned local test PostgreSQL
may be used when retained schemas/resource pressure make the shared test engine
unreliable; keep its credentials/config in ignored .local, retain existing data,
and do not increase test timeouts or skip gates to hide the failure. Run heavy
full gates and the emulator serially on memory-constrained Macs.
