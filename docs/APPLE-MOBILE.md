# Baalda on iPhone and iPad

The iOS 15+ and iPadOS 15+ target shares the desktop editor, Rust vault storage, and Baalda team sync.

## Manage vaults in Files

1. Choose **New vault** in Baalda. Tap **Vaults in Files → Show in Files** to jump to the folder. If the device cannot open the shortcut, browse to **Files → Browse → On My iPad** (or **On My iPhone**) **→ Baalda → Baalda Vaults**.
2. To open an existing folder, put it directly under **Baalda Vaults** in Files. Choose **Open existing** on the welcome screen or **Vaults in Files** in the sidebar. Opening a folder leaves its contents in place. An empty folder stays empty.
3. Use **Vaults in Files** to rename a local vault or move it to **Baalda → Deleted Vaults**. To restore it, move the entire folder back to **Baalda Vaults** in Files and reopen it. Deleted Vaults is an ordinary folder on this device. Baalda never empties it automatically. Deleting directly in Files follows the system's own recovery rules.

Keep the **Baalda Vaults** parent folder and hidden `.context` data intact. Finish editing before moving a folder, and avoid simultaneous edits of the same note in different apps. Move the whole folder when renaming. A copied folder has a new filesystem identity and may still contain the original team sync stamp. Keep only one live copy per team vault. Renaming its local folder does not rename the team on the server. Removing the app can also remove its local vaults.

Existing installs already use `Documents/Baalda Vaults`. The update exposes that directory in place through [UIFileSharingEnabled](https://developer.apple.com/documentation/bundleresources/information-property-list/uifilesharingenabled) and [LSSupportsOpeningDocumentsInPlace](https://developer.apple.com/documentation/bundleresources/information-property-list/lssupportsopeningdocumentsinplace). Files can access the app's Documents directory, including local copies of team content. Account credentials stay in Keychain and app settings stay under Library. The settings track local directory identities across renames and container changes. If a folder was moved before its first launch on this version, select it again in **Vaults in Files**.

The live folder is inside the app's own Documents directory. **Show in Files** asks [UIKit to open a URL](https://developer.apple.com/documentation/uikit/uiscene/open%28_%3Aoptions%3Acompletionhandler%3A%29) using the Files app's `shareddocuments` scheme. Availability of this shortcut depends on the OS. The in-app folder list works independently. The [system folder picker and security-scoped access](https://developer.apple.com/documentation/uikit/providing-access-to-directories) are used for a separate provider copy. **Cloud vault sync → Sync now** remains a manual transfer. Do not choose the live folder as its own backup.

## Mobile feature support

| Area | Available on iPhone and iPad | Desktop only |
| --- | --- | --- |
| Vaults | Files, local Markdown, Baalda team sync, manual iCloud Drive and Google Drive copies | Arbitrary managed root, open by absolute path, Finder or Explorer actions |
| AI and Skills | Remote MCP connection details, server agent accounts and tokens, team Skills catalog and ZIP import | Local Codex or Claude execution, agent detection, local Skills installation and deployment, CLI background sync |
| Home and dashboards | Personal and shared Home, local HTML dashboards, regular browser links | Embedded external link dashboards and their creation tools, local agent runner |
| System | System authentication, device clipboard, app version information | Desktop updater, window and global zoom controls, native desktop folder import and export |

Desktop-only controls and startup calls are disabled on mobile. Existing shared settings and link files remain available to desktop clients.

## Download and install

Open the **Apple mobile app** run on the repository's Actions tab and download its artifact. The simulator artifact contains a ZIP preserving the app bundle. Extract it and run `xcrun simctl install booted /path/to/Baalda.app` on an Apple Silicon Mac with a running iPhone or iPad simulator.

The default run also produces a device IPA under **Baalda-iPhone-iPad-unsigned** for local signing. iPhone and iPad require a valid signature and provisioning profile to install it.

For registered devices, configure the repository variable `APPLE_DEVELOPMENT_TEAM` and secrets `IOS_CERTIFICATE` (base64 P12 with private key), `IOS_CERTIFICATE_PASSWORD`, and `IOS_MOBILE_PROVISION` (base64 ad hoc profile for `com.baalda.context` including the devices). Select **Build a signed IPA for registered devices** on manual dispatch, or set the repository variable `APPLE_MOBILE_SIGNED=true` to sign push builds. Install the IPA using Apple Configurator on a paired Mac. GitHub offers manual dispatch once the workflow is on the default branch. The workflow uploads artifacts and does not publish to the App Store.

For local builds, install the workspace dependencies in `app/`, enable the iOS platform in Xcode, add the Rust targets `aarch64-apple-ios` and `aarch64-apple-ios-sim`, and run `pnpm exec tauri ios build --target aarch64` from `app/apps/desktop`. An Xcode signing identity and provisioning profile are required for a device build.

For Apple Silicon Simulator builds, run the following from `app/apps/desktop`. The wrapper lets Xcode embed a simulator app identifier for Keychain access without a device certificate.

```sh
PATH="$PWD/../../../scripts/ios-ci:$PATH" pnpm exec tauri ios build --ci --target aarch64-sim --no-sign --archive-only
```

## Sign in to Baalda

Choose **Turn on sync → Continue with Google** and complete sign-in in the system authentication sheet. Keep Baalda open until the sheet closes. The server briefly redirects to a random port on `127.0.0.1` on the same device. Baalda checks the request state, exchanges the one-time code and saves the session in Keychain. Cancelling the sheet lets you retry.

This signs you in to Baalda for team vaults. Connecting a separate Google Drive copy requires the iOS client configuration below.

## Connect cloud storage

- **iCloud Drive** — choose **iCloud Drive / Files**, choose an iCloud Drive folder, then tap **Sync now**. The app remembers the folder on that device. Reselect it if access is revoked.
- **Google Drive** — enable the Drive API for a Google Cloud project and create an iOS OAuth client for the app's bundle identifier. Set the repository variable `GOOGLE_IOS_CLIENT_ID` before building. For a local build, set the same environment variable and run `python3 scripts/configure-ios-google.py` from the repository root. Select **Google Drive**, connect the account, then tap **Sync now**. The app requests the per-file `drive.file` scope and creates its own folder in My Drive. Reconnect after token expiry or an app restart. If the OAuth consent screen is in testing, add the Google account as a test user.
- **Team vaults** — sign in to the vault as an owner or admin. Each sync requests the caller's current access board and readable blob listing. Private entries are excluded, and view-only entries cannot import cloud edits. A provider folder has independent sharing. Copies already exported can remain accessible after a Baalda membership or grant is revoked.

Each run processes indexed notes and tree files present on this device. Embedded attachments are exported under their content-addressed paths. Local metadata under `.context/` stays in the app. If both copies of a file changed, the run counts a conflict and preserves both. Cloud edits to an existing linked file can flow back to Baalda. Cloud-only new files, external renames, and deletion propagation are not supported. Sync is user-triggered while the app is open.
