# Ableton Live collaboration

Cross-platform collaboration for two people editing one Ableton Live project at the same time. The host runs Ableton Live and stores the project on their computer. The guest connects remotely and edits that same running Live session on the host computer. Only the host needs Ableton Live installed; the guest joins from a web client on Windows or macOS.

## Prototype status

The first runnable prototype is an Electron host app, browser guest client, and WebSocket signaling service. WebRTC carries the host screen, host system audio, and guest input. The system audio feed includes Ableton's output; guests cannot choose or change its source. It supports one host and one guest on the same Ableton session. The host must already have Ableton open.

## Web deployment

- GitHub Pages publishes the guest web app from `web/` using `.github/workflows/pages.yml`.
- Render runs the WebSocket signaling service from `render.yaml` and provides an HTTPS/WSS service URL.
- The guest app is live at `https://hiddensc00re.github.io/abletontime/` and the signaling service is live at `https://abletontime-ws.onrender.com`.
- The host app defaults to these URLs. Invite links carry both the room code and signaling URL.
- GitHub Pages can use the free `https://<account>.github.io/<repository>/` address. A custom domain can be configured later.

The host generates a one-time 10-character invite code. Reliable connections through restrictive NATs also need TURN relay credentials; STUN-only WebRTC may fail on some networks.

This is an early prototype, not safe to expose publicly yet. The host currently shares a whole selected display, its system output audio, and guest input is global on the host computer. Only invite a trusted guest. Windows supports system loopback capture. macOS system audio needs macOS 14.2 or newer, Electron 39 or newer, and the System Audio Recording permission; packaged builds also need Apple's `NSAudioCaptureUsageDescription` app metadata. Browser autoplay rules may require the guest to click Enable audio. Robust permission boundaries, reconnect behavior, and TURN deployment remain to be implemented.

## Product direction

- The host chooses a Live Project folder and controls whether it is shared.
- The host chooses a Live Project folder, opens it in Ableton Live, and grants a guest access to a private, one-to-one session.
- Ableton Live runs only on the host computer. The guest's mouse and keyboard input controls that same Live session remotely; edits and saves happen on the host computer.
- Both collaborators see the shared Ableton screen and can see each other's pointer, so it is clear where the other person is working.
- The host can end access at any time. The host's computer and Ableton session must stay online for the guest to work.
- A web client on Windows or macOS can join the host, regardless of the host's operating system.
- Stream screen, audio, and input with low latency. Use a relay when direct peer-to-peer connectivity is unavailable.

## Important technical constraint

The guest does not open a second copy of the project. Both people interact with one Ableton instance on the host computer, so saves and project files stay in one place. This product needs a host desktop app that captures and streams the Ableton window, receives guest input, and displays collaborator cursors. It should limit guest access to the shared session and avoid exposing the host's whole computer.

## First technical milestone

Build a host app and browser guest client that connect one Windows or macOS host to one guest. Stream the Ableton window and audio, relay guest mouse and keyboard input, show both pointers, and verify that the host can revoke access. Measure interaction latency and confirm behavior on Windows-host/macOS-guest and macOS-host/Windows-guest. Preserve host-side project recovery points.

## Open product decisions

- Which Live versions and editions to support first.
- Whether the guest can control the full Ableton desktop or only the Live window.
- How project edits behave if the host disconnects.
