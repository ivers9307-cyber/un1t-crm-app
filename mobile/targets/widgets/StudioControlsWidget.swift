// mobile/targets/widgets/StudioControlsWidget.swift
// WIDGET.1 Task 11 — Studio Controls' view + timeline.
//
// NO NETWORK CALL IN THIS PROVIDER. Which buttons exist and what they're
// named comes entirely from `configuration.devicesInOrder`
// (StudioControlsIntents.swift, Task 10) — the picker already resolved
// those against /api/widget/devices when the operator built the
// configuration, and WidgetKit re-reads their names from this phone
// (WidgetDeviceStore.swift, WIDGET.5) before each redraw. Re-fetching here would be exactly the kind of
// re-deciding this extension is built to avoid; the timeline's only job
// is to render what configuration already settled, plus the one thing
// that genuinely changes between config edits: what a tap left behind (an
// armed door, or a notice such as "Didn't work").
//
// medium shows every configured button (up to 4); small shows the FIRST
// TWO in configured order, per spec — so the operator controls which two
// survive by ordering the config sheet, not by which kind of device they
// are. large is not shipped (`.supportedFamilies` below omits it).
//
// RELOAD POLICY: `.never` is the steady state — content changes only when
// the operator re-edits the widget (an automatic WidgetKit reload on
// config change, not a timer) or a button's own AppIntent calls
// `StudioButtons.redraw()`. An armed door and a notice both end by
// themselves, so the timeline carries one extra entry per ending.

import AppIntents
import WidgetKit
import SwiftUI

// MARK: - Armed-door window

/// Reads the SAME App-Group timestamp `ArmState` (StudioControlsIntents.swift,
/// Task 10) writes on the door's first tap — `armed_until_<deviceId>`, a
/// Unix timestamp. Deliberately reimplemented here rather than adding an
/// accessor to `ArmState` itself: `ArmState`'s own methods
/// (`arm`/`isArmed`/`disarm`) answer "is it armed right now", which is all
/// Task 10's `UnlockDoorIntent` ever needed. This provider needs something
/// `ArmState` doesn't expose — the exact expiry — so it can schedule a
/// SECOND timeline entry at that precise moment and have the button revert
/// to disarmed on its own, without a fresh `reloadAllTimelines()` call. The
/// storage contract (key format, Unix-timestamp encoding) is already
/// documented at `ArmState`'s declaration; this is a read-only second
/// reader of the same contract, not a competing writer.
private func doorArmedUntil(_ deviceId: String) -> Date? {
    guard let defaults = UserDefaults(suiteName: APP_GROUP) else { return nil }
    let raw = defaults.double(forKey: "armed_until_\(deviceId)")
    guard raw > 0 else { return nil }
    let until = Date(timeIntervalSince1970: raw)
    return until > Date() ? until : nil
}

// MARK: - Entry

struct StudioControlsEntry: TimelineEntry {
    let date: Date
    let studioId: String
    let studioName: String
    let devices: [DeviceEntity]
    /// `rawId`s of doors currently inside their arm window, AS OF
    /// `date` — not "right now" when the view happens to render, so a
    /// cached/redrawn entry stays internally consistent with its own
    /// timestamp.
    let armedDoorIds: Set<String>
    /// Per `rawId`, the word to show in place of the device's name AS OF `date`.
    let notices: [String: ButtonNotice]
    /// `rawId`s whose switch is currently the "on" way round (`TapSide`).
    let tapSides: Set<String>
    /// A local (UserDefaults, no network) read of whether this studio's
    /// widget credential is still stored on-device. `false` means either
    /// this studio was removed from the app, or the widget was never
    /// finished being set up — the view can't tell those two apart from
    /// this alone, and per Task 11's brief both get the same defined
    /// look (see `StudioControlsWidgetView`).
    let credentialPresent: Bool
    /// Whether this DEVICE holds any widget credential at all — a local
    /// `WidgetAPI.storedStudios()` read, no network. Separates "Repset's
    /// widgets have never been set up on this phone" from "this tile just
    /// has no studio picked yet", which need different instructions:
    /// Edit Widget's studio list is `WidgetAPI.storedStudios()` and nothing
    /// else, so sending someone there before they have minted a credential
    /// points them at a list that cannot contain anything (WIDGET.2).
    let anyCredentialStored: Bool
    /// `rawId`s of non-door devices we currently BELIEVE are on/playing —
    /// `ToggleState.isOn` (StudioControlsIntents.swift) read AS OF `date`,
    /// same "local read, no network" shape as `credentialPresent` above.
    /// This is the last state THIS WIDGET sent, not a live read of the
    /// device — see `ToggleState`'s header for why that can drift.
    let toggledOnIds: Set<String>
}

// MARK: - Provider

struct StudioControlsProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> StudioControlsEntry {
        StudioControlsEntry(date: Date(), studioId: "", studioName: "", devices: [], armedDoorIds: [], notices: [:], tapSides: [], credentialPresent: false, anyCredentialStored: false, toggledOnIds: [])
    }

    func snapshot(for configuration: StudioControlsConfigurationIntent, in context: Context) async -> StudioControlsEntry {
        buildEntry(at: Date(), configuration: configuration)
    }

    func timeline(for configuration: StudioControlsConfigurationIntent, in context: Context) async -> Timeline<StudioControlsEntry> {
        let now = Date()
        // Everything a tap leaves on a button ends by itself: draw now, and
        // again at each ending. The last entry is the resting tile, so nothing
        // needs reloading after it.
        let endings = configuration.devicesInOrder.flatMap { device in
            [
                device.kind == "door" ? doorArmedUntil(device.rawId) : nil,
                ButtonNotice.current(device.rawId, at: now)?.until,
            ].compactMap { $0 }
        }
        let dates = [now] + Set(endings).sorted()
        return Timeline(entries: dates.map { buildEntry(at: $0, configuration: configuration) }, policy: .never)
    }

    private func buildEntry(
        at date: Date,
        configuration: StudioControlsConfigurationIntent
    ) -> StudioControlsEntry {
        // WIDGET.2 — `studio` is Optional (Apple requires it on a
        // WidgetConfigurationIntent; StudioControlsIntents.swift). An unpicked
        // studio is the ORDINARY state of a freshly placed widget, and "" is
        // exactly what the view's not-configured branch already keys off.
        let studioId = configuration.studio?.id ?? ""
        // Buttons left over from another studio could only be refused.
        let devices = configuration.devicesInOrder.filter { WidgetDeviceStore.mayBelong($0.id, to: studioId) }
        let armedDoorIds = Set(devices.filter { device in
            device.kind == "door" && (doorArmedUntil(device.rawId).map { $0 > date } ?? false)
        }.map(\.rawId))
        let notices = Dictionary(
            devices.compactMap { device in
                ButtonNotice.current(device.rawId, at: date).map { (device.rawId, $0.notice) }
            },
            uniquingKeysWith: { first, _ in first }
        )
        // Local UserDefaults read, same as `armedDoorIds`/`credentialPresent`
        // above — NOT a network call, so this doesn't violate this file's
        // own "no network call in this provider" rule. `ToggleState` never
        // holds an entry for a door, so the `kind != "door"` filter is
        // belt-and-braces, not load-bearing.
        let toggledOnIds = Set(
            devices
                .filter { $0.kind != "door" && ToggleState.isOn($0.rawId) }
                .map(\.rawId)
        )
        return StudioControlsEntry(
            date: date,
            studioId: studioId,
            studioName: configuration.studio?.name ?? "",
            devices: devices,
            armedDoorIds: armedDoorIds,
            notices: notices,
            tapSides: Set(devices.map(\.rawId).filter { TapSide.current($0) }),
            credentialPresent: WidgetAPI.token(forLocation: studioId) != nil,
            anyCredentialStored: !WidgetAPI.storedStudios().isEmpty,
            toggledOnIds: toggledOnIds
        )
    }
}

// MARK: - Views

/// What one button looks like at one moment.
private struct ButtonLook {
    let symbol: String
    let label: String
    /// The door's genuinely-armed state, the ONE volt usage in this widget —
    /// see WidgetPalette.swift's header on why nothing else does.
    var armed = false
    var dimmed = false
    /// A command is on its way: the strongest contrast there is, short of volt.
    var busy = false
}

/// A glyph over a short label.
private struct ButtonBadge: View {
    let look: ButtonLook

    var body: some View {
        let quiet = look.dimmed ? WidgetPalette.muted : WidgetPalette.text
        VStack(spacing: 6) {
            Image(systemName: look.symbol)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(look.armed || look.busy ? WidgetPalette.ink : quiet)
                .frame(width: 40, height: 40)
                .background(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(look.armed ? WidgetPalette.volt : look.busy ? WidgetPalette.text : WidgetPalette.surface)
                )
            Text(look.label)
                .font(.system(size: 11, weight: look.busy ? .bold : .medium))
                .foregroundStyle(look.armed ? WidgetPalette.volt : look.busy ? .white : quiet)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
        }
        .frame(maxWidth: .infinity)
    }
}

/// WIDGET.5 — the instant answer to a tap.
///
/// A widget cannot run code when it is touched: a `Button(intent:)` stays as it
/// was until the intent has finished and the tile has been redrawn. A `Toggle`
/// is the exception. The system draws both of its positions in advance and
/// flips to the other one the moment it is tapped. So every button here is a
/// Toggle, and the position it is NOT in is drawn as "command on its way".
///
/// The position means nothing about the device. Every tap really does flip it
/// (`TapSide`): the system keeps a tapped Toggle faded until a redraw brings it
/// back in the new position, so one that always came back "off" stayed faded
/// for seconds and hid its own result (seen in the simulator, WIDGET.5).
private struct TapAnswerStyle: ToggleStyle {
    let side: Bool
    let resting: ButtonLook
    let tapped: ButtonLook

    func makeBody(configuration: Configuration) -> some View {
        // 🔴 Never `.invalidatableContent(false)` on or in this Toggle (to stop
        // the system fading it under the finger): taps then opened the app
        // instead of running the intent, in the iOS 27 simulator.
        ButtonBadge(look: configuration.isOn == side ? resting : tapped)
    }
}

/// A button names a specific device, never a generic kind label. The name
/// gives way only to "Tap to confirm" or a notice, for a few seconds.
private struct StudioControlsButton: View {
    let device: DeviceEntity
    let locationId: String
    let armed: Bool
    /// The last state THIS WIDGET sent, not a live read of the device
    /// (`ToggleState`, StudioControlsIntents.swift). Unused for a door.
    let isOn: Bool
    let notice: ButtonNotice?
    let side: Bool

    private var symbolName: String {
        switch device.kind {
        case "door": return armed || notice == .unlocked ? "lock.open.fill" : "lock.fill"
        case "ac": return "snowflake"
        // Not "poweroutlet.type.b.fill" (Type B is a US/Japan socket): a
        // generic plug reads correctly everywhere.
        case "plug": return isOn ? "powerplug.fill" : "powerplug"
        case "speaker": return isOn ? "pause.fill" : "play.fill"
        default: return "questionmark.circle"
        }
    }

    private var resting: ButtonLook {
        if device.kind == "door" && armed {
            return ButtonLook(symbol: symbolName, label: "Tap to confirm", armed: true)
        }
        if let notice {
            let wrong = notice == .failed || notice == .noAnswer
            return ButtonLook(symbol: wrong ? "exclamationmark.triangle.fill" : symbolName, label: notice.text, busy: notice == .sending)
        }
        // Dimmed when we believe it is off: for the AC, which has no on/off
        // pair of symbols, that is the only sign of its state.
        return ButtonLook(symbol: symbolName, label: device.label, dimmed: device.kind != "door" && !isOn)
    }

    /// What the button becomes the instant it is touched. A door's first tap
    /// must not promise "Tap to confirm" before the door is really armed.
    private var tapped: ButtonLook {
        if device.kind == "door" {
            return ButtonLook(symbol: "lock.fill", label: armed ? "Unlocking…" : "Wait…", busy: true)
        }
        return ButtonLook(symbol: symbolName, label: ButtonNotice.sending.text, busy: true)
    }

    private func tapTarget<I: AppIntent>(_ intent: I) -> some View {
        Toggle(isOn: side, intent: intent) { Text(device.label) }
            .toggleStyle(TapAnswerStyle(side: side, resting: resting, tapped: tapped))
            .accessibilityLabel(resting.label == device.label ? device.label : "\(device.label), \(resting.label)")
    }

    var body: some View {
        switch device.kind {
        case "door":
            tapTarget(UnlockDoorIntent(locationId: locationId, doorId: device.rawId, doorName: device.label))
        // The three below carry no direction: the intent reads `ToggleState`
        // at tap time and sends the opposite.
        case "ac":
            tapTarget(ToggleAcIntent(locationId: locationId, deviceId: device.rawId))
        case "plug":
            tapTarget(TogglePlugIntent(locationId: locationId, deviceId: device.rawId))
        case "speaker":
            tapTarget(ToggleSpeakerIntent(locationId: locationId, playerId: device.rawId))
        default:
            // A device type newer than this widget shows, but does nothing:
            // the extension never guesses which route it would need.
            ButtonBadge(look: resting)
        }
    }
}

struct StudioControlsWidgetView: View {
    @Environment(\.widgetFamily) var family
    let entry: StudioControlsEntry

    private var visibleDevices: [DeviceEntity] {
        family == .systemSmall ? Array(entry.devices.prefix(2)) : entry.devices
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            header
            content
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .containerBackground(WidgetPalette.ink, for: .widget)
    }

    @ViewBuilder
    private var header: some View {
        // Shown whenever we know which studio this tile belongs to, even
        // in an error state below — "which studio is this" is useful
        // information on its own, independent of whether its data loaded.
        if !entry.studioName.isEmpty {
            Text(entry.studioName)
                .font(.system(size: 10, weight: .semibold))
                .tracking(1.2)
                .textCase(.uppercase)
                .foregroundStyle(WidgetPalette.muted)
                .lineLimit(1)
        }
    }

    @ViewBuilder
    private var content: some View {
        if entry.studioId.isEmpty {
            // Placeholder/gallery preview, or an ordinary unconfigured tile
            // (`studio` is Optional — StudioControlsIntents.swift).
            //
            // WIDGET.2 — those two reasons need DIFFERENT instructions, and
            // getting this wrong wasted a real evening: Edit Widget can only
            // offer studios this device has already minted a credential for
            // (StudioEntity.swift's `StudioQuery`), so "add the studio in Edit
            // Widget" sends a phone with no credential to a list that is
            // necessarily empty. The setup step lives in the app, not on the
            // home screen. Same split in What Needs Me.
            WidgetStatusMessage(text: entry.anyCredentialStored
                ? "Add this widget's studio in Edit Widget."
                : "Open Repset → More → Widgets to set this up.")
        } else if !entry.credentialPresent {
            WidgetStatusMessage(text: "This studio's access was removed. Reopen Repset to reconnect.")
        } else if entry.devices.isEmpty {
            WidgetStatusMessage(text: "No devices chosen yet. Edit this widget to add up to four.")
        } else {
            HStack(alignment: .top, spacing: 14) {
                ForEach(visibleDevices, id: \.id) { device in
                    StudioControlsButton(
                        device: device,
                        locationId: entry.studioId,
                        armed: entry.armedDoorIds.contains(device.rawId),
                        isOn: entry.toggledOnIds.contains(device.rawId),
                        notice: entry.notices[device.rawId],
                        side: entry.tapSides.contains(device.rawId)
                    )
                }
            }
        }
    }
}

// MARK: - Widget

struct StudioControlsWidget: Widget {
    let kind: String = StudioButtons.kind

    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: StudioControlsConfigurationIntent.self, provider: StudioControlsProvider()) { entry in
            StudioControlsWidgetView(entry: entry)
        }
        .configurationDisplayName("Studio Controls")
        .description("Fire your studio's music, plugs, AC and door.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
