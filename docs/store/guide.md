# Putting the game on Google Play and the App Store

Researched on 2 January 2027. This is not legal advice: the parts marked **decide** are yours to settle, and for names and
licences an hour with a lawyer is cheaper than a takedown. The texts to paste into the stores are in [listing.md](listing.md).

## The short version

| Problem | How bad | State |
|---|---|---|
| Real club and league names | The likeliest reason to be refused or taken down | Solved by a switch: `--names made-up` |
| Player names | Smaller, but it stays | Altered so that you can still tell who it is (V Kohri), by the same switch. **Decide** with a lawyer, see 1 |
| Share-alike recordings and strokes on the App Store | Breaks the licence's wording | Solved by a switch: `--no-share-alike`, at a loss of sound and movement |
| No privacy policy or credits in the app | Both stores refuse without the first | Added: home page > About, privacy and credits |
| Apple's privacy manifest | The upload is refused without one where it is needed | Added: `ios/LimitedOvers/PrivacyInfo.xcprivacy` |
| "Only a website in an app" (Apple 4.2) | Possible | The game is played wholly offline from the app's own files: say so in the review notes |
| The original simulator has no licence | Unclear | **Decide**: ask Jamie for a yes in writing |
| Google's test with 12 people for 14 days | Costs weeks, not work | Start early |
| Never tried on a real phone | Unknown | The Android app runs in the emulator (Android 17): a match, Back, saved results, links. 3D was not tried there. **Try a real phone before anything else** |

## 1. Names

**The risk.** Apple asks for the rights to every name you use ([guideline 5.2.1](https://developer.apple.com/app-store/review/guidelines/#5.2.1)).
Developers report being refused for team names alone, without logos ([one](https://developer.apple.com/forums/thread/718427),
[two](https://developer.apple.com/forums/thread/756718)). The Indian board had a project taken off GitHub over the league's marks in
[2022](https://git.randommeaninglesscharacters.com/github/dmca/src/branch/master/2022/05/2022-05-10-bcci.md).
On the other side, the Delhi High Court held in April 2023 that players' names and figures that are public may be used in a game
([Digital Collectibles v Galactus](https://globalfreedomofexpression.columbia.edu/cases/digital-collectibles-v-galactus/)). That was an
interim order, in India only, about players and not about clubs' trade marks.

**What is done.** `python scripts/build_web.py --names made-up` builds the same game with other names
([scripts/app_names.py](../../scripts/app_names.py)):

- 125 clubs and every league: Chennai Super Kings is Chennai Breakers, the IPL is the ITL. Clubs also swap colours.
- 11,136 players: a letter or two of each name changes. V Kohli is V Kohri, JE Root is JE Rooth, BA Stokes is BA Stakes. The same word
  always changes the same way, and nobody gets the name of a real player in the data. (Until 2 January 2027 they had wholly different
  names, A Ghosh for V Kohli; you could not tell who you were playing with.)
- Home page > **Player names**: anyone can call any player what they like, on their own device. Names are kept there only, and
  nothing in the app, the listing or the pictures offers or hints at the real ones.
- Countries, states and counties stay. So do most grounds; the few named after a sponsor, a politician or a protected name change.
- The build stops if one real club or league name is left anywhere in the app. An Android release cannot be made from a build with real
  names, unless you say `-PrealNames`.
- The website and the Python game keep the real names.

**What is left.** The altered names are meant to be recognised, and the figures are the real players'. So the app does point at real
people without their leave, and "any likeness is chance" would not be true: the app's About page says the names are altered and that no player has
approved the game. The large cricket games pay for the names
([Real Cricket](https://animationxpress.com/?p=1617756), [World Cricket Championship](https://www.pocketgamer.biz/winners-alliance-and-nextwave-partner-to-bring-real-cricketers-to-wcc-games)),
and the players' association has complained of [companies in India that do not](https://www.espncricinfo.com/ci/content/story/1502023.html).
A complaint would reach the company whose account the app is on. In the United States, college
players sued EA over games with their real figures and no names, and EA paid to settle. Nobody has shown that for cricket, and the risk is much smaller than with names.

**Decide:** the altered names, or a licence from the players' association. Ask a lawyer about the altered names before the release. Clubs and leagues
stay made-up either way. Do not add a file or a hint that brings the real names back; the names editor is open to see and has none. Apple treats a hidden feature as [misleading (2.3.1)](https://developer.apple.com/app-store/review/guidelines/#2.3.1).

## 2. Licences of what is inside

| What | Licence | In a store app |
|---|---|---|
| three.js, this game's code | MIT | Fine; the notice is on the credits page |
| MakeHuman, Poly Haven, Blender meshes | CC0 | Fine |
| CMU motion capture | Own terms: commercial products yes, reselling the data no | Fine |
| Cricsheet's figures | [Open Data Commons Attribution](https://opendatacommons.org/licenses/by/1-0/) | Fine with the credit, which is there |
| Facts from Wikipedia | CC BY-SA 4.0 | Single facts are not protected in most countries; credited |
| Two head scans (faces) | CC BY 3.0 and 4.0 | Common in store apps, with credit. The no-copy-protection rule below is in these licences too |
| **Bat and crowd sounds, batting strokes, appeals** | **CC BY-SA 4.0** | Android: fine with credit. **App Store: conflict** |
| Google's computer voices | Google's terms | Use in an app is allowed. **Decide:** the recordings came from the free tier; read the terms again before you charge money |
| HawkeyeStats tables | The source has no licence | Only counts are kept. Small risk; `webui/hawkeye_data.js` can be replaced by made-up distributions |
| Unity bowling pack (`b3bowl.json`) | Unity's terms | Left out of every build now |

**The App Store conflict.** Creative Commons licences forbid putting a work under copy protection, and App Store downloads carry it.
Creative Commons itself [names app stores](https://wiki.creativecommons.org/wiki/4.0/ETM) as a place where this happens. Three ways out:

1. **Ask Acabashi** ([talk page](https://commons.wikimedia.org/wiki/User_talk:Acabashi)) for permission to use the films in an app on the App
   Store. One message, costs nothing, and keeps the best strokes and sounds. The crowd recordings need the same from Torsten Nilsson and Veronica Lee,
   or a new crowd recording under CC0.
2. Build for the iPhone with `--no-share-alike`. The game then makes its sounds itself and uses its older, drawn strokes.
3. Ship it as it is and hope. Many do; I advise against it.

**The original simulator.** The engine was rewritten, but began from [Jamie's program](https://github.com/Jamee999/cricket), which has no licence, and the
Test career totals come from its files. **Ask Jamie** for a short written yes to a free app in the stores. Until then this is the one
point no code change solves.

## 3. What the stores ask for

### Google Play

| | |
|---|---|
| Account | 25 US dollars once. A personal account made after 13 November 2023 must first run a [closed test with at least 12 testers for 14 days in a row](https://support.google.com/googleplay/android-developer/answer/14151465) |
| Target version | [Android 16, API 36](https://support.google.com/googleplay/android-developer/answer/11926878): the app has it |
| Form | An app bundle (`.aab`), signed |
| Data safety | ["No data collected"; the form and a privacy policy link are needed all the same](https://support.google.com/googleplay/android-developer/answer/10787469) |
| Pictures | [Icon 512 × 512, banner 1024 × 500, two to eight screenshots](https://support.google.com/googleplay/android-developer/answer/9866151); to be recommended, a game needs three of at least 1080 × 1920 |
| Who you are | [Identity check of developers](https://android-developers.googleblog.com/2026/06/android-developer-verification.html), since 30 September 2026 in Brazil, Indonesia, Singapore and Thailand, elsewhere from 2027. Play accounts go through it in the Play Console |

### App Store

| | |
|---|---|
| Account | 99 US dollars a year, and a Mac with Xcode 26 to upload (or a hosted Mac) |
| Age | Answered by questions, [4+ to 18+](https://developer.apple.com/help/app-store-connect/reference/age-ratings). Honest answers give 4+: no violence, gambling, chat or purchases. The auctions use pretend money that cannot be bought |
| Privacy | "Data Not Collected", a policy link in App Store Connect **and** the policy in the app ([5.1.1](https://developer.apple.com/app-store/review/guidelines/#5.1.1)) |
| Privacy manifest | [Needed for some system calls](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api); the app makes none of them and says so |
| Pictures | [iPhone 6.9 inch (1320 × 2868) and, because the app also runs on iPads, iPad 13 inch (2064 × 2752)](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications). On an iPad the lower half of most screens is empty, so a first release for the iPhone alone is the better one: set `TARGETED_DEVICE_FAMILY = 1` in the project |
| Europe | Say whether you are a [trader](https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements). A free hobby app without ads usually is not one; a trader's address and phone number are shown in the store |
| Name | At most 30 characters, not taken by another app |

**Apple 4.2, "more than a website".** Put in the review notes: *"The app needs no internet connection. The match engine, all data and all pages are in
the app and nothing is loaded from a server. Please try it in flight mode."*

**Apple 2.5.2, no downloaded code.** Nothing is downloaded, so this is met.

### India

The Online Gaming Act 2025 bans games played for money. Its [Rules, in force since 1 May 2026](https://www.scconline.com/blog/post/2026/04/25/promotion-and-regulation-of-online-gaming-rules-2026-key-highlights/),
ask for registration only of e-sports and of kinds of game the government names
([Khaitan & Co's summary](https://www.khaitanco.com/sites/default/files/2026-04/29%20April%202026_ERGO_Online%20Gaming%20Rules_2026.pdf)).
This app has no stakes, no prizes and no connection, so I see no duty from it. Two things keep it that way: never sell auction money or anything
that can be won, and never call the game "approved" or "registered". I have not read the Act's own text on offline games.

## 4. Steps

**First, for both**

1. Put the app on a real Android phone (README, "The Android app") and play a match, a 3D match and a career on it.
2. Write to Jamie and to Acabashi.
3. Choose the contact address people may see, and put it in place of `PRIVACY-CONTACT@example.com` in `webui/privacy.html` (twice).
4. Put `webui/privacy.html` on the web; on your own site it is at `/ui/privacy.html` once this branch is there. The stores want that link.
5. Settle the app's ID. `app.limitedovers.cricket` can never be changed after the first upload, and by custom it is a domain you own, backwards.

**Google Play**

1. Make the key, once, and keep a copy of the file and the password somewhere safe. Lost, it has to be reset by Google:

   ```powershell
   keytool -genkeypair -v -keystore android/upload.keystore -alias upload -keyalg RSA -keysize 4096 -validity 10000
   ```

2. Write `android/keystore.properties` (git ignores it and the key):

   ```
   storeFile=upload.keystore
   storePassword=...
   keyAlias=upload
   keyPassword=...
   ```

3. Build:

   ```powershell
   python scripts/build_web.py --names made-up
   ```

   ```powershell
   cd android; .\gradlew bundleRelease
   ```

   The bundle is `android/app/build/outputs/bundle/release/app-release.aab`. Raise `versionCode` in `android/app/build.gradle` before every upload.
4. Pictures: `python scripts/build_store_pictures.py` takes them from the made-up build. Look at each one.
5. Play Console: make the app, fill in the forms from [listing.md](listing.md), upload to **Closed testing**, invite 12 or more people, and wait the 14 days.
6. Apply for production access, then release to a small share first.

**App Store**

1. Build:

   ```powershell
   python scripts/build_web.py --names made-up --no-share-alike
   ```

   Leave out `--no-share-alike` if the permissions have come.
2. On the Mac, follow [ios/README.md](../../ios/README.md). For the store choose **App Store Connect** instead of "TestFlight Internal Only".
3. Fill in the forms from [listing.md](listing.md), add the review notes above, and send it for review.

## 5. After the release

- A letter from a club, a board or an agent: take the version down yourself first, then answer. A removal by the store counts against the account.
- Every update must keep the app's ID, the key and, on the iPhone, the address `game://app/`: what people saved belongs to them.
- Look at Google's target version once a year; it usually rises every August.
- If ads, purchases, sign-in or online play come, this page changes a great deal: privacy forms, age rating, the trader question, and India's rules.
