# Datavideo NVS-33

This module controls a Datavideo NVS-33 H.264 streaming encoder and recorder over the
JSON/HTTP control interface that the device's own web UI uses.

## Configuration

| Field                    | Description                                                                                                                                                                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Device address           | IP address or hostname of the NVS-33. The factory default is `192.168.1.60`.                                                                                                                                                                                           |
| HTTP port                | Port of the web interface, normally `80`.                                                                                                                                                                                                                              |
| Username                 | Web interface user. Factory default is `admin`.                                                                                                                                                                                                                        |
| Password                 | Web interface password. Factory default is `0000`; leave the field empty to use that default.                                                                                                                                                                          |
| API login password       | Password of the device API account, used in the `/_devN` login token. Factory default `000000`. Some firmware keeps this value even after the web interface password was changed, and only accepts the plain `user:password` token that the device's own web UI sends. |
| Device channel           | The HTTP endpoint used for commands: `0` talks to `/_dev0`, `1` to `/_dev1`, and so on. Keep this at `0` for an NVS-33.                                                                                                                                                |
| Poll interval            | How often the module reads the device state, in milliseconds. `0` disables periodic polling; the state is then only refreshed by the button actions and by **Device: Refresh state now**.                                                                              |
| Enable the video preview | Whether the preview starts switched on when Companion loads the module. It can be switched at any time with the **Video preview: Toggle** action.                                                                                                                      |
| Preview refresh interval | How often a frame is decoded, in milliseconds (minimum 2000, default 10000).                                                                                                                                                                                           |
| RTSP port of the device  | Port used to read the stream, normally `554`. The module prefers the port the device reports.                                                                                                                                                                          |
| ffmpeg path              | Where the `ffmpeg` binary is. Leave it empty to use the copy in the `ffmpeg` folder next to the module, then the system `PATH`.                                                                                                                                        |
| Preview image mode       | `png64` (JPEG, default) or `imageBuffer` (raw RGB). Use `imageBuffer` if the preview stays blank on your Companion version.                                                                                                                                            |

The password is stored as a Companion secret, so it is not written into exported configurations.

The module logs in automatically. If the device drops the session it logs in again on the next request.

## Streaming

- **Streaming: Start** – starts the main or sub stream with the selected protocol
  (RTSP, RTMP, TS, HLS, SRT, YouTube, Facebook).
- **Streaming: Stop** – stops the selected stream.
- **Streaming: Toggle** – reads the current state and starts or stops accordingly.
- **Streaming: Link YouTube / Facebook account** – starts a linking session on the device
  (multi-channel models).

- **SRT: Set listener port** – sets the SRT listener port (models with SRT support).
- **Streaming: Unlink YouTube / Facebook** – logs the device out of a linked platform.

The protocol to start with should match the protocol configured on the device: a device
configured for RTMP is started as RTMP, not as RTSP.

## Encoder

- **Set video bitrate** (44–65536 kbps)
- **Set resolution** (128–1920 × 64–1080)
- **Set frame rate** (1–60 fps)
- **Set GOP**
- **Set H.264 profile** (Baseline / Main / High)
- **Set audio bitrate** (32–384 kbps)

The device requires the whole encoder property block on every write, so the module reads
the current block first and only replaces the value you changed. Nothing else is reset.

## Streaming server properties

- **RTSP: Set server properties** – RTSP port, RTSP over HTTP port, account, password,
  stream name and multicast.
- **RTMP: Set publish target** – server URL, stream name/key and optional credentials.
- **TS: Set output address** – for example `udp://239.0.0.1:1234`.
- **HLS: Set video only**, **HLS: Enable or disable preview**.

## Recording (SD card)

- **Recording: Start / Stop / Toggle** for the main or sub recording.
- A single press is enough: the presets fire on press, no long press is needed.
- **Recording: Set file properties** – file name and split size (200 MB to 4 GB, or 30 to 120 minutes).

A single press is enough. The device itself takes 6 to 9 s to answer a start or stop while it
finalises the file, so the button may stay unchanged for a few seconds; this is expected. The module
sends the command once, checks the device state and sends it again only if the state did not change.
While a command is running, a repeated press for the same state is ignored and a press for the
opposite state is applied as soon as the current command finishes: the device only handles one
request at a time and starts timing out when several are queued.

## Video preview

The NVS-33 has no JPEG snapshot function, so the preview decodes a single frame of the device
RTSP stream with **ffmpeg** and draws it on a button. It refreshes every 10 s by default.

- **Video preview: Toggle** switches the preview on and off. Switching it on starts the main
  RTSP stream when the device is idle, so a frame can be decoded; switching it off stops that
  stream only if the module started it, and never touches a stream you started yourself.
- **Preset « Video preview: on/off »** does the same from one key, green while the preview is on.
- **Preset « Preview: live video frame »** shows the whole frame on one key.
- **Presets « Video preview 3x3: tile 1 … 9 »** show the same frame cut into nine tiles, to be
  placed on a 3x3 key block and read as one picture.

Nothing is decoded while no stream is running: the buttons show a message instead, so a key is
never a silent black square. The state is exposed in the `preview_status` variable and its
companions (see below).

### ffmpeg

The module does not ship ffmpeg, because the binary is large and platform specific. Provide it
in one of these ways, in order of precedence:

1. the **ffmpeg path** configuration field (absolute path to `ffmpeg` / `ffmpeg.exe`);
2. a copy named `ffmpeg` (or `ffmpeg.exe` on Windows) inside a `ffmpeg` folder next to the
   module's `main.js`;
3. `ffmpeg` in the system `PATH`.

The module declares the Companion `child-process` permission, which is what allows it to run
that binary. No other permission is used.

## Inputs and audio

- **Input: Select video source** – Composite, S-Video, HDMI, DVI, YPbPr, VGA, SDI, Photo,
  IP stream or file playback. On an NVS-33 only SDI and HDMI are physically available.
- **Input: Use IP stream source / Show picture / Play file** – selects those inputs and sets
  their address or file name (multi-channel models).
- **Audio: Select input** – Embedded, RCA / line-in, XLR or microphone, depending on the model.
- **Audio: Set line-in volume** and **Audio: Adjust line-in volume**.
- **Video: Set picture tuning** – brightness, contrast, hue, saturation, sharpness.
- **Video: Set mirroring** – horizontal and vertical.

Volume control on the analogue input only works while the device audio standard is set to
Manual; SMPTE and EBU use fixed levels.

## Production functions (multi-channel models)

The NVS-33 is a single-channel encoder, but the module also implements the production
functions of the Datavideo HTTP API. These require a multi-channel model and are grouped
in the **Production** preset section:

- **PGM: Set layout** – PBP, POP, PIP or Full, with channel selection, background colour and scale.
- **PGM: Set channel position** – position, size and layer of one channel.
- **Monitor: Select output**, **Set output frame rate**, **Set output volume**.
- **OSD: Set text overlay**, **OSD: Show or hide layer**.
- **Mixer: Set channel volume**.
- **Snapshot: Capture**.

If the device does not support one of these functions it answers with an error. The module
logs it in the module log and leaves the connection running.

## Device

- **Device: Set device name**
- **Device: Reboot**
- **Device: Refresh state now**

Settings that can lock you out of the device or destroy data—network reconfiguration,
firmware update, account changes, storage formatting and factory reset—are deliberately not
exposed by this module.

## Variables

| Variable                                                                                           | Description                                                                                               |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `streaming_main_status`, `streaming_sub_status`                                                    | `On` or `Off`                                                                                             |
| `streaming_main_type`, `streaming_sub_type`                                                        | Protocol currently in use                                                                                 |
| `recording_main_status`, `recording_sub_status`                                                    | `On` or `Off`                                                                                             |
| `recording_main_file`, `recording_sub_file`                                                        | Current recording file name                                                                               |
| `video_source`, `audio_source`                                                                     | Selected inputs                                                                                           |
| `input_signal`                                                                                     | `Yes` or `No`                                                                                             |
| `input_resolution`, `input_framerate`, `input_scan`, `input_audio`                                 | Detected input format                                                                                     |
| `pgm_type`, `pgm_scale`                                                                            | Program layout                                                                                            |
| `multiview_type`                                                                                   | Monitor output                                                                                            |
| `hls_preview`                                                                                      | `On` or `Off`                                                                                             |
| `monitor_volume_multiview`, `monitor_volume_pgm`                                                   | Monitor volumes (0–255)                                                                                   |
| `encoder_main_bitrate`, `encoder_main_resolution`, `encoder_main_framerate`, `encoder_sub_bitrate` | Encoder settings                                                                                          |
| `storage_capacity`, `storage_remaining`                                                            | Storage card capacity and free space                                                                      |
| `device_name`, `firmware_version`, `software_version`                                              | Device identification                                                                                     |
| `preview_status`                                                                                   | Preview state: `Ready`, `No stream`, `No signal`, `ffmpeg not found`, `Preview error`, `Preview disabled` |
| `preview_error`                                                                                    | Detail of the last preview error                                                                          |
| `preview_age`                                                                                      | Age of the last frame, in seconds                                                                         |
| `preview_last_frame`                                                                               | Time of the last frame (ISO 8601)                                                                         |
| `preview_mode`                                                                                     | `png64` or `imageBuffer`                                                                                  |

## Feedbacks

- Streaming is active (per stream and protocol)
- Any streaming is active
- Recording is active (per recording) / any recording is active
- Video input is selected
- Audio input is selected
- Input signal is detected
- PGM layout is active
- Monitor output is active
- HLS preview is enabled
- Video preview has a frame / Video preview is unavailable (no frame)
- Video preview is switched on
- Video preview (one RTSP frame) and Video preview: one tile of the 3x3 grid, which draw the
  picture itself

## Troubleshooting

- **Connection failure / login rejected** – check the address, port and credentials. The
  NVS-33 uses `admin` / `0000` after a factory reset.
- **`Login rejected by the device (auth failed)`** – the HTTP basic authentication succeeded
  but the API account refused the login token. Set **API login password** to the device API
  password (factory default `000000`); on some firmware this differs from the web password.
- **Commands succeed but variables stay empty** – increase the poll interval or press
  **Device: Refresh state now**. Polling is disabled when the interval is `0`.
- **A production function answers with an error** – the device does not implement it; this is
  expected on a single-channel NVS-33.
- **Preview shows `ffmpeg not found`** – install ffmpeg and either put it in the system `PATH`,
  copy it into the module's `ffmpeg` folder, or set **ffmpeg path**. The module log shows the
  path it tried.
- **Preview shows `No stream` / `Start streaming`** – the device RTSP server only runs while a
  stream is active. Press **Video preview: Toggle** (or start a stream) to bring it up.
- **Preview stays blank although the status is `Ready`** – switch **Preview image mode** to
  `imageBuffer`; some Companion versions do not draw the `png64` property.
