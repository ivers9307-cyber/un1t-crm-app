# scene-start

A small iOS module (IOS27.2) that covers two gaps in Expo's UIScene support.

**1. A background wake has no window.** With scenes, Expo starts React Native
only when a window scene connects. When iOS wakes a closed app in the
background (arriving at the gym, an Apple Health change) it connects none, so no
JavaScript runs, nothing fails and nothing is logged: the arrival is just not
recorded ([expo/expo#52878](https://github.com/expo/expo/issues/52878)).
`SceneStartAppDelegateSubscriber` waits 2 seconds after launch and, if nothing
has started the app, starts it in a window that is on no scene. That is what
every launch did before scenes.

**2. A scene can connect to a running app.** The person opens the app after a
wake, or iOS dropped the scene to save memory. Expo would start a second copy
([expo/expo#55145](https://github.com/expo/expo/issues/55145)).
`RepsetSceneDelegate` is Expo's own scene delegate, except that it moves the
running window onto the new scene.

`withRepsetSceneDelegate` in `mobile/app.config.js` names the delegate in the
scene manifest. It must stay above `expo-build-properties` in the plugin list.
Always prebuild with `--clean` (`npm run prebuild`): the build-properties plugin
refuses a manifest that already names our class.

**When to delete it:** once both Expo issues are fixed in the version we use.
Remove this folder, the plugin and its line in the list, then test a gym arrival
with the app fully closed on a real iPhone. The simulator has no geofencing.
