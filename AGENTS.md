# AGENTS.md

Gotchas for working on Frost. Read before changing build config, dependencies,
or the release pipeline.

## Layout

Frost is an Electron tray app (an AWS SSO credentials refresher) for macOS. There is no bundler; almost every `src/*.ts` runs in the
main process. Three exceptions:

- `src/login-overlay.ts` is browser code injected into the login page (the
  WebAuthn toast). It has its own compile (`tsconfig.overlay.json`); the main
  `tsconfig.json` excludes it.
- `src/approve-overlay.ts` is the same kind of thing under the same compile —
  the driver that clicks the AWS approval steps. Neither may import anything:
  an import makes the output a module, which is not injectable as a classic
  script, and is why each signal constant is duplicated in its main-process
  counterpart rather than shared.
- `src/dashboard.html` is copied verbatim by `build:assets` and is neither
  type-checked nor linted.

`build:assets` is `tools/copy-assets.js`, plain Node with no dependencies. Any
other asset the app reads off disk needs a rule in its `RULES`: a file missing
from `dist/` fails at runtime only, while a rule that matches nothing fails the
build. It replaced `copyfiles`, which was unmaintained and brought a vulnerable
`glob` with it; don't bring back a dependency for copying files.

## Prefer these modules over doing it inline

- **`src/atomic-write.ts`** — `writeFilePreservingMode()` for files the user
  co-owns (`~/.aws/config`). A hand-rolled temp-file +
  rename replaces the inode, dropping the destination's mode, owner and
  symlink identity. Files that must be 0600 whatever they replace (the SSO
  token cache) call `atomically` directly.
- **`src/logging.ts`** — transport config, retention sweep, `describeError()`.
  Log errors through it; interpolating the error loses the AWS SDK's exception
  name, HTTP status and request id.
- **`src/user-config.ts`** — `validateUserConfig()`. Kept out of `config.ts`,
  which constructs the electron-store and so needs a live Electron app.
- **`src/run-log.ts`** — the per-run step log behind the Activity panel. One
  run at a time; `refresh()` guards on `isWorking` because a second run would
  overwrite the current-run slot.
- **`src/schedule.ts`** — every delay `setNextTokenRefresh()` may use, plus
  `loginRetryAction()`, the decision behind replacing a login nobody finished.
  Four rules: a delay is never derived from the stored token expiry (after a
  failure it is in the past, which collapses to the floor and reopens the login
  page in a loop, #83); a failure *after* the token was renewed keeps the expiry
  schedule rather than an error retry, which would reopen the login page for an
  unrelated failure; only the user ending a login themselves
  (`cancelledByUser`) stops it being replaced; and a login nobody finished is
  replaced with **no backoff at all** — continuous refreshing is the premise, so
  a dead device code is replaced by a live one for as long as it takes.
  `MIN_LOGIN_CYCLE_MS` is a floor, not a backoff: it never grows, and nothing
  waits for it unless a login fails the instant it starts. What keeps that from
  piling up login pages is that an attempt with nobody at the machine never
  shows anything (see automatic approval). No electron imports.
- **`src/page-script.ts`** — `loadPageScript()` / `injectIntoEveryFrame()`,
  used by both injected scripts. Injection follows sub-frames because
  `executeJavaScript` on a `WebContents` reaches the top frame only, and a
  sign-in page routinely puts the interesting part in a cross-origin `<iframe>`.
- **`src/auto-approve.ts`** — the main-process half of automatic approval (see
  its own section). Its timers are what guarantee a hidden login window always
  ends up in front of the user.
- **`src/browsing-data.ts`** — `clearBrowsingData()`. The login window takes no
  partition, so it clears `session.defaultSession`: `clearData()` plus
  `clearAuthCache()`, which that does not cover. Settings are left alone.

## Dashboard

`src/dashboard.html` is the only renderer: one self-contained file, no
framework, not type-checked or linted.

- It reaches the main process only through the `window.frost` bridge in
  `src/preload.cts`. Handlers live in `src/window.ts`, which takes an
  `IpcCallbacks` object so it never imports `aws-sso.ts` — that would be a
  cycle.
- Every value interpolated into `innerHTML` must go through `esc()`; account
  names, role names and error strings come from AWS. Never build a selector
  or an inline handler out of a value — an HTML attribute is decoded before its
  contents are parsed as JS or CSS, so escaping does not hold there. Put it in
  a `data-` attribute and read it back.
- New IPC handlers go through `handleFromDashboard()`, which rejects anything
  but the dashboard's own top frame, and need a matching entry in
  `src/preload.cts`. Nothing type-checks the two against each other, so a
  missing entry is a button that silently does nothing.

## Commands

npm only (`package-lock.json`; CI runs `npm ci`). Do not add a `yarn.lock`.

- `npm run build` — `tsc`, then copies the tray icons and `dashboard.html`.
- `npm run lint` — oxlint, configured by `.oxlintrc.json`.
- `npm run test:overlay` and `npm run test:auto-approve` exercise native Electron windows after `npm run build`. CI runs them as a separate macOS job.
- `npm start`, `npm run package`, and `npm run make` use Electron Forge.
- `npm run make -- --arch arm64` makes a native Apple Silicon ZIP. Use `x64` for Intel.

## ESM

`"type": "module"`, `module`/`moduleResolution: NodeNext`.

- Relative imports carry a `.js` extension even though the source is `.ts`.
- No `__dirname`/`__filename`; derive it from `import.meta.url`.
- `tsconfig` needs an explicit `rootDir`.
- `forge.config.js` is ESM; no `require`.

## Login window WebAuthn overlay

Electron services `navigator.credentials` but draws no UI, so a page waiting
for a security key looks broken. `src/login-indicator.ts` fills that gap, wired
up before `loadURL` and only for the in-app window; the default-browser mode
gets the browser's own prompts.

- `src/login-overlay.ts` is compiled separately, read off disk, and injected
  into every document the login window loads. It wraps
  `navigator.credentials.{get,create}` and draws a toast while a request is
  pending. It re-injects safely; a `window` flag makes it a no-op.
- **It has to be running before the page's own scripts are.** A page that asks
  for the key as it boots — Google's security-key challenge does — has already
  called `navigator.credentials.get()` by `dom-ready`, and a wrapper installed
  after the call sees nothing: no toast, no title, no log line, just the silent
  window the overlay exists to prevent. So `attachLoginIndicator()` registers
  it through the `WebContents` debugger with
  `Page.addScriptToEvaluateOnNewDocument`, which runs it at document start in
  the page's own world. Three details there all fail silently:
    - `Page.enable` first, or the registration resolves and does nothing.
    - There has to be a renderer to talk to. On a window that has loaded
      nothing the command never resolves — no error, a hung promise — which is
      why `attachLoginIndicator()` loads `about:blank` first, is `async`, and
      must be awaited before `loadURL`.
    - It reaches the top document — across the cross-origin hop to the identity
      provider, which changes renderer process — and frames sharing its
      process, but not a cross-origin `<iframe>`, which has its own CDP target.
  Injecting on `dom-ready`, main frame plus sub-frames
  (`src/page-script.ts`), stays as the fallback for those and for a debugger
  that would not attach. Being attached is also why the login window cannot
  open DevTools.
- Its compile differs deliberately: `module: ESNext` (NodeNext would append an
  export statement, a syntax error in an injected classic script), `lib: DOM`
  with no Node types, and no source map. It must stay import-free — an import
  makes the output a module and breaks injection, which is why its signal
  constant is duplicated rather than shared with the indicator. Keep the two
  in sync.
- The overlay runs in the page's world, so its only channel back is a
  console line with a magic prefix. The remote page could forge those, so
  nothing security-relevant may depend on them.
- It lands on pages Frost does not control: no `innerHTML`, no `<style>`
  elements (CSP and Trusted Types reject them), a closed shadow root, host
  styles pinned `!important`, and `pointer-events: none` so it cannot swallow a
  click.
- `select-webauthn-account` is registered on the session here. Electron cancels
  the request outright when nothing is listening, which blocks any key holding
  several credentials for the same relying party. Invoke the callback exactly
  once on every path, and unregister using the `Session` captured while the
  window was alive — reaching through the destroyed `WebContents` throws, which
  Electron shows as a modal dialog on close.

`attachLoginIndicator()` takes an optional `onUserNeeded` callback and calls it
when a credential request starts and before the account picker opens. Under
automatic approval the window may not be on screen yet, and a modal sheet on a
window nobody can see is a prompt nobody can answer.

`npm run test:overlay` is the regression test for all of that: it drives the
real `attachLoginIndicator()` on a real `BrowserWindow` against pages that ask
for a key before and after `dom-ready`, and asserts the wait reached the main
process. No key needed — only the start of the request matters, and that is
signalled the moment the page asks. CI runs it.

The overlay's drawing can also be checked on its own, since it is import-free
browser code: `new Function("window", source)` over the built
`dist/login-overlay.js` with a stub `window`, or a Playwright page — the only
way to try it against a strict CSP or hostile `!important` CSS.

## Automatic approval

AWS SSO's device authorization is a multi-step approval — confirm the request,
sign in, grant access — and none of the approval steps carry anything the user
has to supply. `src/approve-overlay.ts` clicks them, `src/auto-approve.ts`
watches, and `getNewToken()` keeps the window hidden (`show: false`) until one
of them says the user is needed (issue #1). Keep these true:

- **The login always ends up somewhere.** `auto-approve.ts` runs a stall timer
  (reset by navigations, loads and clicks) and an absolute one, and hands over
  on a failed load or an unreadable script. Every exit from the silent attempt
  reaches `onUserNeeded`, which becomes `window.show()` — or, in
  default-browser mode, `shell.openExternal`, destroying the hidden probe only
  once the browser is up. A new way for the flow to end without arriving there
  is a refresh that hangs invisibly until the device code expires.
- **Unattended, "somewhere" is a hold, not the screen.** When nobody is at the
  machine (`powerMonitor.getSystemIdleTime()`, see `AWAY_IDLE_SEC`), the same
  `onUserNeeded` *parks* the attempt — nothing is shown, the page keeps being
  driven, and the poll loop hands it over the moment somebody is there, as does
  a refresh the user asks for (`showParkedLogin`, which is why `refresh()` no
  longer just skips a run in progress). A login page opened into an empty room
  is dead in ten minutes, which is what made an overnight refresh a morning of
  expired credentials. Parking rather than aborting is deliberate twice over: a
  slow identity provider can still come through on its own, and the user who
  returns gets a page that is already loaded. Presence is re-read at each poll,
  never captured once per run.
- **`backgroundThrottling: false` on the window.** Chromium throttles timers in
  a window that is not visible, and the driver's scan loop is a timer.
- **Clicking is deliberately narrow.** Only on the device-authorization hosts
  (`*.awsapps.com`, `device.sso.<region>.amazonaws.com`), only controls matched
  by AWS's own ids or an *exact* label, never one whose label reads like a
  refusal, and a few per document at most. Anything else stalls, and stalling
  shows the window — the safe failure. The buttons next to the ones we want
  deny the request.
- **"The user is needed" is an empty visible field.** The device page's own
  code field arrives prefilled from `verificationUriComplete`; an empty one is
  a password, a username or a one-time code. Scanning continues after the user
  takes over, so the approval steps after their sign-in are still clicked.
- **The hand-over goes to the surface the settings ask for**, which includes
  notify mode: with automatic approval on, the notification moves from the
  start of every refresh to the hand-over, and nothing opens until the user
  answers it (`triggerPendingAuth()`, the same trigger the hotkey uses). The
  wait is cancelled when the run ends, or `hasPendingAuth()` would keep saying
  yes and swallow the next hotkey press.
- The console signal is forgeable by the page, exactly like the overlay's, so
  it may only ever decide whether to show a window.

`npm run test:auto-approve` (`tools/test-auto-approve.js`) is the regression
test, and it is end to end: it drives the real `refresh()` — the entry point
the tray, the hotkey and the timer all use — against a stub of AWS SSO, and
asserts on what the user would have seen. Four interceptions make that possible
without the app knowing it is under test, and all four are worth keeping:

- `AWS_ENDPOINT_URL_SSO_OIDC` / `AWS_ENDPOINT_URL_SSO` are an AWS SDK feature,
  so the device authorization, the polling and its
  AuthorizationPendingException are the real client talking a real protocol to
  a stub service over HTTP. The token only becomes redeemable when the stub's
  approval page is actually fetched, so nothing passes without a real click.
- `session.protocol.handle("https", ...)` serves the pages at their real names,
  so the renderer sees `https://d-….awsapps.com`, a secure context, and a
  genuine cross-origin redirect to the identity provider. Served from localhost
  it would prove nothing: the host rule is the point.
- `Notification.prototype.show` and `shell.openExternal` are recorded rather
  than performed — "what was the user told" and "where were they sent" are the
  assertions, and a CI runner has neither a notification daemon nor a browser.
  `Notification` itself is a non-configurable export, so the patch has to go on
  the prototype.
- `powerMonitor.getSystemIdleTime()` answers whatever the scenario says. Frost
  only puts a login page in front of somebody who is there, so real idle time
  would make these depend on whether anyone had touched the keyboard: green on
  a fresh CI runner, red on a desktop five minutes after you started them and
  walked away.

`HOME` and the electron-store move to a temp directory, so a run touches
nothing of yours. Ten scenarios, ~30s, one per outcome:

| Scenario | What must be true |
| --- | --- |
| Portal session is live | Token collected, **no window ever shown**, no notification |
| Federated, IdP session is live | Same, and the cross-origin hop happened |
| Federated, IdP wants a password | Window shown; after the test signs in, the driver finishes the approval |
| Notify mode, approval needs nobody | No notification and no window: it finishes in silence |
| Notify mode, the page needs the user | **Notified at that moment**, nothing shown until `triggerPendingAuth()` |
| Default-browser mode | `openExternal` gets the verification URL, no window shown |
| Automatic approval off | Window visible from the start, nothing driven |
| IdP page with an "Allow access" button | Never clicked — it is not our host |
| AWS page nothing recognises | Nothing clicked, including a refusal wearing `cli_login_button`'s id; window comes up |
| Nobody at the machine | The login is held hidden, and shown when presence returns |

It is a real test, not a smoke test, and each mutation fails exactly one
scenario: the host rule returning `false` fails both approval scenarios and
returning `true` fails the identity-provider one; dropping the refusal rule
fails the unrecognised-page one; `isUserPresent()` returning `true`
unconditionally fails the unattended one; skipping the notify branch of the
hand-over fails the notify ones. Confirm with a mutation before
trusting a change here.

The matching rules alone can also be exercised without a browser —
`approve-overlay.ts` is import-free, so `new Function("window", source)` over
the built file with a stub `window` runs them — which is the quicker loop while
writing them.

## `~/.aws/config` ownership

`src/aws-config.ts` merges into the user's file and must never rewrite it
wholesale; it is shared with the AWS CLI and with whatever the user wrote by
hand. `mergeAwsConfig()` is pure.

- Frost's own profiles carry a marker comment under the section header. Only
  marked sections are rewritten or removed.
- Unmarked sections survive verbatim — comments, blank lines, `sso-session` and
  `services` sections. Comments above a header travel with that section.
- An unmarked profile whose keys and values exactly match what Frost would
  generate is adopted and marked. That is the upgrade path from versions that
  wrote no marker; without it the first refresh would duplicate every profile.
  Adoption compares the **full** key set, so adding a generated key means
  existing profiles stop matching and get skipped instead.
- A same-named profile the user wrote is left alone and Frost skips its own.
- Writes go through `writeFilePreservingMode()` and are skipped when the merged
  contents are unchanged.

## macOS

Use the macOS inset title bar, template tray PNGs and native Dock behavior.
Keep shortcut labels in `src/hotkey.ts` and `src/dashboard.html` aligned.
The app registers at login through `app.setLoginItemSettings`.

## Dependencies

- **AWS SDK v3** modular SSO and OIDC clients use the command pattern.
  Match exported service exceptions with `instanceof`.
- **electron-log v5**: import `electron-log/main` in the main process; error
  catching moved to `log.errorHandler`.
- **electron-store v12**, **delay v7**, **uuid v14**: pure ESM.
- **oxlint, not ESLint.** oxlint has its own parser and never loads the
  TypeScript compiler API, which is what lets this repo hold a single
  TypeScript — see the TypeScript note below. `eslint`, `typescript-eslint` and
  `@eslint/js` are gone; don't reintroduce them without reading that note.
  `.oxlintrc.json` **pins the rule set**: `categories.correctness` is off and
  `plugins` is just `["typescript"]`, so the 68 listed rules are all that run —
  a faithful port of what `js.configs.recommended` plus
  `tseslint.configs.recommended` enforced, and immune to a new oxlint release
  widening it. Enabling a category is a real decision; make it deliberately,
  with the new findings fixed. Only `no-octal` had no equivalent, and it is
  unreachable: octal literals are a syntax error in an ES module, so `tsc`
  rejects them first. `no-unassigned-vars` still catches pagination loops that
  never reassign their continuation token. Type-aware rules are available but
  off — `oxlint --type-aware` with `oxlint-tsgolint`, which runs on TS 7 — and
  currently report a dozen findings worth fixing on their own terms.
- **`@types/ini`** supplies the config parser types.
- **TypeScript 7, and only one of it.** TS 7's package exports `version` and
  `versionMajorMinor` from its main entry and nothing else — the TS 6 compiler
  API moved behind `typescript/unstable/*` in a different shape. So **any** tool
  doing `import ts from "typescript"` needs a TypeScript 6 alongside TS 7; that
  is not an eslint quirk, and ts-jest, ts-node and ts-morph are in the same
  position. The linter was the only such tool here, which is why it is oxlint.
  Before adding a dependency that reaches for the compiler API, grep
  `node_modules` for `require("typescript")` — if the answer stops being "none",
  the single-TypeScript property is what you are trading away.
- **macOS 13 is the documented OS floor.** Keep the README and install page aligned with Electron's supported OS versions.
- The `@electron/rebuild` → `node-gyp@^13` override avoids the vulnerable `tar@7` range brought in by node-gyp 12. Recheck the override when the parent upgrades.

## CI and release

- `main` is an upstream-only mirror. Branch from `develop` and target `develop` for fork changes. See the README for the upstream sync workflow.
- `ci.yaml` builds, lints, runs synthetic tests and packages macOS on PRs to `develop` and pushes to `develop`. Its build jobs receive no signing secrets. Pushes to `develop` update the release draft.
- `build.yaml` makes Apple Silicon and Intel ZIPs. Forge copies built assets, runtime dependencies, package metadata and the license. Run the full build to remove stale generated files before packaging.
- `release.yaml` on `develop` is manual only. Use `--ref develop`, take the version from a `vfrost-<version>` develop draft, and publish after attaching both archives. Do not add an automatic release trigger.
- Keep the labeler checkout-free on `pull_request_target`. It runs with a write token and only calls the API.
- Keep `NODEJS_VERSION` in `ci.yaml` and `build.yaml` aligned.

## Documentation site

`docs/` is static HTML with no build step, served as committed, so anything
added has to work opened directly.

- `docs/index.html`, `docs/download.html` (links to the fork releases)
  and `docs/style.css` are the marketing site.
- `docs/docs/*.html` is the documentation, one page per feature, plus settings
  and reference pages. `docs/docs.css` layers on `style.css`, which the
  marketing pages also link because the landing page reuses its card styles.
- **The page list lives only in `SECTIONS` in `docs/docs/docs-nav.js`**, which
  renders the sidebar and the pager. A page missing from it exists but is
  unlinked.
- Every page carries the same shell. Copy an existing page rather than
  assembling one.
- Content is written against the behaviour in `src/`, not the README: changing
  a default, a setting, a generated key set or a file path means updating the
  matching page. `settings*.html`, `files.html` and `profiles.html` go stale
  fastest.
- Worth re-running after edits: a link and anchor check across `docs/**/*.html`,
  and a Playwright pass in both colour schemes at a narrow and a wide viewport,
  since nothing else exercises `docs.css`.

## Electron Forge 8

The `@electron-forge/*` devDeps are on the stable 8.x line (`^8`). Forge 8 ran
here as a pinned alpha before it went stable, because the 7.x line carries an
unfixable symlink path-traversal advisory (GHSA-jmr9-qjv8-65gv) through the
packager's zip extraction; the packager major that Forge 8 adapted to replaced
that dependency. Do not go back to 7.x: pulling the newer packager under
Forge 7 via an override does not work — its hooks became promise-based while
Forge 7 still passes a callback.

## macOS signing/notarization

Signing and notarization are optional on the manual macOS release workflow. The default local package needs no Apple credentials.

- Signing uses per-file options for entitlements, hardened runtime and
  signature flags. The old kebab-case keys are silently ignored.
- Notarization uses notarytool API-key auth: the key option is the **path** to
  the `.p8`, plus key id and issuer. The workflow writes the key to the
  location the tool expects.

## Verification

Build and lint cover generated code and style. Run the two Electron suites to
exercise sign-in with synthetic AWS responses. The automatic-approval suite
also checks multiple roles/accounts, the AWS CLI files and an existing
Kubernetes configuration sentinel.

Smoke-test the dashboard in Electron when changing its inline JavaScript.
Verify the sandboxed preload still exposes every named dashboard method, the
menu bar items appear and the dashboard receives state. Inspect packaged ZIPs
and contents separately. Signing, notarization, and actual IdP behavior need
the corresponding credentials, trust setup, and environment.
