# DAW collaboration

Remote collaboration for two people editing a project in any desktop DAW. The host runs the DAW and keeps its project folder on their computer. The guest joins from a browser, controls the already-running DAW on the host computer, and can download a ZIP copy of the shared project folder. The guest does not need a DAW installed to join or control the session.

## Prototype status

The first runnable prototype is an Electron host app, browser guest client, and WebSocket signaling service. WebRTC carries the host screen, host system audio, guest input, and project ZIP downloads. The audio feed is the host's system output, including the DAW. The session supports one host and one guest. The host must have their DAW and project open before sharing.

The project folder and DAW run on the host's own computer; this prototype does not provision a cloud computer. The guest can download a copy as a ZIP and open it locally later with any compatible DAW they have installed.

## Web deployment

- GitHub Pages publishes the guest web app from `web/` using `.github/workflows/pages.yml`.
- Render runs the WebSocket signaling service from `render.yaml` and provides an HTTPS/WSS service URL.
- The guest app is live at `https://hiddensc00re.github.io/abletontime/` and the signaling service is live at `https://abletontime-ws.onrender.com`.
- The host app defaults to these URLs. Invite links carry both the room code and signaling URL.
- GitHub Pages can use the free `https://<account>.github.io/<repository>/` address. A custom domain can be configured later.

The host generates a one-time 10-character invite code. Reliable connections through restrictive NATs also need TURN relay credentials; STUN-only WebRTC may fail on some networks.

This is an early prototype, not safe to expose publicly yet. The host shares a whole selected display and guest input reaches the host computer globally. A guest can download the selected project folder. Only invite someone you trust. Project copies are ZIP snapshots, not a live synchronized second folder; save in the DAW before requesting a copy. Large copies need a modern browser with the File System Access API for direct-to-disk writing. Windows supports system loopback capture. macOS system audio needs macOS 14.2 or newer, Electron 39 or newer, and the System Audio Recording permission; packaged builds also need Apple's `NSAudioCaptureUsageDescription` app metadata. Browser autoplay rules may require the guest to click Enable audio. TURN relay, reconnect behavior, and stronger permission boundaries remain to be implemented.

## Product direction

- The host chooses a project folder for any DAW, opens it in that DAW, and starts a private one-to-one session.
- The DAW runs only on the host computer. Guest mouse and keyboard input controls that same running application; edits and saves happen in the host's project folder.
- The guest can request a ZIP copy of the project folder and save it to their computer.
- Both collaborators see the shared screen and collaborator pointer. The host can end access at any time.
- The host's computer, DAW, project, and internet connection must stay available for the guest to work.
- A web client on Windows or macOS can join the host, regardless of the host's operating system.
- Stream screen, audio, and input with low latency. Use a relay when direct peer-to-peer connectivity is unavailable.

## Important technical constraint

Both people interact with one DAW instance on the host computer, so active edits and saves stay in one place. A project ZIP is a separate copy that the guest can use locally later. The host app captures and streams the desktop, receives guest input, and creates the requested project archive. It should limit guest access to the shared session and avoid exposing the host's whole computer.

## First technical milestone

Package and test the host app on Windows and macOS. Verify remote control, system audio, and ZIP project downloads with multiple DAWs. Measure interaction latency, confirm the host can revoke access, and preserve host-side project recovery points.

## Open product decisions

- Whether to keep global desktop control or limit input to the DAW window.
- How project edits behave if the host disconnects.
