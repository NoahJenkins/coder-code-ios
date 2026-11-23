# Coder Code for iOS

An iOS app for [coder-code](https://github.com/NoahJenkins/coder-code), the
fork of Coder that runs Coder Agents chats on external harnesses (Claude Code,
Codex, and others). It uses the same backend as the web UI.

The primary device is iPhone Duo. The app works on the outer display and uses
the inner display for a three-column layout: chats, the conversation, and an
inspector. Other iPhones and iPad use the same layout code.

The design is `fork/ios-app.md` in the coder-code repository.

## Status

Phase 1 (in progress):

- Sign-in with the coderd OAuth2 provider (PKCE), or with a session token.
- Chat list, live with the chat watch socket.
- Conversation with streamed output, tool calls, queued messages, steer, and
  stop.
- Inspector with chat details, pull request status, and subagents.

Phase 2 (started):

- Push notifications: the app registers its APNs token with
  `POST /api/v2/users/me/push-devices` and opens the chat when you tap a
  notification. The server side is coder-code PR #7. A server without it
  answers 404, and the app then skips push.

- New-chat sheet: workspace, built-in agent or harness, and the first message.

Workspaces:

- A Chats | Workspaces switch in the sidebar. The workspace list polls (fast
  while a build runs), and an open workspace stays live with its watch socket.
- Start, stop, restart, update (asks for new parameters when the new template
  version needs them), retry, cancel a build, and activate a dormant
  workspace.
- Live build logs, apps (open in Safari), and the chats that use the
  workspace.
- Create a workspace from a template, with presets and build parameters.
- Delete, after you type the workspace name.

Appearance: the app follows the phone's light or dark mode. The half-circle
button in the sidebar footer sets System, Light, or Dark for this app only.

Phase 3 adds Live Activities, the half-open posture, and Apple Pencil input.

## Requirements

- Node.js 22 or later and npm.
- Xcode 27.1 or later with the iOS 27.1 simulator runtime, for the iPhone Duo
  simulator.
- A coder-code deployment the device can reach. For OAuth2 sign-in:
  - start coderd with `--oauth2-provider-enable`;
  - as an admin, turn on dynamic client registration:
    `PUT /api/v2/oauth2-provider/settings` with
    `{"dynamic_client_registration_enabled": true}`. The app registers itself
    on its first sign-in to a deployment and saves the client ID. After that
    you can turn registration off again: later sign-ins and token refresh
    reuse the saved client;
  - use HTTPS. Over plain HTTP the consent page fails its CSRF origin check,
    so on a local `http://` server sign in with a session token instead.
- For push: an Apple Developer account, the coder-code APNs settings
  (`CODER_APNS_*`), and a development build on a device. The simulator does
  not get APNs tokens.

Expo Go is not supported. The app needs a development build.

## Patched dependencies

`patches/` holds fixes for dependencies; `npm install` applies them with
`patch-package`. Keep them until the fix is released upstream.

- `react-native-screens` 4.30.1, split view inspector (iOS 26 and later):
  - The inspector's touch handler is detached twice when the inspector moves
    between a sheet and the split view. React Native asserts on that, so a
    debug build crashed on fold, unfold, fold.
  - UIKit keeps its own inspector visibility for the folded and unfolded
    layouts. The patch applies the `showInspector` prop again after every
    collapse and expand, so a closed Details panel stays closed.

## Develop

```sh
npm install
npm run ios          # builds a development build and starts Metro
npm test             # unit tests (Jest)
npm run typecheck
npm run lint
```

## API types

`src/api/typesGenerated.ts` is a copy of coder-code's
`site/src/api/typesGenerated.ts`. `CODER_CODE_COMMIT` records the source commit.
To update it from a coder-code clone next to this repository:

```sh
npm run sync-types -- <commit>   # or no argument to resync the pinned commit
```

## Layout

| Path | Contents |
|------|----------|
| `src/app/` | Routes (Expo Router). `_layout.tsx` has the split view. |
| `src/api/` | REST client, WebSocket helper, and API types. |
| `src/auth/` | OAuth2 sign-in and the session store (Keychain). |
| `src/chat/` | Chat state: the stream reducer (`timeline.ts`), display rows, and hooks. |
| `src/components/` | Screens and views. |
| `src/layout/` | Split view state, the compact or regular layout class, and `ColumnSafeArea`. |
| `src/workspace/` | Workspace rules (`model.ts`: actions, app links, parameters) and hooks. |
