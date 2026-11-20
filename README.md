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

Phase 2 adds push notifications through APNs and a new-chat screen. Phase 3
adds Live Activities, the half-open posture, and Apple Pencil input.

## Requirements

- Node.js 22 or later and npm.
- Xcode 27.1 or later with the iOS 27.1 simulator runtime, for the iPhone Duo
  simulator.
- A coder-code deployment the device can reach. For OAuth2 sign-in, start
  coderd with `--oauth2-provider-enable`.

Expo Go is not supported. The app needs a development build.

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
| `src/layout/` | Split view state and the compact or regular layout class. |
