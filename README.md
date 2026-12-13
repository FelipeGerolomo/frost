# Frost ❄️

Frost is a macOS menu bar app for AWS IAM Identity Center sessions. This fork is based on [Frost by Zohar Zilberman](https://github.com/popen2/frost) and distributed under [Apache 2.0](LICENSE).

AWS SSO requires users to run the `aws sso login` command every once in while to refresh their credentials. Also, users have to setup their workstations by running `aws configure sso` and answering a bunch of questions.

This app tries to automate the process by only requiring the AWS SSO start URL, then getting all the rest of the details directly from AWS SSO's API.

Once a user has successfully logged-in, Frost will add profiles with predictable profile names (see below) to `~/.aws/config`.

When using [AWS SSO with federation](https://docs.aws.amazon.com/singlesignon/latest/userguide/samlfederationconcept.html), such as Google Workspace, Frost can refresh credentials without interrupting the user in most cases.

## Documentation

Read the [documentation](docs/docs/index.html) for signing in, managing profiles, choosing settings, and finding local files and logs.

## Install and update manually

Frost requires **macOS 13 Ventura or later**. Apple Silicon is the primary target, with an Intel ZIP also available. Download the matching archive from the [fork's releases](https://github.com/FelipeGerolomo/frost/releases), unzip it, and move `Frost.app` to Applications. For an update, quit Frost and replace the existing copy. Developer ID signing and notarization depend on how the release was built.

This fork removes Windows and Linux support, the automatic updater, the external Help link, EKS and Kubernetes discovery, and the bundled IAM authenticator. It leaves existing Kubernetes files and contexts alone.

## Build locally

Use Node.js 22.12 or later and npm on macOS. Build from `develop` or your feature branch.

```sh
npm ci
npm run build
npm run lint
npm run test:overlay
npm run test:auto-approve
npm run make -- --arch arm64
```

The app is in `out/Frost-darwin-arm64/` and the ZIP is under `out/make/zip/darwin/arm64/`. Use `--arch x64` for Intel. Local builds work without production signing credentials. Use `npm start` after building to run from the checkout.

## Branches and upstream synchronization

`main` is the upstream mirror. `develop` is the fork's permanent integration branch. Branch from `develop` for customizations and open every customization PR into `develop`. Keep fork commits off `main`.

To incorporate upstream changes, fetch and fast-forward `main` first. Review any unexpected divergence before continuing.

```sh
git fetch upstream

git switch main
git merge --ff-only upstream/main
git push origin main

git switch develop
git pull --ff-only origin develop
git switch -c chore/sync-upstream
git merge main
git push -u origin chore/sync-upstream
```

Resolve conflicts on the sync branch before pushing. Keep the macOS-only build and the deliberate removal of the updater, external services, and EKS integration. Open the sync PR into `develop`.

Once the fork changes are merged and CI has updated the draft, start the fork's release workflow explicitly on `develop`:

```sh
gh workflow run release.yaml --repo FelipeGerolomo/frost --ref develop
```

The workflow packages both macOS architectures and publishes the draft against the revision it built. Fork drafts use `vfrost-<version>` tags so the upstream version-stamping step on `main` cannot build them. Enable the `sign` input only when the fork has the Apple signing and notarization secrets. The upstream mirror still contains upstream workflow definitions, so select `develop` in the Actions UI for a fork release.

## The App Window

Open **Settings…** from the snowflake in the menu bar to configure Frost or inspect a refresh.

-   **Login** — the AWS SSO start URL and region. This is all Frost needs to
    get started.
-   **Behavior** — whether Frost refreshes credentials automatically or just
    notifies you, whether the AWS login page opens in a Frost window or in your
    default browser (where passkeys and password managers work), whether Frost
    approves the sign-in for you (see below), plus the global refresh hotkey (`⌘⇧R` by default, rebindable). A
    **Test** button fires a sample notification, which is also how you grant
    Frost notification permission on macOS the first time, and **Clear
    Cookies** wipes the cookies and local storage the in-app login window keeps
    — for switching accounts or shaking off a stuck login page — without
    touching your start URL, region, or profiles.
-   **Privacy** — how long run history is kept (7 days by default), and a button
    to erase it immediately.
-   **Credentials** — current token status, the accounts and permission sets you
    can access, and a **Refresh Now** button.
-   **Activity** — a log of recent refresh runs. Open any run to see each step
    (token and profiles), what it found, and the error if it failed.

Frost stores settings, run history, logs, and the AWS CLI's SSO cache locally. It uses AWS IAM Identity Center OIDC and Portal APIs to authenticate and discover accounts and roles. Sign-in can contact the AWS access portal, your identity provider, and resources those pages require. The installed app has no app-owned analytics, update checks, or remote diagnostic uploads. The profiles and cache remain compatible with tools that read AWS CLI v2's standard SSO files, including AWS SDKs, CDK, and Terraform.

## Automatic Approval

AWS SSO's approval is a multi-step affair: confirm the request, sign in, grant
access. None of those steps needs anything you have to type — they are buttons
on pages that say what they are about to do — so Frost clicks them itself.

The login page is loaded in a window that stays off screen, and when your
identity provider session is still live the refresh finishes without anything
appearing at all: no window, no browser tab, no Dock icon. The window comes up
only when the page needs *you* — a password, a one-time code, a security key to
touch — or when anything is off the expected path: a page Frost cannot read, a
button AWS has renamed, a load that fails, a flow that stops progressing. In
default-browser mode that same moment opens your browser instead.

Which surface you get follows your settings: the Frost window, your default
browser, or — in *Notification + hotkey* mode — a notification saying the
sign-in needs you, with nothing opening until you press the hotkey or click it.
The interruption arrives only for the refresh that could not finish on its own.

Frost clicks only on the AWS access portal's own approval pages, never on your
identity provider's, and only controls it recognises by AWS's id or by an exact
label ("Confirm and continue", "Allow access"). Anything that reads like a
refusal is never clicked. Turn the whole thing off with **Approve
automatically** under Behavior, and every sign-in shows its window from the
start.

## Security Keys and Passkeys

When you sign in through Frost's own login window (the default — see
**Behavior** above for the default-browser alternative), identity providers
often ask for a hardware key (YubiKey and friends), a passkey, or a saved
password. Those requests used to be invisible: the page simply sat there, with
nothing to say it was waiting for you to touch anything.

Frost now shows a small notice at the bottom of the login window for as long as
a request is pending — "Touch your security key", "Confirm with your passkey" —
and it disappears the moment the request completes or is cancelled. If the wait
drags on, the notice suggests what to try. And if you've switched to another app
in the meantime, the Dock icon (or the taskbar entry) asks for your attention
and the window title says what's pending, so a key waiting for a touch can't go
unnoticed.

If your key holds several credentials for the same identity provider, Frost asks
which account to sign in with instead of failing the sign-in.

## Profile Name Generation

Profile names are generated automatically using the AWS account name and the permission set name. For example, let's assume a user is defined with the following accounts and permission sets:

| AWS Account     | Permission Sets                      |
| --------------- | ------------------------------------ |
| ACME Main       | AdministratorAccess, PowerUserAccess |
| ACME Testing    | PowerUserAccess, BillingAccess       |
| ACME Production | AdministratorAccess, PowerUserAccess |

Then, the following profiles would be generated:

-   acme-main-administratoraccess
-   acme-main-poweruseraccess
-   acme-testing-poweruseraccess
-   acme-testing-billingaccess
-   acme-production-administratoraccess
-   acme-production-poweruseraccess

### Short Names

This is fine, but the names could be shortened by adding #short-names to the AWS account name.

To do that, [Change the AWS account names](https://aws.amazon.com/premiumsupport/knowledge-center/change-organizations-name/) you wish to shorten.

Using the example above, let's say we've changed the account names to:

| AWS Account             | Permission Sets                      |
| ----------------------- | ------------------------------------ |
| ACME Main (#main)       | AdministratorAccess, PowerUserAccess |
| ACME Testing (#test)    | PowerUserAccess, BillingAccess       |
| ACME Production (#prod) | AdministratorAccess, PowerUserAccess |

The profiles would now be named:

-   main-administratoraccess
-   main-poweruseraccess
-   test-poweruseraccess
-   test-billingaccess
-   prod-administratoraccess
-   prod-poweruseraccess

As for permission set names, you should try to use short names for those. Still, in case you've already used the predefined permission set names, Frost will automatically shorten them by:

| Predefined Permission Set Name | Shortened Name |
| ------------------------------ | -------------- |
| AdministratorAccess            | admin          |
| Billing                        | billing        |
| DatabaseAdministrator          | dba            |
| DataScientist                  | datasci        |
| NetworkAdministrator           | netadmin       |
| PowerUserAccess                | poweruser      |
| SecurityAudit                  | secaudit       |
| SupportUser                    | support        |
| SystemAdministrator            | sysadmin       |
| ViewOnlyAccess                 | viewonly       |

So we end up with these profiles:

-   main-admin
-   main-poweruser
-   test-poweruser
-   test-billing
-   prod-admin
-   prod-poweruser

### Region Selection

In some cases an AWS account should have a different default region than the one used by AWS SSO.

For example, your AWS SSO may have been created in `us-east-1` but one of the accounts has all of its services in `eu-west-1`. In this case, you'd like `~/.aws/config` to have `region = eu-west-1` for that specific account so that users don't have to pass a region to every CLI/API call.

To do that, add an `@region` to the account name.

In the example above, if the `ACME Testing` account is mainly used in `eu-west-1` we'd rename it to `ACME Testing (#test @eu-west-1)`.

## Sharing `~/.aws/config` With Other Tools

Frost doesn't own your `~/.aws/config` file, it only owns the profiles it wrote there. Every profile Frost generates is marked with a comment:

```ini
[profile main-admin]
# frost:managed - Frost updates and removes this profile. Delete this line to take it over.
sso_start_url = https://acme.awsapps.com/start
sso_region = us-east-1
sso_account_id = 123456789012
sso_role_name = AdministratorAccess
region = us-east-1
output = json
```

On every refresh, Frost rewrites the profiles carrying that marker, removes the ones that no longer exist in AWS SSO, and leaves everything else in the file exactly as it is. So your `[default]` profile, hand-written profiles, `[sso-session ...]` sections and comments all survive.

A few consequences worth knowing:

-   **Upgrading from an older version doesn't duplicate anything.** Older versions of Frost overwrote the whole file and wrote no marker. On the first refresh after upgrading, any unmarked profile whose name and contents are exactly what Frost would generate is adopted (marked as Frost's) instead of being added a second time.
-   **Deleting the marker takes the profile back.** Frost will stop updating or removing that profile. Note that it also stops keeping it in sync with AWS SSO.
-   **Frost never overwrites a profile it doesn't own.** If a profile you wrote yourself happens to have the same name as a generated one, Frost keeps yours and skips writing its own (it logs a warning when this happens).
