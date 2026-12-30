# Putting the app on an iPhone, from a Mac

For the person with the Mac and the paid Apple developer account. The game is finished and built already: nothing here has to be
programmed. It takes about half an hour, most of it waiting.

You need **Xcode 26 or newer** (free, in the Mac's App Store). Keep the folders `ios` and `dist` next to each other: the app takes
the game's files from `dist/web`.

## 1. Open it and sign it

1. Open `ios/LimitedOvers.xcodeproj` in Xcode. If it offers to update settings, it can be left.
2. Xcode > Settings > Accounts: add your Apple account, if it is not there.
3. In the list on the left click **LimitedOvers** (the blue icon), then the target **LimitedOvers**, then **Signing & Capabilities**.
4. Leave **Automatically manage signing** on, and choose your name under **Team**.

The app's ID is `app.limitedovers.cricket`. If Xcode says it is taken, choose another under Bundle Identifier. After the first
upload it cannot be changed.

If it says **"Your team has no devices"**: connect any iPhone or iPad of yours once, and press Try Again.

## 2a. The iPhone is with you: by cable (the quickest)

1. Connect the iPhone and unlock it; tap Trust. On it: Settings > Privacy & Security > Developer Mode, on (it restarts).
2. Choose that iPhone at the top of Xcode's window and press Run (the triangle).

The app stays on the phone and works for up to a year.

## 2b. The iPhone is somewhere else: by TestFlight

**Once, on [appstoreconnect.apple.com](https://appstoreconnect.apple.com):**

1. Apps > **+** > New App: iOS, a name nobody else has in the App Store (such as "Limited Overs Cricket"), English, the ID above,
   and any SKU (such as `limitedovers`). If the ID is not in the list, do "Upload" below up to Distribute once, or press Run once,
   and Xcode registers it.
2. Users and Access > **+**: invite the person with the iPhone by the email of their Apple account, with the role Marketing
   and access to this app only (Apple offers only some roles as testers; this is the smallest that is sure to be one). They have to accept the invitation within three days.

**Upload, for every version:**

1. At the top of Xcode's window choose **Any iOS Device (arm64)**.
2. Product > **Archive**. When its window opens: **Distribute App** > **TestFlight Internal Only** > Distribute.
3. After a while (often 10-30 minutes) the build is in App Store Connect under the app's **TestFlight** tab.
4. There: Internal Testing > **+**, make a group, and add the person and the build to it. Apple does not review builds for
   internal testers.

**On the iPhone:** install **TestFlight** from the App Store, open the invitation from the email, and tap Install.

A build works for 90 days. For the next one raise **Build** (1, 2, 3 ...) under the target's General tab, then upload again: Apple
refuses the same number twice.

## What to try

Play a match; open the 3D view; close the app in the middle of a match and open it again: it should go on where it was. It has
only been on a simulated iPhone so far, so anything odd is worth telling, with a picture.
