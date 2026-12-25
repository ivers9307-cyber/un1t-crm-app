import Expo
import ExpoModulesCore
import React
import UIKit

/// Starts React Native when iOS launched the app and no scene did.
///
/// Under the scene life cycle Expo starts React Native only when a window scene
/// connects. A background wake (arriving at the gym, an Apple Health change)
/// connects none, so without this no JavaScript runs and the event is lost
/// (expo/expo#52878). The window made here is on no scene, so nothing is shown;
/// `RepsetSceneDelegate` moves it onto the scene when the person opens the app.
public class SceneStartAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  /// Long enough for an ordinary launch to connect its scene first, short
  /// enough to leave most of the time iOS gives a background wake.
  private static let sceneWait: TimeInterval = 2

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.sceneWait) {
      MainActor.assumeIsolated { Self.startIfNoSceneDid() }
    }
    return false
  }

  @MainActor
  private static func startIfNoSceneDid() {
    guard let provider = UIApplication.shared.delegate as? ExpoReactNativeFactoryProvider,
      provider.window == nil,
      let factory = provider.reactNativeFactory else {
      return
    }
    NSLog("[scene-start] no scene connected; starting without one")
    let window = UIWindow(frame: UIScreen.main.bounds)
    provider.window = window
    factory.startReactNative(
      withModuleName: provider.reactNativeFactoryModuleName,
      in: window,
      launchOptions: nil
    )
  }
}
