# Building the Apex Line Android APK

Apex Line is configured as both an **installable offline PWA** and a **Capacitor Android project** (`capacitor.config.ts`). Because Java and the Android SDK are not pre-installed in this web sandbox, the binary `.apk` must be compiled either via GitHub Actions (cloud build, no local Android Studio needed) or locally.

## Option 1: Automatic Cloud Build (Recommended)
1. Sync/push this project to a GitHub repository.
2. Open the repository's **Actions** tab and run **Build Android APK** (`.github/workflows/build-android-apk.yml`).
3. Download the compiled `apex-line-debug-apk` artifact containing `app-debug.apk`.
4. Transfer `app-debug.apk` to your Android device and install it.

## Option 2: Build Locally (Requires Node 24+, Java 21, and Android SDK)
```bash
npm install
npm run android:add
npm run android:apk
```
The output APK will be created at:
```text
android/app/build/outputs/apk/debug/app-debug.apk
```

### Recommended AndroidManifest Settings
When generating `android/` locally, add the following inside `android/app/src/main/AndroidManifest.xml`:
- On `<activity android:name=".MainActivity" ...>`:
  `android:screenOrientation="sensorLandscape" android:hardwareAccelerated="true"`
- Permissions:
  ```xml
  <uses-permission android:name="android.permission.VIBRATE" />
  <uses-permission android:name="android.permission.WAKE_LOCK" />
  ```

### Online Multiplayer Inside the APK
By default, solo racing vs AI bots, split-screen, garage customization, and photo mode work completely offline inside the APK. To connect the packaged APK to a hosted multiplayer WebSocket server, set `VITE_WS_URL` before running `npm run build:mobile`:
```bash
VITE_WS_URL="wss://your-server.example.com/ws" npm run build:mobile
```
