# Expo SDK 58 Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the phone app from Expo SDK 57 to SDK 58 as store version 2.6.0, looking and behaving as it does now.

**Architecture:** One branch and one draft pull request, merged only once 2.6.0 is out in both stores (the 2.5.0 procedure, `mobile/docs/store-release-one-app.md` §9). Our own start-up module, `mobile/modules/scene-start`, stays. The new iOS see-through header is switched off so no screen changes.

**Tech Stack:** Expo 58.1.x, React Native 0.88, React 19.3.0, Expo Router 58, NativeWind 4, EAS Build.

**Spec:** There is no separate spec. The "Findings" section below is what this plan argues from.

## Findings (checked 27 Dec 2026)

| # | Finding | What it means here |
|---|---|---|
| F1 | SDK 58 shipped 15 Oct 2026 (58.1.5 is the newest). SDK 59 is in beta, stable planned for early January ([changelog](https://expo.dev/changelog/sdk-59-beta)). | Go to 58, which has had months of fixes. Do not take 59 in the same step. |
| F2 | [expo#52878](https://github.com/expo/expo/issues/52878) (a background wake runs no JavaScript) and [expo#55145](https://github.com/expo/expo/issues/55145) (a returning window starts a second copy) are both open and labelled `sdk-58`. | `scene-start` and `withRepsetSceneDelegate` stay. Without them a gym arrival with the app closed is lost, with no error. |
| F3 | SDK 58 adopts scenes itself; `ios.enableSceneSupport` does nothing there. Its scene manifest no longer comes from `expo-build-properties`. | `withRepsetSceneDelegate` throws unless it finds exactly one scene entry. Its place in the plugin order was chosen for SDK 57 and must be proved again. |
| F4 | On iOS 26 and later, Stack headers are see-through by default, and content runs underneath ([router guide](https://docs.expo.dev/router/migrate/sdk-57-to-58/)). | No screen sets `headerTransparent`. Every staff screen with a header would change, and 5 screens use `useHeaderHeight()` to place the keyboard. |
| F5 | `expo-router/react-navigation` lost some exports. `usePreventRemove` now comes from `expo-router`. The guide says nothing about `useHeaderHeight`. | 5 screens import from there. |
| F6 | `navigation.dispatch` is queued until after the React commit. | `schedule/availability.jsx` dispatches from the "discard changes?" prompt. |
| F7 | `transitionEnd` is not mentioned in the guide, but the navigation core was reworked. | `SplashGate` depends on it. If it stops firing, the opening screen stays for its 3 second limit. |
| F8 | `enableProguardInReleaseBuilds` is deprecated for `enableMinifyInReleaseBuilds`. | One line in `app.config.js`. |
| F9 | React Native 0.87/0.88 removed `InteractionManager`, deep `Libraries` imports and some `StatusBar` props; `File.write()` became async. | None are used. `upload-bytes.js` only calls `File.bytes()`. |
| F10 | `decode-uri-component` GHSA-qr28-fpjm-wq7f is accepted until **31 Jan 2027**; the allowlist says expo-router 58 is the fix. The two `domutils` entries expire the same day and SDK 58 does not fix them. | If this is not released by 31 Jan, the audit goes red. Not an outage: re-date the entry with its reason. |

## Global Constraints

- `expo` is `~58.1.5` or a newer 58.x. Never `@latest`, which may be 59 by then.
- `version` and `runtimeVersion` are both `2.6.0`.
- Minimums in SDK 58: Node 22.13, iOS 16.4, Android 7, compileSdk 37, targetSdk 36.
- `mobile/eas.json` keeps a full Xcode 27 image name on `production`, never an alias.
- Plain `npm ci`, never `--legacy-peer-deps`.
- The pull request stays a draft until 2.6.0 is live in both stores. Merging sooner stops updates to every phone on 2.5.0.
- Merge other `mobile/` and `shared/` work before the build, or hold it until after the merge.
- Building uses the monthly EAS build allowance, so ask the owner before starting builds. Submitting for review and releasing are the owner's.

## Review Focus

1. A gym arrival with the app fully closed is recorded (Task 5, real iPhone only).
2. Opening the app after such an arrival shows one running app, not a restart (Task 5).
3. On iOS 26 and later, the first row of a list is not hidden under the header, and the keyboard does not cover the message box (Task 3).
4. Leaving Availability with unsaved changes still asks, and "Discard" leaves the screen once (Task 3).
5. A minified Android release build opens and signs in; a debug build cannot show this (Task 5).

---

> **What the plan missed (31 Dec 2026).** (1) `withRepsetSceneDelegate` stopped
> `expo config --type introspect`, which EAS runs first: the manifest is now whole
> in `ios.infoPlist`. (2) The status bar is decided by each native screen, so
> `<StatusBar>` alone left black text on dark green: `AppStatusBar`.

### Task 1: Move the packages

**Files:**
- Modify: `mobile/package.json`, `mobile/package-lock.json`

**Interfaces:**
- Produces: an installed SDK 58 tree the other tasks build on.

- [ ] **Step 1: Branch and draft pull request.** `git fetch origin main && git checkout -b expo-58 origin/main`. Open the pull request as a draft, titled `EXPO58.1 — the phone app on Expo SDK 58 (2.6.0)`.
- [ ] **Step 2: Check again that F2 is still true.** Open both Expo issues. If both are closed by a fix in the 58.x being installed, stop and ask the owner whether to drop `scene-start` in a later release. Do not drop it in this one.
- [ ] **Step 3: Upgrade.** In `mobile/`: `npx expo install expo@^58.0.0 --fix`.
- [ ] **Step 4: Match the packages Expo does not manage.** `npx expo-doctor@latest`, then for `nativewind`, `@kingstinct/react-native-healthkit`, `react-native-nitro-modules` and `@bacons/apple-targets` keep the current major unless doctor or the build refuses it. HealthKit 14 → 16 is two majors: if it is forced, read its release notes and list what changed in the pull request.
- [ ] **Step 5: Prove a clean install.** `rm -rf node_modules && npm ci`. Expected: no peer dependency error.
- [ ] **Step 6: Prove both bundles build.** `npx expo export --platform ios --output-dir /tmp/e58-ios` and the same for `android`. Expected: both finish. An unresolved import from `expo-router/react-navigation` is fixed in Task 3, so do that step first if it stops here.
- [ ] **Step 7: Commit.**

### Task 2: Native settings and the start-up module

**Files:**
- Modify: `mobile/app.config.js`, `mobile/modules/scene-start/README.md`
- Test: `tests/ios-scene-start.test.js`, `tests/eas-ios-image.test.js`

**Interfaces:**
- Consumes: Task 1's installed tree.
- Produces: `runtimeVersion` `'2.6.0'`; a generated scene manifest whose one entry names `RepsetSceneDelegate`.

- [ ] **Step 1:** Set `version` and `runtimeVersion` to `'2.6.0'`, with a line in the `runtimeVersion` history comment: SDK 57→58, new lane.
- [ ] **Step 2:** Remove `ios: { enableSceneSupport: true }`. Rename `enableProguardInReleaseBuilds` to `enableMinifyInReleaseBuilds`; leave `enableShrinkResourcesInReleaseBuilds: true`.
- [ ] **Step 3: Generate the iPhone project.** `npm run prebuild -- --platform ios --no-install`, then:

  ```bash
  plutil -p ios/*/Info.plist | grep -A14 UIApplicationSceneManifest
  ```

  Expected: one configuration, with `UISceneDelegateClassName => "RepsetSceneDelegate"`. If prebuild throws "expected the scene manifest", read where SDK 58 writes it and move `withRepsetSceneDelegate` so it runs after that. Update the error text and the comment, which name `expo-build-properties`.
- [ ] **Step 4: Update the order test to match what Step 3 proved.** `tests/ios-scene-start.test.js` asserts our plugin is listed above `expo-build-properties`. Keep that assertion if the order still matters; otherwise replace it with one on the plugin SDK 58 really uses.
- [ ] **Step 5: Check the Swift still matches Expo's.** Against `node_modules/expo/ios`, confirm `ExpoAppSceneDelegate` is still open to subclassing with `scene(_:willConnectTo:options:)`, and that `ExpoReactNativeFactoryProvider` still has `window`, `reactNativeFactory` and `reactNativeFactoryModuleName`. Then compile for the simulator: `npx expo run:ios`. Expected: it builds and opens.
- [ ] **Step 6:** Run `npx vitest run tests/ios-scene-start.test.js tests/eas-ios-image.test.js tests/mobile-opening-screen.test.js tests/one-iphone-app.test.js`. Expected: all pass.
- [ ] **Step 7:** Delete the generated `ios/` folder (it is not kept in git). Commit.

### Task 3: Navigation and headers

**Files:**
- Modify: every `_layout.jsx` under `mobile/app/` that renders a `<Stack>`, except the root one (37 files on 27 Dec 2026; the test below finds them)
- Modify: `mobile/app/(staff)/email/[conversationId].jsx`, `instagram/[conversationId].jsx`, `whatsapp/[conversationId].jsx`, `schedule/availability.jsx`, `schedule/time-off-new.jsx`
- Test: `tests/mobile-header-opaque.test.js` (create)

**Interfaces:**
- Produces: every Stack that can show a header sets `headerTransparent: false` in its `screenOptions`.

- [ ] **Step 1: Write the failing test.**

  ```js
  // SDK 58 makes iOS 26+ Stack headers see-through, with content underneath.
  import { describe, expect, it } from 'vitest'
  import { globSync, readFileSync } from 'node:fs'

  const layouts = globSync('mobile/app/**/_layout.jsx')
    .filter((f) => f !== 'mobile/app/_layout.jsx') // draws no header
    .filter((f) => /<Stack[\s>]/.test(readFileSync(f, 'utf8')))

  describe('phone headers stay solid', () => {
    it('finds the Stack layouts', () => expect(layouts.length).toBeGreaterThanOrEqual(30))
    it.each(layouts)('%s', (f) => {
      expect(readFileSync(f, 'utf8')).toMatch(/headerTransparent:\s*false/)
    })
  })
  ```

- [ ] **Step 2:** Run it. Expected: one failure per layout.
- [ ] **Step 3:** Add `headerTransparent: false` to each of those Stacks' `screenOptions`, creating the prop where there is none. Do not use `enableLegacyHeaderAppearance()`, which is already deprecated.
- [ ] **Step 4:** In `schedule/availability.jsx`, import `usePreventRemove` from `expo-router`. For `useHeaderHeight` in the five screens, open `node_modules/expo-router/src/react-navigation/index.ts`: if it is still exported, leave the import; if not, use the replacement that file or its changelog names.
- [ ] **Step 5:** Run the new test and `npm run check:mobile-lint && npm run check:mobile-imports`. Expected: pass.
- [ ] **Step 6: Look at it on an iOS 26 or later simulator,** beside the current version, with made-up accounts for one staff member and one member. Check: Today, Approvals, Orders, a WhatsApp thread with the keyboard open, an email thread with the keyboard open, and the member Sessions page. The header is solid, its font is unchanged, and nothing is hidden beneath it.
- [ ] **Step 7:** In Availability, change a day, press back, choose Discard. Expected: one question, then the previous screen.
- [ ] **Step 8:** Close and open the app. Expected: the near-black opening screen goes straight to the first screen in well under 3 seconds. A wait of about 3 seconds means `transitionEnd` no longer fires (F7): find the event SDK 58 sends instead and use it in `mobile/app/_layout.jsx`. Do not lengthen or remove the limit.
- [ ] **Step 9: Commit.**

### Task 4: Accepted advisories, docs and the full checks

**Files:**
- Modify: `mobile/.audit-allowlist.json`, `docs/rules/mobile.md`, `mobile/docs/store-release-one-app.md` §9
- Create: `docs/changelog/entries/<PR>.md`

- [ ] **Step 1:** In `mobile/`, run `npm ls decode-uri-component image-size zod domutils`, then `npm run check:dependency-audit:mobile` from the root. Remove each accepted entry whose vulnerable version is gone. Re-date the `domutils` pair only after repeating the check its reason describes. Expected: the audit passes with no stale entry.
- [ ] **Step 2:** In `docs/rules/mobile.md`, say that SDK 58 adopts scenes itself, that the switch is gone, and that both Expo issues are still open. Rename §9's version to 2.6.0.
- [ ] **Step 3:** Run the CI mirror from `CLAUDE.md` and `npm run build`. Expected: all pass.
- [ ] **Step 4:** Commit and push. Every check on the draft is green.

### Task 5: Build, test on real phones, release

Follow `mobile/docs/store-release-one-app.md` §9. It is the full list; these are the points specific to this release.

- [ ] **Step 1:** Update the branch with `main`. Ask the owner for the build allowance and a go-ahead, then build iPhone and Android with the `production` profile.
- [ ] **Step 2:** The owner uploads the iPhone build to TestFlight and the Android build to internal testing.
- [ ] **Step 3: On a real iPhone,** run every check in §9 step 4. The gym arrival with the app closed must appear in `staff_attendance_events` with source `geofence`, and opening the app afterwards must not restart it.
- [ ] **Step 4: On a real Android phone,** from the minified build: open, sign in, receive a push, scan a QR code. SDK 58 turns minifying on by default; we already had it on.
- [ ] **Step 5:** The owner sends both versions for review and releases them.
- [ ] **Step 6:** When both stores show 2.6.0, mark the pull request ready and merge it. The phone update it starts must finish green on the 2.6.0 lane.
- [ ] **Step 7:** Ask staff to update. `/settings/notifications/health` shows who is behind.

**If a phone check fails:** do not merge. Phones on 2.5.0 are untouched and still get updates. Fix it on the branch and build again.

## Timing

Start in the first full week of January, so the store reviews land well before 31 January (F10).
