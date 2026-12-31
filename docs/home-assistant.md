# Home Assistant

The integration reports noise and failures of the baby monitor and shows a live view.
The baby's phone detects noise itself, so no parent's page has to be open.
Requires Home Assistant 2024.12 or newer.

## Setup

1. **Token:** `HA_TOKEN` in `baby-monitor.env` on the server (template:
   `deploy/baby-monitor.env.example`). Restart the service after changing it.
2. **Install the integration:** Add this repository to HACS as a custom repository (type
   "Integration") and download "Baby Monitor". Without HACS, copy
   `custom_components/baby_monitor` to `config/custom_components/`. Then restart Home Assistant.
   The icon of the integration is shown from Home Assistant 2026.3 on.
3. **Settings → Devices & services → Add integration → Baby Monitor.** Preferably enter the local
   address of the server (`http://<server>:9095`). The URL of your reverse proxy (`https://…`)
   works too, if its access list lets the IP address of Home Assistant in without a password.
4. **Push:** Import this blueprint under Settings → Automations → Blueprints:
   `https://github.com/tuxal2/baby-monitor/blob/main/blueprints/automation/baby_monitor/push.yaml`
   On the iPhone, allow critical notifications for the Home Assistant app.

## The baby's phone

Address: `/s/NAME?camera=ondemand`

This keeps the camera off until someone opens the live view in Home Assistant. It is switched on
briefly at the start so that the phone can ask for permission. Without this option the camera
runs all the time. The regular parent's page only gets audio with `camera=ondemand`.

Tap **Stop Streaming** when you are done. Closing the page or locking the phone counts as a
failure and triggers an alert.

In a dark room the camera automatically collects more light (**Low light**). The live view is not
brightened any further; only the parent's page does that.

## Entities

| Entity | Meaning |
|---|---|
| Noise | on while it is loud (and for 10 s afterwards) |
| Monitoring | on while the baby's phone is listening |
| Status | active, waiting, stopped, ended by auto-shutdown, connection lost, server unreachable |
| Sound level | peak since the last report, helps to choose the sensitivity |
| Battery | battery of the baby's phone, attribute `battery_charging`. On an iPhone or iPad it needs a [shortcut](../README.md#battery-of-the-babys-phone) |
| Live view | video and audio |

Sensitivity and minimum duration are in the options of the integration. An alert starts when the
level exceeds `100 − sensitivity`.

## Network

The live view runs directly between the baby's phone and the device showing the dashboard. The
server and Home Assistant only set up the connection, so `Network=host` is not needed. This works
within one network. On the road it may need a VPN, depending on the mobile network.

## Push-to-talk problems

Both phones measure every press of the talk button. If speech does not get through, the parent's
page says so, and the server logs the details:

```bash
podman logs baby-monitor | grep "PTT check"
```

## Merging changes of the original project

```bash
deploy/build.sh --upstream && git push
```
