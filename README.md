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
Local NSIS updates request a real app quit after confirmation. If it stays running,
the installer closes only the process tree matching the installed Voz executable,
including its recording helpers, and verifies it has exited before replacing files.
Finish any dictation before confirming. If Windows denies access, installation stops
with an error rather than replacing files while Voz is running.

## Microphone health

Home shows the selected microphone and its Windows mute/input-level status. The
recording pill names that same input and meters only that input, not other microphones.
Windows mute status cannot detect every hardware mute switch.
Home provides **Mute microphone** / **Unmute microphone** controls for the selected
Windows input. Attempting to record while muted shows a red **MIC MUTED** pill with
a crossed-out microphone in the usual recording location for four seconds. Simply
muting the input does not display the pill; Home still shows its mute status.
Other blocked recordings briefly show **CHECK MIC** there.
Click the pill to open Voz and unmute or reconnect. This is a native app window, not
a Windows toast, so disabled notifications and Do Not Disturb do not suppress it.
Optional desktop notifications follow the notification setting. The recording pill
keeps its original compact size, with smoothly blended rounded edges and vector graphics.

Voz opens a fresh Windows recording session for each hold-key dictation, rather than
leaving the capture device open while idle. A muted, unavailable, or zero-level input
blocks recording. Near-silent audio and low-confidence transcriptions are not pasted;
a warning offers **Reconnect microphone**, which restarts the listener without
changing your selected microphone or restarting the whole app.

Suspicious-output detection uses transcription confidence, not a blacklist of URLs
or ordinary phrases such as "thank you". Legitimate dictation remains supported.
No detector can identify all incorrect transcriptions.

Daily app restarts are not required. The previously observed failure recovered after
restarting the listener, but its exact Windows/driver trigger is not established.
These changes avoid keeping an idle capture session open and log audio health and
Windows recording failures to help diagnose a recurrence.

## Reusable styles

The bottom-left corner shows the installed app version. In Style, use **Create
style**, or right-click a style to create a named copy based on any template,
including AI prompt, Custom, and Raw. Named Custom styles keep their own instructions.
Right-click **Delete style** to remove a style from the picker. Deletion is reversible
with **Restore deleted styles**; saved styles and their history are preserved locally.

## Two style shortcuts

In Windows Settings, enable **Two style shortcuts**. The existing talk key becomes
the first shortcut; the second defaults to **Left Shift + Left Alt**. Choose a style
for each (Email and Chat by default), including any saved style. Each shortcut is
grouped with its own talk key and style selector in Settings. Enabling the option
activates the second pair without changing the first pair's style. Both shortcuts are
ready simultaneously: hold either one, speak, and release. The chosen style is fixed
at key-down for that dictation. Home shows both mappings. The normal talk button still
uses the currently selected style.
The first shortcut has a blue marker and recording waveform; the second has a green
marker and waveform. Muted/error indicators remain red.

Identical shortcuts and subset overlaps are rejected. If both combinations are held at once, the first
has priority. Finish a dictation before starting the other; capture is blocked during
processing to avoid overwriting an in-flight recording. If you hold the other shortcut
while the previous dictation is finishing, it starts as soon as processing completes
without a second key press. Releasing it before then cancels the queued switch.
Wait for its recording pill before speaking. Transcription/cleanup still takes time;
there is no added style-switch cooldown.

## Privacy

Voz runs on your PC. With the Groq engine, audio is sent to Groq for transcription. When AI cleanup is enabled, text may also be sent to Groq for processing, using your own key.

## Build it yourself

```
npm install
npm start          # run
npm run dist       # build the NSIS installer (run on Windows)
npm run dist:msi   # build the MSI installer (run on Windows)
```
