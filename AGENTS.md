This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## This project

- Read `README.md` first. The design is `fork/ios-app.md` in the coder-code repository.
- `src/api/typesGenerated.ts` is generated. Never edit it; run `npm run sync-types`.
- The stream reducer (`src/chat/timeline.ts`) follows the web UI's rules in coder-code
  `site/src/pages/AgentsPage/components/ChatConversation/useChatStore.ts`. Keep them in step and
  extend `src/chat/__tests__` when you change it.
- Layout: use the system split view and `useLayoutClass()`. Never branch on orientation.
  Wrap every split view column (sidebar, main, inspector) in `ColumnSafeArea` from
  `src/layout/ColumnSafeArea.tsx`, never the react-native-safe-area-context `SafeAreaView`. On
  iOS 26 and later the sidebar floats over the main column, and only the column's own safe area
  includes it. Include both horizontal edges (the iPhone Duo camera strip can be on either side).
- Check layout changes on the iPhone Duo simulator on both displays (fold closed and open), in
  light and dark mode. A fold can move the inspector between a column and a sheet.
- Cards on `colors.groupedBackground` use `colors.card`, not `colors.background`; both are black
  in dark mode.
- Before handoff, run `npm run typecheck`, `npm run lint`, and `npm test`.
