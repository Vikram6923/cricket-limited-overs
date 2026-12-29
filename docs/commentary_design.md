# Spoken commentary

Researched and built 2026-12-24. The owner chose a free voice, an English accent first, and no players' names for now.
**What is still missing is the recording itself**: until it is made, the game speaks with the device's own English voice.

## What is built

- `webui/talk/lines.json`: 510 lines of 129 kinds, 391 of them recorded, each with a mood: calm, lively, big, or the
  expert's. No names, so every line is whole: nothing is joined up.
- `webui/b3talk.js`: what to say and when. As the bowler runs in, a word before some of the balls (a new batter, a
  hat-trick ball, the last over). After the hit, where it went or "in the air!", then the result when it is seen
  (`P.sayT`), never before: a six and a catch begin alike. About 30% of dots get nothing. The expert speaks over the
  replay or the card. No line comes back until its kind is used up, across matches.
- A wicket, a six or a milestone cuts short what is being said; a lighter line is dropped; the crowd dips under the voice.
- The 3D view's settings have "Commentary" (on) and "Show the commentary as words" (off). Muting the sound silences the voice. Nets have no commentary.
- The device's voice: a British man's if there is one, then any British, then any English. A line it is slow to start
  is dropped. Without any voice there is silence, or the words.
- `scripts/build_commentary.py`: has the lines read by Google and packs them into `webui/talk/clips.bin` (1.5 MB of Opus; a browser that
  cannot play it uses the device's voice) and
  `clips.json`. Once there are clips, only lines with a clip are said.
- `tests/test_talk.py`. Tried in Chrome in real matches, desktop and phone size, with the device's voice and with stand-in
  recordings in Windows' voices. **Not tried: the request to Google** (it needs a key), written from Google's documents.

## Recording it, free

1. Make a key at aistudio.google.com (over-18s; what is sent on the free tier may be used to improve Google's products).
2. `$env:GEMINI_API_KEY = "..."` in PowerShell. Never in a file here.
3. `python scripts/build_commentary.py --voices` lists the British voices; `--sample --caller NAME --expert NAME` reads five
   lines of each mood into `data/raw/talk/`. Listen and choose.
4. `python scripts/build_commentary.py --caller NAME --expert NAME`. 27 requests; the free tier may stop it for the day (reports
   say 10 to 100 a day): run it again tomorrow and it goes on from there.

Without a key: `--paste` prints the texts for the AI Studio page and the name to save each download under; then `--pack`.

# What the research found

Prices and terms were read on Google's own pages on 2026-12-24 unless marked (reported). It was written before names were left out.

## The short answer

Record the commentator once with Google's voices, keep the clips as files, and let the game join them up. Do not ask
Google for speech while a match is being played.

| | recorded once (recommended) | made live during the match |
|---|---|---|
| wait after a ball | none | a request to Google each time |
| cost | once, about $7 of speech | about $0.10 a match, for every visitor, for ever |
| limits | days of work, not a limit on players | about 100 requests a day (reported): less than one T20 |
| works offline, and in the Android app | yes | no |
| secret key on the server | none | yes |
| variety | only what was written | anything |

## Voices

| Voice | Sounds excited when told to | Indian English | Price | Notes |
|---|---|---|---|---|
| Google Gemini 3.8 Flash TTS | yes, told in words | yes (`en-IN`, for Gemini TTS in general) | $9 per 1M audio tokens to 31 Dec 2026, then $18; that is $0.81 an hour of speech, then $1.62 | 30 voices, two speakers in one go |
| Google Chirp 3 HD | no such setting | yes | 1M characters a month free, then $30 per 1M | spelling out how a name is said is supported |
| Google WaveNet / Standard | no | yes | 4M characters a month free | flat |
| Kokoro 82M (free, own computer) | no: speed only | no | free, Apache 2.0 | 92-326 MB; best British male voice graded C by its maker |
| Qwen3-TTS 1.7B (free, own computer) | yes, told in words | not offered; could be described | free, Apache 2.0 | made for a graphics card, which this laptop lacks |
| Chatterbox (free, own computer) | yes, a dial | only by copying a voice | free, MIT | no longer maintained; hidden watermark; needs a voice to copy |
| ElevenLabs | yes | not checked | free plan: not for commercial use, credit needed | (reported) |
| The phone's or browser's own voice | no | often | free | different on every device; absent in an Android WebView, so not in our app (reported) |

What Google's terms say: audio files made with Cloud Text-to-Speech may be used "in your applications or media". No page
read mentions keeping them in a public GitHub repository, so that is not settled. The Gemini API has terms of its own
(over-18s only; what is sent on the free tier is used to improve Google's products). The free tier is what was chosen; the same
script works with a paid key, which keeps the text out of Google's training. Never copy a real commentator's voice,
and say in the credits that the voices are computer-made.

## What a match needs

Measured here.

- **Time.** A ball in the 3D view takes 7-9 s: 3 s of run-up, then 4-6 s after the hit.
- **Events in a T20** (24 simulated): 229 balls, 78 dots, 30 fours, 16 sixes, 12.5 wickets, 8.5 wides, 28 players.
- **Names.** 10,740 players but 6,112 surnames. Three readings of each (calm, excited, ending a sentence) is
  about 7 hours of speech with the gaps between them: about $6 at the December price, $12 after. Players in today's
  international and league sides can come first.
- **Lines.** 1,200 clips of 3.5 s are 70 minutes: about $1.
- **Download.** At 40 kbit/s a match's names are about 350 KB. The lines are about 21 MB in all, so they come in packs:
  the usual ones first, the rest as they are needed.

## What the games do

- NHL 15: about 35,000 lines a year, about 10 readings for each situation, none repeated until all have been used. Names
  begin a sentence and are read at several levels of excitement, for about 5,000 players.
- NBA 2K10: a call is three pieces: name, shot, outcome.
- A short call repeated is hardly noticed. A long or clever one is, so those are rare.
- What cricket players complain about: lines that ignore the match, loud calls when nothing is at stake, few names.

## Left for later

- Players' names: about 6,100 surnames, best as whole lines for the players in today's sides.
- The 2D view and the Android app. An Android WebView has no voice of its own, so the app needs the recordings.
- Two-player rooms get the same commentary as any other match in 3D; it has not been listened to there.

## Sources

- Google: [prices](https://cloud.google.com/text-to-speech/pricing), [Gemini TTS](https://docs.cloud.google.com/text-to-speech/docs/gemini-tts), [speech generation](https://ai.google.dev/gemini-api/docs/speech-generation), [Chirp 3 HD](https://docs.cloud.google.com/text-to-speech/docs/chirp3-hd), [quotas and use of the audio](https://docs.cloud.google.com/text-to-speech/quotas), [Gemini API terms](https://ai.google.dev/gemini-api/terms), [use policy](https://policies.google.com/terms/generative-ai/use-policy)
- Daily limits (reported): [Google's forum](https://discuss.ai.google.dev/t/gemini-api-tier-1-please-raise-the-daily-limit-rpd-for-gemini-3-8-flash-tts-and-gemini-3-5-transcribe/200231), [a user's measurement](https://note.com/ebibibi/n/nc42becd7e7de?hl=en)
- Free models: [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), [its voices](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md), [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS), [Chatterbox](https://github.com/resemble-ai/chatterbox)
- Others: [ElevenLabs billing](https://elevenlabs.io/docs/overview/administration/billing.md), [browser voices](https://docs.responsivevoice.org/guides/browser-support/)
- Games: [NHL 15](https://www.si.com/extra-mustard/2014/08/21/how-are-commentators-programmed-sports-video-games), [Madden 17](https://www.gameinformer.com/games/madden_nfl_17/b/xboxone/archive/2016/06/08/madden-gets-new-commentators-but-more-importantly-a-new-approach.aspx), [NBA 2K and others](https://kotaku.com/taking-games-commentary-beyond-repeat-performances-5514192), [Cricket 26 wishes](https://board.bigant.com/t/cricket-26-wishlist/3576)
- Benaud: [The Roar](https://www.theroar.com.au/?p=1262565)

## What real calls measure

Clips of commentators were played on YouTube on 2026-12-24 and only pitch, loudness and pauses were written down, no sound was kept
and no one's voice is copied. The crowd is loud in some of them, so these are rough.

- A call of a six: 290-360 Hz, held level for up to 1.6 s, hardly falling at the end. A wicket: bursts of 0.3-0.7 s at 300-420 Hz.
- Ordinary talk by the same kind of voice: 110-170 Hz. The expert: about 100-125 Hz.
- A calm caller leaves gaps of 1-3 s between phrases, sometimes 6 s.

So excitement is pitch that jumps and stays up, not only more speed or loudness. `data/raw/sound/shout.py` redraws Kokoro's pitch that way.

## First Google recordings (2026-12-24)

Read in AI Studio on a phone (voice Fenrir), 28 of the 85 big lines, attached as WAV files. The owner's verdict: better than the free
voices, still somewhat robotic; wanted: the manner of the old television commentators (their style, not their voices).

- Google kept only 7-8 of the 13 pauses asked for, so `cut` refused both files. Lining the reading up with a computer reading of the
  same words (`data/raw/sound/align.py`) cut all 28. This belongs in `scripts/build_commentary.py` once a voice is chosen.
- Nearly all lines have a middle pitch of 300-360 Hz: one level of shouting for everything. Real calls go from about 150 to 350.
- Google's guide (aistudio.google.com/docs/speech-generation): no accent, age or gender in the style (choose a voice that has them, the
  larger voice library can be filtered), short styles or none, a new block where the feeling changes. The first styles broke all three.

A second test, three blocks each with a short style of its own, was judged better, and better than Chatterbox reading the same words:
quiet talk near 95 Hz, a jump to nearly 300, and quiet again. **The owner chose Google.** So:

- All lines were rewritten in that manner: few words and dry ones between the balls, short sudden calls, a brief expert. None copies a
  commentator's known phrases, and no real voice is copied or named to Google.
- `STYLE` is now short and by feeling: the big lines are read as alarm, boundary, wicket or joy, never two in one reading.
- Cutting by line length alone (tried, taken out) put words under the wrong line in one of the two files and still passed `fits`. Phone
  recordings are cut by sound with `data/raw/sound/take_in.py`, which needs Kokoro; the script reads a lot in halves instead.

## The first recordings in the game

123 of the 362 lines are recorded and packed (`clips.bin`, 1.1 MB): 97 in the manner above and, at the owner's wish, 26 of the first Google
calls (Fenrir; their lines are back in `lines.json`). Every kind of wicket, four and six has some. The two sets are most likely two
voices (speaker vectors: about 0.85 within a set, about 0.73 between), so `clips.json` marks the second caller and each innings has one
caller; a kind of which he has fewer than three is shared. Rebuild: `python scripts/build_commentary.py --pack --caller Second,Fenrir`.
Kinds with nothing recorded are silent and cut nobody short. Nothing is said until the recordings are loaded, so the device's voice is never mixed in.
The style "overjoyed, breathless" was tried for hundreds and wins and sounded bad to the owner; they were recorded as "proud, warm, full voice".
Still to record: three appeal calls (Google ran them together), and everything quiet or by the expert (239 lines in all).
AI Studio stopped for the day after ten good recordings ("quota limit reached"): the free tier's daily limit, no need to pay.
