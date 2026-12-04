# Kinesis

A real-time optical tracking instrument that runs entirely in the browser. Point a camera at the scene and Kinesis tracks hands, full bodies, faces and objects — drawing live skeletons, 3D rigs and a tactical instrumentation layer over the feed. Nothing ever leaves the device.

Live: https://ardy03851-bit.github.io/kinesis/

Kinesis starts tracking the moment it opens — no start screen, no buttons to find. The interface is a minimal, professional instrument: a dock, a telemetry panel and a settings panel, nothing else on screen.

## Tracking modes

What Kinesis tracks is switchable at any time (Tracking › What to track, or keys 1/2/9/4). Switching the target reloads the neural pipeline and presents a dedicated settings surface for that mode.

- **Hands** — 21-landmark hand mesh, up to 6 hands, gestures, pinch in millimetres, optional pose-model arms
- **Body** — 33-point full-body skeleton with posture analysis: torso lean (with configurable warning threshold), shoulder tilt, elbow/knee flexion, velocity vectors, wrist tracers
- **Objects** — COCO-80 object detection (EfficientDet-Lite0) with track IDs, confidence gauges, motion trails, velocity vectors, rangefinder, contact radar, class census, lock-on designators and a comma-separated class whitelist filter
- **Face** — 478-point face mesh, iris tracking with gaze vector readout (bearing/elevation in degrees), 52 blendshape coefficients with live telemetry bars, head attitude (yaw/pitch/roll) with artificial-horizon gauge, blink counter with hysteresis

## Features

### Tracking and analysis
- Models: MediaPipe Hand Landmarker / Gesture Recognizer, Pose Landmarker (lite/full/heavy), Object Detector, Face Landmarker — with GPU/CPU fallback
- One Euro smoothing with motion prediction, stable track IDs, configurable dropout hold (up to 30 frames)
- Frame rate targeting (10 / 24 / 30 / 60+ Hz), resolutions up to 2560×1440, adaptive quality that scales render resolution to hold frame rate
- 2D skeleton styles: solid, neon, dashed, double, tapered, pulse; joint shapes; colour modes (accent, per-finger, depth, per-hand, left/right, velocity, confidence)
- Tracers (line / comet / dots), tip crosshairs, bounding frames, palm HUD, velocity vectors

### Arms
- Pose-model arm tracking (shoulder, elbow, forearm) joined to the hand, with forearm estimation when the shoulder is out of frame
- Eleven 2D arm styles: anatomical (humerus, radius, ulna, muscle bellies, vessels and nerves), exoskeleton, tactical rails, CAD blueprint, energy conduit, lattice truss, neural pathway, carbon sleeve, plus the classic bone, twin-rail and line styles
- Composable layers: soft-tissue volume, muscle bellies, vessels and nerves, centimetre scale, segment callouts, wrist device, motion afterimage, velocity vectors
- Readouts: elbow angle, session range-of-motion gauge, wrist roll gauge, shoulder girdle (clavicles, sternum and scapular hints)
- Colour by side, single accent, tracked/estimated state or depth; ring, hex-bolt, crosshair or disc joint markers; luminance glow; thickness that follows the apparent size of the hand
- 3D arm on the hand rig with its own model (match the hand, sleeve, anatomical, exoskeleton, energy conduit), girth control and wrist device

### Tactical layer
- Boresight reticle in three styles (mil-dot, cross, ring) with adjustable size
- Bearing tape, rangefinder, target designator with lock-on and AZ/EL readout
- Designator ray: laser projection along the index finger with a live range readout
- Span caliper: projected distance between both index fingertips, in millimetres
- Contact radar with configurable size, range rings and sweep; rule-of-thirds and centre-cross grid styles; scanlines, vignette, dim, frame HUD

### Motion capture
- Rolling motion capture buffer (2–30 s, configurable) of full tracking state
- Review timeline: scrub, frame-step and loop-play any captured moment over the live feed
- One-click JSON export of the captured window (timestamps, handedness, gesture, 21 landmarks per hand per frame)

### Data
- CSV telemetry stream at configurable sample rate (per mode: hands / body / objects / face), toggled with the L key
- One-click export of the current frame as structured JSON
- Photo capture with optional timestamp watermark, video recording with adjustable bitrate

### Gesture commands
- Pinch-and-hold (1 s) captures a still
- Thumbs-up-and-hold (1 s) toggles recording

### WebGL effects
A dedicated WebGL tab of GPU-rendered effects. They work in every tracking mode, can be combined, and are included in stills and recordings.
- Feed shaders: thermal imaging, contour vision (Sobel edges), low-light amplification, lens simulation (barrel distortion, chromatic fringing, vignette), subject focus (depth of field around the tracked subject), contact light (the primary contact becomes a light source), touch ripples, signal glitch that follows the motion of the subject
- GPU particle field with four behaviours (drift with contacts, gather, repel, orbit)
- Relief scan: the feed re-rendered as a 3D height-field point cloud that tilts with the primary contact
- Global effect strength and WebGL resolution controls

### 3D and face
- 3D hand rig (three.js) in 20 materials: mannequin, skin (procedural tone with pores and translucent fingernails), hologram, robot, x-ray, glass, wireframe, neon, ghost, chrome, gold, carbon fibre, obsidian, titanium, graphite, aerogel, jade, plasma, void, wood — with optional 3D forearm
- Orbit view: drag to rotate the 3D rig around the scene, wheel or pinch to zoom
- Face: gaze readout, blink tally, expression telemetry; objects: dashed trajectory prediction with lead ghost box

### Interface
- Boots straight into live tracking — the camera starts automatically, with a narrated startup HUD and a recovery card if access is denied
- Minimal chrome: no title bar, no status chips — just the dock, telemetry panel and settings
- Session telemetry: live session timer, gesture counter and wrist-speed readout in the telemetry panel
- Searchable settings panel with export / import / share-link of settings
- Soft-machine UI: capsule controls, rounded glass panels and rounded on-canvas HUD chips and panels — no hard squares
- Installable PWA with a proper home-screen icon set (SVG + 192/512 PNG + maskable, full-bleed apple-touch-icon)
- Fullscreen, wake lock, offline cache

## Using on iPad
Open the site in Safari and allow camera access — tracking starts immediately. Use Share > Add to Home Screen for a full-screen app.

Keyboard: S settings, H hide UI, P capture, R record, L data log, F fullscreen, M mirror, Space pause, 3 toggle 3D, 1 hands, 2 body, 9 objects, 4 face, Esc close.

## Development
Static site, no build step: `python3 -m http.server` in this folder.

Credits: Google MediaPipe Tasks Vision, three.js, Lucide icons, Geist font.
