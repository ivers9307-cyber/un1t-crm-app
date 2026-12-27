import Expo
import React
import UIKit

/// Expo's scene delegate, except that it never starts a second copy of the app.
///
/// Expo's own starts React Native on every connection. Two cases connect a scene
/// to an app that is already running: a background wake the person then opens
/// (`SceneStartAppDelegateSubscriber`), and iOS dropping a background scene to
/// save memory and connecting a new one later (expo/expo#55145). Both keep the
/// running window here, so the person returns to where they were.
@objc(RepsetSceneDelegate)
public class RepsetSceneDelegate: ExpoAppSceneDelegate {
  public override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
      let provider = UIApplication.shared.delegate as? ExpoReactNativeFactoryProvider,
      let running = provider.window,
      running.rootViewController != nil else {
      super.scene(scene, willConnectTo: session, options: connectionOptions)
      return
    }

    NSLog("[scene-start] scene connected to the running app")
    window = running
    running.windowScene = windowScene
    running.makeKeyAndVisible()

    // The app is running, so a link or a hand-off is an event, not a launch option.
    if !connectionOptions.urlContexts.isEmpty {
      self.scene(scene, openURLContexts: connectionOptions.urlContexts)
    }
    connectionOptions.userActivities.forEach { self.scene(scene, continue: $0) }
  }
}
