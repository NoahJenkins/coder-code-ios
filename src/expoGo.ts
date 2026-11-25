import Constants, { ExecutionEnvironment } from "expo-constants";

/**
 * True when the app runs in the Expo Go app (a QR code scan) instead of its
 * own build. Expo Go has only its own native code, so:
 *
 * - It has no system split view (the experimental react-native-screens
 *   components) and none of the native fixes in `patches/`. The app then
 *   uses a plain stack: list, then chat or workspace, with the inspector as
 *   a sheet. The Duo split layout needs the app's own build.
 * - Its push token belongs to Expo Go, not to this app, so the app does not
 *   register for push.
 */
export const IN_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
