// mobile/targets/widgets/WidgetDeviceStore.swift
// WIDGET.5 — the device names this phone already knows, kept in the App Group.
//
// 🔴 WHY: a widget's configuration stores only each device's id, so WidgetKit
// asks `DeviceQuery.entities(for:)` for the names EVERY time it draws the tile,
// once per configured button and often twice over. That used to be a call to
// GET /api/widget/devices, which asks the door system and the speakers: six of
// them ran after most taps (measured on production, 31 Dec 2026), and
// the tile could not redraw until they had all answered. The door's confirm
// window was running out while the tile waited to say "Tap to confirm".
//
// So names are read from here, and the server is asked only when an id is not
// here. Opening Edit Widget always fetches a fresh list and saves it, which is
// also how a renamed device gets its new name.
//
// One key per studio, so two studios saving at once cannot overwrite each other.
// Names only: whether a button may do anything is judged by the server on
// every tap.

import Foundation

struct StoredDevices: Codable {
    struct Device: Codable {
        let id: String      // DeviceEntity.id, "<kind>:<id>"
        let label: String
    }
    var devices: [Device]
    /// Kinds the server could not check on that fetch: a device missing from
    /// one of these may still exist.
    var degraded: [String]
    var fetchedAt: Date
}

enum WidgetDeviceStore {
    private static let prefix = "repset_widget_devices_"
    private static let attemptPrefix = "repset_widget_devices_tried_"
    private static var defaults: UserDefaults? { UserDefaults(suiteName: APP_GROUP) }

    static func load(_ locationId: String) -> StoredDevices? {
        guard let data = defaults?.data(forKey: prefix + locationId) else { return nil }
        return try? JSONDecoder().decode(StoredDevices.self, from: data)
    }

    /// Save a fresh answer. A kind the server could not check keeps the names
    /// already known, so one bad moment at the door system never drops a door.
    static func save(_ locationId: String, devices: [DeviceEntity], degraded: [String]) {
        let kept = (load(locationId)?.devices ?? []).filter { old in
            degraded.contains(kind(of: old.id)) && !devices.contains { $0.id == old.id }
        }
        let fresh = devices.map { StoredDevices.Device(id: $0.id, label: $0.label) }
        let record = StoredDevices(devices: fresh + kept, degraded: degraded, fetchedAt: Date())
        guard let data = try? JSONEncoder().encode(record) else { return }
        defaults?.set(data, forKey: prefix + locationId)
        forgetRemovedStudios()
    }

    static func label(for id: String) -> String? {
        for studio in WidgetAPI.storedStudios() {
            if let hit = load(studio.locationId)?.devices.first(where: { $0.id == id }) { return hit.label }
        }
        return nil
    }

    /// True when every studio on this phone has answered and none has the
    /// device, so it really has been removed.
    static func isGone(_ id: String) -> Bool {
        let studios = WidgetAPI.storedStudios()
        guard !studios.isEmpty else { return false }
        return studios.allSatisfy { studio in
            guard let record = load(studio.locationId) else { return false }
            return !record.degraded.contains(kind(of: id)) && !record.devices.contains { $0.id == id }
        }
    }

    /// False only when the device is known to be another studio's: the studio
    /// was changed in Edit Widget and the old buttons were left behind.
    static func mayBelong(_ id: String, to locationId: String) -> Bool {
        if load(locationId)?.devices.contains(where: { $0.id == id }) == true { return true }
        return !WidgetAPI.storedStudios().contains { other in
            other.locationId != locationId
                && load(other.locationId)?.devices.contains { $0.id == id } == true
        }
    }

    /// Should an unknown id make us ask this studio? Not straight after an
    /// answer or a failed try, or the wait on every redraw would be back.
    static func shouldAsk(_ locationId: String, now: Date = Date()) -> Bool {
        if let record = load(locationId), now.timeIntervalSince(record.fetchedAt) < 600 { return false }
        let tried = defaults?.double(forKey: attemptPrefix + locationId) ?? 0
        return now.timeIntervalSince1970 - tried >= 60
    }

    static func markAsked(_ locationId: String) {
        defaults?.set(Date().timeIntervalSince1970, forKey: attemptPrefix + locationId)
    }

    static func kind(of id: String) -> String {
        String(id.split(separator: ":", maxSplits: 1).first ?? "")
    }

    private static func forgetRemovedStudios() {
        guard let defaults else { return }
        let stored = Set(WidgetAPI.storedStudios().map(\.locationId))
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(prefix) {
            let id = key.replacingOccurrences(of: attemptPrefix, with: "").replacingOccurrences(of: prefix, with: "")
            if !stored.contains(id) { defaults.removeObject(forKey: key) }
        }
    }
}

/// One request per studio at a time: WidgetKit resolves every configured
/// button at once, and they all want the same list.
actor WidgetDeviceFetcher {
    static let shared = WidgetDeviceFetcher()
    private var running: [String: Task<(devices: [DeviceEntity], degraded: [String]), Error>] = [:]

    func fetch(_ locationId: String) async throws -> (devices: [DeviceEntity], degraded: [String]) {
        if let task = running[locationId] { return try await task.value }
        let task = Task { try await Self.ask(locationId) }
        running[locationId] = task
        defer { running[locationId] = nil }
        return try await task.value
    }

    private static func ask(_ locationId: String) async throws -> (devices: [DeviceEntity], degraded: [String]) {
        WidgetDeviceStore.markAsked(locationId)
        let json = try await WidgetAPI.call(path: "/api/widget/devices", locationId: locationId)
        guard let data = json["data"] as? [String: Any],
              let raw = data["devices"] as? [[String: Any]] else {
            throw WidgetAPIError.transport("not a device list")
        }
        let devices: [DeviceEntity] = raw.compactMap { d in
            guard let kind = d["kind"] as? String,
                  let rawId = d["id"] as? String,
                  let label = d["label"] as? String else { return nil }
            return DeviceEntity(id: "\(kind):\(rawId)", label: label)
        }
        let degraded = (data["degraded"] as? [String]) ?? []
        WidgetDeviceStore.save(locationId, devices: devices, degraded: degraded)
        return (devices, degraded)
    }
}
