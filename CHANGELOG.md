# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The full text of each release is kept in [`.github/release-notes/`](./.github/release-notes),
one file per tag, and is what the GitHub release is built from.

## [2.1.0] — 2026-12-15

The bitrate mode (front-panel H/M/L LED) follows the module, with bitrate mode and H.264
profile presets, feedbacks and actions.
**44 actions, 13 feedbacks, 30 variables, 46 presets.**

### Added

- **Bitrate mode**: the **Encoder: Set bitrate mode** action (High, Mid, Low), the **Encoder
  bitrate mode is** feedback and three presets `Bitrate mode / High`, `Mid` and `Low`. A mode
  is applied with the bitrate the device stores for it, like the « Bitrate mode » menu of the
  web UI.
- **H.264 profile presets and feedback**: `Profile / High`, `Main` and `Baseline` on the main
  encoder, plus the **Encoder H.264 profile is** feedback.
- **Encoder feedbacks refresh at once**: encoder values are re-read on the next poll after an
  encoder write and after an operation mode change, without waiting for the periodic refresh.

### Fixed

- **The front-panel H/M/L LED (bitrate mode) now follows a change made from Companion.** The
  module sends the exact encoder frame of the web UI Operation page: `ColorRange` and
  `CropX/Y/W/H` are no longer sent, and the record `FileName` is trimmed. **Set video bitrate**
  also sends the `BitrateMode` that matches the bitrate (High at 6 Mbps and up, Mid from 2.5
  to 5 Mbps, Low below).
- **Buttons placed with module 1.x work again**: the old `encoder_bitrate_high`,
  `encoder_bitrate_medium` and `encoder_bitrate_low` preset ids point to the 8, 4 and
  1.5 Mbps presets (8192, 4000 and 1500 kbps). The old High preset sent 8000 kbps, a value
  the device web UI does not offer, which broke its High option.
- **Bitrate or profile change refused during a recording** is reported with a clear message:
  device error `-2`, the encoder is busy while a recording is running.

## [2.0.0] — 2026-12-04

All 15 video bitrates of the device web UI as presets, no more blinking front LED, and the
video preview removed.
**40 actions, 11 feedbacks, 30 variables, 40 presets.**

### Added

- **Video bitrate presets for every value of the device web UI**: 16, 12, 10, 8, 7, 6, 5, 4,
  3, 2.5, 2, 1.5 and 1 Mbps, plus 512 and 256 kbps, on the main encoder. The 8 Mbps preset
  now sends 8192 kbps, the exact value the device menu uses.

### Fixed

- **REC/STREAM no longer blink forever** after a bitrate change: the module now replays the
  end-of-write sequence of the device web UI (`APPS_SET_OPM_LED_STOP`), which the firmware
  needs to stop the front-panel LED.
- **Encoder writes are serialized** with a read-back and a single retry: the firmware silently
  drops a write that arrives while it is still applying the previous one, so a 8 Mbps press
  could be lost when the previous write was still in flight.

### Removed

- **Video preview** (action, presets, `preview_*` variables and its configuration fields):
  the NVS-33 has no JPEG snapshot function and the RTSP-based preview was unreliable, so it
  has been dropped. The `child-process` manifest permission is gone with it. Buttons using
  preview actions, presets or variables no longer work after the upgrade.

## [1.1.0] — 2026-11-24

Live video preview, working front-panel record LED, and information presets.
**44 actions, 15 feedbacks, 35 variables, 46 presets.**

### Added

- **Video preview** decoded from the device RTSP stream with ffmpeg: one frame on a button,
  refreshed every 10 s, plus a 3x3 mosaic split over nine keys.
- **Video preview: Toggle** action and preset: switching it on starts the main RTSP stream when
  the device is idle, switching it off stops that stream only if the module started it.
- **Readable preview messages** on the button when no frame is available (no stream, no signal,
  ffmpeg missing, error) instead of an empty key.
- **Preview variables** `preview_status`, `preview_error`, `preview_age`, `preview_last_frame`
  and `preview_mode`; feedbacks _Video preview has a frame_, _Video preview is unavailable_ and
  _Video preview is switched on_.
- **Preview image mode** configuration option: `png64` (JPEG) or `imageBuffer` (raw RGB) as a
  fallback for Companion versions that do not draw `png64`.
- **Information presets**: SD free space, SDI input format and active input, plus a seven-key
  signal panel (presence, resolution, frame rate, scan mode, source, audio format, audio source).

### Fixed

- **Front-panel REC LED** now turns red while recording. The encoder property write is sent with
  `DoneCheck: 1`, which is what makes the firmware apply Record Only mode; without it the device
  answered success and kept the LED white.
- Recording starts from a single key press, with no long press, and no duplicate command is sent
  when a key repeats.

### Changed

- Reduced the manifest permissions to `child-process` only: the preview spawns ffmpeg and no
  longer requests filesystem access.

## [1.0.0] — 2026-11-06

First public release: **43 actions, 10 feedbacks, 30 variables, 24 presets.**

### Added

- **Streaming** — start, stop and toggle for RTSP, RTMP, TS, HLS, SRT, YouTube and Facebook, plus YouTube and Facebook account linking.
- **Encoder** — video bitrate, resolution, frame rate, GOP, H.264 profile and audio bitrate. Each write is merged into the device block, so unrelated settings survive.
- **Stream targets** — RTSP server properties, RTMP publish target, TS output address, HLS options and SRT listener port.
- **Recording** — start, stop, toggle and file properties (name, container, segment length) for the SD card.
- **Inputs and audio** — video source selection, IP stream, picture and file playback, audio source, line-in volume, picture tuning and mirroring.
- **Production functions** of the Datavideo API (PGM layout and position, monitor output, OSD, snapshot, mixer) for multi-channel models.
- **Device** — set name, reboot and on-demand state refresh.
- Automatic digest login with transparent re-login, polling that can be switched off, and the password stored as a Companion secret.

Full release notes: [v1.0.0](./.github/release-notes/v1.0.0.md)
