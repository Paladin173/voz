# Voz: free voice dictation for Windows

**Hold a key. Speak. Let go.** Clean text lands wherever your cursor is.
Use it for essays, code, and talking to your AI. You speak about 3x faster than you type.

## Getting Voz

Download the Windows installer from [GitHub Releases](https://github.com/Paladin173/voz/releases/latest), or build it using the instructions below.

## Features

Hold to talk · Hands-free (double-tap to lock) · Auto clean-up · Backtrack ("2, actually 3") · Smart lists · Voice commands ("new line", "press enter") · Command Mode ("Hey Voz, make this formal") · Styles · Dictionary · Snippets · Any language · Mic picker · Usage bar

## Setup (2 minutes)

1. **Run the `Voz Setup` installer** from GitHub Releases or a local build. The installer is not code-signed.
2. **Paste a free Groq key** into Settings. Get one at [console.groq.com/keys](https://console.groq.com/keys).
3. **Pick your talk key.** Click the Talk key box and press the key you want. That key stops typing while it's bound, so choose one you never use.
4. **Hold the key, speak, release.** Your text pastes at the blinking cursor in any app.

Closing the window keeps Voz running in the system tray. Right-click the tray icon to quit.

## Privacy

Voz runs on your PC. With the Groq engine, audio is sent to Groq for transcription. When AI cleanup is enabled, text may also be sent to Groq for processing, using your own key.

## Build it yourself

```
npm install
npm start          # run
npm run dist       # build the NSIS installer (run on Windows)
npm run dist:msi   # build the MSI installer (run on Windows)
```
