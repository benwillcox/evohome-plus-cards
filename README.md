# Evohome Plus Cards

Current build version: **1.6.0**.

Dashboard cards for Honeywell Evohome in Home Assistant:

- **Mode card:** control system mode and hot water, including timed overrides.
- **Zone card:** adjust a zone's temperature and overrides, and view its history.
- **Schedule card:** view and edit seven-day heating and hot-water schedules.

The schedule card requires the separate
[Evohome Plus integration](https://github.com/benwillcox/evohome-plus); the
other cards use your existing Evohome entities and actions. Card text is
currently in English.

Changes affect your real heating system. Record the current schedule before
experimenting and review changes before saving.

## Card examples

### System mode

![System mode card](images/system-mode.png)

### Hot water

![Hot-water mode card](images/hot-water.png)

### Zone

![Kitchen zone card](images/zone.png)

### Schedule

![Daily schedules across zones](images/schedule.png)

## Requirements

- Home Assistant 2024.7 or later with an existing
  [Evohome integration](https://www.home-assistant.io/integrations/evohome/)
  and its climate or hot-water entities.
- For schedule editing, install and set up
  [Evohome Plus](https://github.com/benwillcox/evohome-plus).

<!-- ha-marketplace:exclude-start -->

## Install with Marketplace or HACS

1. Open **Settings > Marketplace** in Home Assistant, or open **HACS** on an
   older Home Assistant installation.
2. Add `https://github.com/benwillcox/evohome-plus-cards` as a custom
   repository, choosing **Dashboard** as the category.
3. Find **Evohome Plus Cards** and download it, then refresh your browser.
   Marketplace normally registers the dashboard resource automatically.
4. For the schedule card, also add
   `https://github.com/benwillcox/evohome-plus` as a custom repository in the
   **Integration** category, install it, and set it up.

### Install manually

Copy `dist/evohome-plus-cards.js` to
`/config/www/evohome-plus-cards/evohome-plus-cards.js`. Register
`/local/evohome-plus-cards/evohome-plus-cards.js` as a **JavaScript Module**
under **Settings > Dashboards > Resources**, then refresh the browser. Restart
Home Assistant if you have just created the `www` directory.

<!-- ha-marketplace:exclude-end -->

## Add cards

Edit a dashboard, choose **Add card**, and search for **Evohome**. Select the
mode, zone or schedule card and use its visual editor to choose entities. The
picker shows live previews for the mode and zone cards when recognised
entities are available.

- A mode card uses a controller or hot-water entity. Its entity list shows
  recognised Evohome controllers and hot water; an existing selection remains
  available even if it is not recognised. It offers timer buttons as well as
  press-and-hold. Hot-water Off sets a permanent override; Auto returns it to
  its schedule.
- A zone card can show one or more recognised climate zones, with independent
  controls and history. Add zones in the editor and drag them into order, or
  use the move buttons. Existing single-zone configurations still work. Unless
  a demand entity is configured, the heat icon and history use the HVAC action
  or a comparison of current and target temperatures. The temperature
  comparison is an estimate, not confirmed heating demand.
- A new schedule card selects all recognised Evohome zones and hot-water
  entities by default; you can change the selection. It opens in Day across
  zones view, with Week by zone available alongside it. It needs the Evohome
  Plus integration to be set up.

Mode and zone card icons can be customised using `icon` in the YAML editor.
Existing zone-card `demand_entity`, `step`, `min`, and `max` YAML settings
continue to work. Existing YAML `name` settings remain supported.

Zone setpoint changes are sent two seconds after the last adjustment. Select
the target temperature between the minus and plus buttons to type a value;
press Enter or leave the field to apply it, or Escape to cancel. Values must be
within the zone's limits and in 0.5°C increments. Off and Clear discard an
unsent adjustment; Perm Hold sends it before applying the hold.

The zone card can indicate a possible Optimum Start or Stop when the target
changes early to the next scheduled temperature. This is an estimate based on
the schedule, not confirmation from the controller.

The zone card shows a battery warning when Evohome reports a low-battery fault.
With Evohome Plus installed, it uses the matching zone battery sensor; otherwise
it uses the zone's reported fault list directly. The warning identifies a
zone, not necessarily an individual radiator valve. Other faults continue to
show their own warning. Battery notifications are configured in Evohome Plus.
The hot-water mode card shows icons for reported low-battery and communication
faults. Select an icon to see its meaning; the icons clear when Evohome reports
that the faults have cleared.

### Zone Off button

With the updated Evohome Plus integration set up through the UI, the Off button
uses the shared temperature configured under **Settings > Devices & services >
Evohome Plus > Configure** (default 5°C; adjustable to 10°C). It sets a
permanent override in a single Evohome action and may still heat the zone to
maintain that temperature.
A legacy YAML `min` value takes precedence. Without the integration setting,
the card uses the zone's minimum temperature, as before. If the setting is
unavailable or outside a zone's limits, Off reports an error instead of sending
a command. Update both the integration and cards to use the shared setting.

When clearing an override, the card keeps the Clear button visible until Home
Assistant reports that the zone is following its schedule. A reported state may
lag behind the controller; check the controller or Evohome app if in doubt.

For examples, see the
[sample dashboard](https://github.com/benwillcox/evohome-plus/blob/master/examples/sample-evohome-views.yaml)
and replace the placeholder entity IDs with your own.

If dashboard resources are managed in YAML, Marketplace cannot register the
resource automatically. Add this to your `lovelace.resources` configuration:

```yaml
lovelace:
  resource_mode: yaml
  resources:
    - url: /local/community/evohome-plus-cards/evohome-plus-cards.js
      type: module
```

For a manual installation, use the manual `/local/evohome-plus-cards/` URL
above instead. Reload dashboard resources or restart Home Assistant, then
refresh the browser.

## Saving schedules

Each day needs one to six switchpoints. Duplicate times, invalid temperatures
and incomplete controller responses are rejected. Temperatures must be between
5°C and 35°C in 0.5°C steps; times are snapped to ten-minute increments before
checking for duplicates. Reloading or switching zones warns before discarding
unsaved edits.

After a write, the card reads the schedule back. If verification fails or the
returned schedule differs, the write may still have been applied. **Reload and
check the controller before retrying**, especially if the cloud is delayed.

## Troubleshooting

- **Cards do not appear:** refresh the browser and check that Evohome Plus
  Cards is installed and its dashboard resource is registered.
- **Schedule actions are missing:** install and set up the separate
  Evohome Plus integration.
- **Entity unavailable or not found:** check the entity ID and the underlying
  Evohome connection.
- **Schedule read or write failed:** check the Home Assistant logs and
  connection. If a write or verification fails, reload and inspect the
  controller before retrying.
- **Cards show stale code after an update:** refresh the browser; if needed,
  hard-refresh it.

If you still need help, [open an issue](https://github.com/benwillcox/evohome-plus-cards/issues).
