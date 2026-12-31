// mobile/targets/widgets/WidgetAction.swift
// WIDGET.5 — what happened to a tap, and what the button says about it.
//
// Before this, every action threw its answer away (`try?`), so a refused door,
// a lost connection and a success all looked the same: nothing. `send` turns
// the server's answer into one of a few outcomes, and `ButtonNotice` is the
// short-lived word the button shows for it.

import Foundation

enum WidgetAction {
    enum Outcome {
        case done
        /// Saved by the server, and the plug will follow (shelly toggle's `pending`).
        case queued
        /// The AC was already running: `already_running` from turn-on.
        case alreadyOn
        /// The server answered, and the answer was no.
        case refused
        /// No answer in time. The command MAY have landed, so this is never
        /// shown as "Didn't work".
        case noAnswer
    }

    static func send(path: String, locationId: String, body: [String: Any]? = nil, queues: Bool = false) async -> Outcome {
        do {
            let json = try await WidgetAPI.call(path: path, locationId: locationId, method: "POST", body: body)
            // A 200 that is not our envelope (a sign-in page, say) is not a yes.
            guard json["success"] as? Bool == true else { return .refused }
            if json["pending"] as? Bool == true {
                return json["code"] as? String == "device_refused" ? .refused : .queued
            }
            return .done
        } catch WidgetAPIError.server(let status, _, let code) {
            if code == "already_running" { return .alreadyOn }
            // The plug route answers 429 for a command it HAS saved. The
            // speaker route's 429 is a plain refusal, hence `queues`.
            if queues && code == "rate_limited" { return .queued }
            return status == 504 ? .noAnswer : .refused
        } catch WidgetAPIError.noCredential {
            return .refused
        } catch {
            return .noAnswer
        }
    }
}

/// The word a button shows for a few seconds in place of its name. Kept in the
/// App Group because the tap and the redraw may run in different processes.
enum ButtonNotice: String {
    case sending, unlocked, queued, alreadyOn, failed, noAnswer

    var text: String {
        switch self {
        case .sending: return "Sending…"
        case .unlocked: return "Unlocked"
        case .queued: return "On its way"
        case .alreadyOn: return "Already on"
        case .failed: return "Didn't work"
        case .noAnswer: return "No answer"
        }
    }

    /// `sending` must outlast WidgetAPI's 6-second timeout, and must still end
    /// by itself if the system kills the extension mid-request.
    private var seconds: TimeInterval { self == .sending ? 8 : 5 }

    private static func key(_ deviceId: String) -> String { "notice_\(deviceId)" }

    static func show(_ notice: ButtonNotice, on deviceId: String) {
        let until = Date().addingTimeInterval(notice.seconds).timeIntervalSince1970
        UserDefaults(suiteName: APP_GROUP)?.set("\(notice.rawValue)|\(until)", forKey: key(deviceId))
    }

    static func clear(_ deviceId: String) {
        UserDefaults(suiteName: APP_GROUP)?.removeObject(forKey: key(deviceId))
    }

    static func current(_ deviceId: String, at date: Date = Date()) -> (notice: ButtonNotice, until: Date)? {
        guard let raw = UserDefaults(suiteName: APP_GROUP)?.string(forKey: key(deviceId)) else { return nil }
        let parts = raw.split(separator: "|")
        guard parts.count == 2, let notice = ButtonNotice(rawValue: String(parts[0])),
              let seconds = Double(parts[1]) else { return nil }
        let until = Date(timeIntervalSince1970: seconds)
        return until > date ? (notice, until) : nil
    }
}

/// Which way round a button's switch is, flipped by every tap. It says nothing
/// about the device: see `TapAnswerStyle` (StudioControlsWidget.swift).
enum TapSide {
    private static func key(_ deviceId: String) -> String { "tap_side_\(deviceId)" }

    static func current(_ deviceId: String) -> Bool {
        UserDefaults(suiteName: APP_GROUP)?.bool(forKey: key(deviceId)) ?? false
    }

    static func flip(_ deviceId: String) {
        UserDefaults(suiteName: APP_GROUP)?.set(!current(deviceId), forKey: key(deviceId))
    }
}

extension WidgetAction.Outcome {
    /// Nil when the button's own changed look already says it.
    var notice: ButtonNotice? {
        switch self {
        case .done: return nil
        case .queued: return .queued
        case .alreadyOn: return .alreadyOn
        case .refused: return .failed
        case .noAnswer: return .noAnswer
        }
    }
}
